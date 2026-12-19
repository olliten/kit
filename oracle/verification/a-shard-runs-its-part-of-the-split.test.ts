import { join } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";
import { shardOf, shardSplit, shardWeights, splitIdentity } from "../../src/core/readings/shard-split.js";
import { shardRecordOf } from "../../src/core/readings/shard-merge.js";
import { processes } from "../../src/substrate/adapters/processes.js";
import { runVerify } from "../../src/substrate/compositions/verify-run.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

const tests = ["t/e.test.mjs", "t/a.test.mjs", "t/d.test.mjs", "t/b.test.mjs", "t/c.test.mjs"];

test("a shard is read as i/n with 1 <= i <= n", () => {
  expect(shardOf("2/3")).toEqual({ index: 2, count: 3 });
  for (const text of [undefined, "", "0/2", "3/2", "1/0", "a/2", "1/2/3", "-1/2", "1.5/2"]) expect(() => shardOf(text)).toThrow();
  expect(() => shardWeights({ "t/a.test.mjs": -1 })).toThrow();
  expect(() => shardWeights(["t/a.test.mjs"])).toThrow();
  expect(shardWeights({ "t/a.test.mjs": 2 })).toEqual({ "t/a.test.mjs": 2 });
});

test("the split takes every test once, by count without weights, and the same on every machine", () => {
  for (let count = 1; count <= 7; count++) {
    const parts = shardSplit(tests, count);
    expect(parts).toHaveLength(count);
    expect(parts.flat().sort()).toEqual([...tests].sort());
    const sizes = parts.map((part) => part.length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    expect(shardSplit([...tests].reverse(), count)).toEqual(parts);
  }
  expect(shardSplit(tests, 2)).toEqual([["t/a.test.mjs", "t/c.test.mjs", "t/e.test.mjs"], ["t/b.test.mjs", "t/d.test.mjs"]]);
});

test("weights place the heaviest test first on the lightest shard, and a test the map lacks weighs their mean", () => {
  const weights = { "t/a.test.mjs": 10, "t/b.test.mjs": 6, "t/c.test.mjs": 4 };
  expect(shardSplit(tests, 2, weights)).toEqual([["t/a.test.mjs", "t/b.test.mjs"], ["t/c.test.mjs", "t/d.test.mjs", "t/e.test.mjs"]]);
  const discovery = "d";
  expect(splitIdentity(discovery, 2, weights)).toBe(splitIdentity(discovery, 2, { "t/c.test.mjs": 4, "t/b.test.mjs": 6, "t/a.test.mjs": 10 }));
  expect(new Set([splitIdentity(discovery, 2, weights), splitIdentity(discovery, 3, weights), splitIdentity(discovery, 2, undefined), splitIdentity("e", 2, weights), splitIdentity(discovery, 2, { ...weights, "t/a.test.mjs": 9 })]).size).toBe(5);
});

const CONFIG = "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nverify:\n  checks:\n    - {id: integrity, command: node integrity.mjs}\n    - {id: report, command: node report.mjs, after: tests}\n  tests:\n    command: node {test}\n    under: t/\n```\n";

function git(cwd: string, ...args: string[]): string {
  const result = processes.run("git", ["-c", "user.name=kit", "-c", "user.email=kit@example.invalid", "-c", "commit.gpgsign=false", ...args], cwd);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function shardProject(prefix: string, files: Readonly<Record<string, string>> = {}): TemporaryProject {
  const project = temporaryProjects.open(prefix);
  projects.push(project);
  project.write({
    ".gitignore": "records/\nlocal.txt\n",
    "package.json": JSON.stringify({ type: "module" }),
    "kit/config.md": CONFIG,
    "integrity.mjs": "process.exit(0);\n",
    "report.mjs": "process.exit(0);\n",
    ...Object.fromEntries(tests.map((test) => [test, "process.exit(0);\n"])),
    "records/.keep": "",
    ...files,
  });
  git(project.root, "init", "-q");
  git(project.root, "add", "-A");
  git(project.root, "commit", "-q", "-m", "app");
  return project;
}

const request = (project: TemporaryProject, ...flags: string[]) => ({
  engineRoot: project.root,
  cwd: project.root,
  args: ["--root", project.root, "--config", join(project.root, "kit/config.md"), "--no-share", ...flags],
});

test("each shard runs its part, shard 1 the whole-tree checks, none the after-test checks, and records them on its commit", async () => {
  const project = shardProject("kit-shard-");
  const commit = git(project.root, "rev-parse", "HEAD");
  const tree = git(project.root, "rev-parse", "HEAD^{tree}");
  const ran = [];
  for (const index of [1, 2]) {
    const result = await runVerify(request(project, "--shard", `${index}/2`, "--record", `records/${index}.json`));
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Kit verify null\nKit shard ");
    expect(result.stdout).not.toContain("report");
    expect(result.stdout.includes("passed integrity")).toBe(index === 1);
    const record = shardRecordOf(readFileSync(join(project.root, `records/${index}.json`), "utf8"));
    expect(record).toMatchObject({ commit, tree, shard: { index, count: 2 } });
    expect(record.entries.every((entry) => entry.outcome === "passed" && entry.pass !== undefined && (entry.seconds ?? -1) >= 0)).toBe(true);
    expect(record.entries.some((entry) => entry.id === "integrity")).toBe(index === 1);
    ran.push(...record.entries.flatMap((entry) => (entry.test === undefined ? [] : [entry.test])));
  }
  expect(ran.sort()).toEqual([...tests].sort());
});

test("a shard refuses a changed worktree, a missing record, an index outside the split and a selection beside it", async () => {
  const project = shardProject("kit-shard-refusals-");
  expect((await runVerify(request(project, "--shard", "1/2"))).stderr).toContain("--record");
  expect((await runVerify(request(project, "--shard", "3/2", "--record", "records/1.json"))).exitCode).toBe(2);
  expect((await runVerify(request(project, "--shard", "1/2", "--record", "records/1.json", "--defer-group", "x"))).exitCode).toBe(2);
  project.write({ "integrity.mjs": "process.exit(0); // edited\n" });
  const dirty = await runVerify(request(project, "--shard", "1/2", "--record", "records/1.json"));
  expect(dirty.exitCode).toBe(2);
  expect(dirty.stderr).toContain("worktree has changes");
});

const VITEST = "node node_modules/vitest/vitest.mjs run --pool=forks --poolOptions.forks.isolate=true {tests} " +
  "--coverage.enabled --coverage.all=false --coverage.provider=custom --coverage.customProviderModule={provider} " +
  "--coverage.reporter=lcovonly --coverage.reportOnFailure --coverage.reportsDirectory={dir}";

test("a file a runner times keeps its own seconds, not its invocation's", async () => {
  const project = temporaryProjects.open("kit-shard-seconds-");
  projects.push(project);
  project.link(fileURLToPath(new URL("../../node_modules", import.meta.url)), "node_modules");
  project.write({
    ".gitignore": "node_modules\nrecords/\n",
    "package.json": JSON.stringify({ type: "module" }),
    "kit/config.md": `\`\`\`yaml\nroots: {src: src/, spec: spec/, oracle: t/}\nverify:\n  checks: []\n  tests:\n    command: ${VITEST}\n    under: t/\n\`\`\`\n`,
    "t/slow.test.ts": 'import { test } from "vitest";\ntest("slow", async () => { await new Promise((done) => setTimeout(done, 1500)); });\n',
    "t/quick.test.ts": 'import { test } from "vitest";\ntest("quick", () => {});\n',
  });
  git(project.root, "init", "-q");
  git(project.root, "add", "-A");
  git(project.root, "commit", "-q", "-m", "app");
  const result = await runVerify(request(project, "--shard", "1/1", "--record", "records/1.json"));
  expect(result.exitCode, result.stderr).toBe(0);
  const seconds = Object.fromEntries(shardRecordOf(readFileSync(join(project.root, "records/1.json"), "utf8")).entries.map((entry) => [entry.test, entry.seconds ?? -1]));
  expect(seconds["t/slow.test.ts"]).toBeGreaterThanOrEqual(1.4);
  expect(seconds["t/quick.test.ts"]).toBeLessThan(1);
}, 120_000);
