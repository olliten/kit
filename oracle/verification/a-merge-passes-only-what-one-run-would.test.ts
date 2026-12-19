import { join } from "node:path";
import { readFileSync } from "node:fs";
import { afterEach, expect, test } from "vitest";
import type { ShardEntry, ShardRecord } from "../../src/core/primitives/shard-record.js";
import { type MergeHere, runEnv, runEnvKeys, shardMerge, shardRecordOf } from "../../src/core/readings/shard-merge.js";
import { heldKey } from "../../src/core/readings/verdict-reuse.js";
import { processes } from "../../src/substrate/adapters/processes.js";
import { runVerify } from "../../src/substrate/compositions/verify-run.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

const COMMIT = "a".repeat(40);
const TREE = "b".repeat(40);
const ENV = runEnv(["FC_NUM_RUNS"], { FC_NUM_RUNS: "100" });
const here: MergeHere = { commit: COMMIT, tree: TREE, discovery: "d", env: ENV, tests: ["t/a", "t/b", "t/c"], checks: ["lint"] };
const ids = ["lint", "test:t/a", "test:t/b", "test:t/c"];
const entryOf = (id: string, outcome: ShardEntry["outcome"] = "passed"): ShardEntry => ({ id, outcome, ...(id.startsWith("test:") ? { test: id.slice(5) } : {}) });
const recordOf = (index: number, count: number, entries: readonly ShardEntry[], change: Partial<ShardRecord> = {}): ShardRecord => ({
  version: 1, commit: COMMIT, tree: TREE, shard: { index, count }, discovery: "d", split: "s", env: ENV, entries, ...change,
});
const whole = (): [ShardRecord, ShardRecord] => [recordOf(1, 2, [entryOf("lint"), entryOf("test:t/a")]), recordOf(2, 2, [entryOf("test:t/b"), entryOf("test:t/c", "unrecorded")])];

test("records of every shard, each test and check once and passed, on this commit, tree, discovery and split, merge", () => {
  expect(shardMerge(whole(), here)).toEqual({ problems: [], entries: [entryOf("lint"), entryOf("test:t/a"), entryOf("test:t/b"), entryOf("test:t/c", "unrecorded")] });
});

test.each<[string, (records: [ShardRecord, ShardRecord]) => ShardRecord[], string]>([
  ["no records", () => [], "no shard records"],
  ["a missing shard", (records) => records.slice(0, 1), "missing shard 2/2"],
  ["a shard twice", (records) => [...records, records[1]], "duplicated shard 2/2"],
  ["another split count", (records) => [records[0], { ...(records[1]), shard: { index: 2, count: 3 } }], "split into 3"],
  ["another commit", (records) => [records[0], { ...(records[1]), commit: "c".repeat(40) }], "ran on commit"],
  ["another tree", (records) => [{ ...(records[0]), tree: "c".repeat(40) }, records[1]], "ran on tree"],
  ["another discovery", (records) => [{ ...(records[0]), discovery: "e" }, records[1]], "another discovery"],
  ["another env", (records) => [records[0], { ...records[1], env: runEnv(["FC_NUM_RUNS"], { FC_NUM_RUNS: "25" }) }], "foreign env in shard 2/2"],
  ["another set of env keys", (records) => [{ ...records[0], env: runEnv([], {}) }, records[1]], "foreign env in shard 1/2"],
  ["an env other than the merge requires", (records) => records.map((record) => ({ ...record, env: runEnv(["FC_NUM_RUNS"], { FC_NUM_RUNS: "25" }) })), "foreign env"],
  ["another split", (records) => [records[0], { ...(records[1]), split: "t" }], "another split"],
  ["a missing test", (records) => [records[0], { ...(records[1]), entries: [entryOf("test:t/b")] }], "missing test:t/c"],
  ["a missing check", (records) => [{ ...(records[0]), entries: [entryOf("test:t/a")] }, records[1]], "missing lint"],
  ["a test twice", (records) => [{ ...(records[0]), entries: [entryOf("lint"), entryOf("test:t/a"), entryOf("test:t/b")] }, records[1]], "duplicated test:t/b"],
  ["a failed test", (records) => [records[0], { ...(records[1]), entries: [entryOf("test:t/b", "failed"), entryOf("test:t/c")] }], "failed test:t/b"],
  ["an invalidated test", (records) => [records[0], { ...(records[1]), entries: [entryOf("test:t/b", "invalidated"), entryOf("test:t/c")] }], "invalidated test:t/b"],
  ["a foreign test", (records) => [records[0], { ...(records[1]), entries: [...(records[1]).entries, entryOf("test:t/z")] }], "foreign test:t/z"],
  ["a foreign check", (records) => [{ ...(records[0]), entries: [...(records[0]).entries, entryOf("report")] }, records[1]], "foreign report"],
])("%s fails the merge and is named", (_, change, named) => {
  const { problems } = shardMerge(change(whole()), here);
  expect(problems.join("\n")).toContain(named);
});

test("law: a merge passes exactly when one record set covers every test and check once, each passed, on one commit, tree and split", () => {
  let seed = 7;
  const next = (below: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % below;
  };
  const outcomes: ShardEntry["outcome"][] = ["passed", "unrecorded", "invalidated", "failed"];
  for (let round = 0; round < 2000; round++) {
    const count = 1 + next(3);
    const entries: ShardEntry[][] = Array.from({ length: count }, () => []);
    const times = new Map<string, number>();
    let good = true;
    for (const id of [...ids, "test:t/z"]) {
      const copies = id === "test:t/z" ? (next(8) === 0 ? 1 : 0) : next(8) === 0 ? next(2) * 2 : 1;
      times.set(id, copies);
      for (let copy = 0; copy < copies; copy++) {
        const outcome = outcomes[next(10) < 8 ? 0 : next(4)] ?? "passed";
        if (outcome === "failed" || outcome === "invalidated") good = false;
        entries[next(count)]?.push(entryOf(id, outcome));
      }
    }
    const shuffled = next(10) === 0;
    const foreign = next(10) === 0;
    const records = entries.map((list, at) => recordOf(at + 1, count, list, {
      ...(shuffled && at === count - 1 ? { tree: "c".repeat(40) } : {}),
      ...(foreign && at === 0 ? { env: runEnv(["FC_NUM_RUNS"], { FC_NUM_RUNS: "25" }) } : {}),
    }));
    const drop = next(10) === 0;
    const dropped = drop ? records.slice(1) : records;
    const covered = ids.every((id) => times.get(id) === 1) && times.get("test:t/z") === 0;
    expect(shardMerge(dropped, here).problems.length === 0).toBe(good && covered && !shuffled && !(foreign && !drop) && dropped.length === count);
  }
});

test("the run environment is the named keys and their values, in any order, with an unset key apart from an empty one", () => {
  expect(runEnvKeys("B, A,B")).toEqual(["A", "B"]);
  expect(runEnvKeys(undefined)).toEqual([]);
  expect(() => runEnvKeys("A,=B")).toThrow();
  expect(runEnv(["B", "A"], { A: "a", B: "b" }).digest).toBe(runEnv(["A", "B"], { B: "b", A: "a" }).digest);
  expect(runEnv(["A"], {}).digest).not.toBe(runEnv(["A"], { A: "" }).digest);
  expect(runEnv(["A"], { A: "1" }).digest).not.toBe(runEnv(["A"], { A: "2" }).digest);
});

test("a record whose pass is not its own, or that passed without one, is refused", () => {
  const verdict = { check: "test:t/a", seconds: 1, states: { "t/a": "x" } };
  const record = (entry: unknown) => JSON.stringify({ ...recordOf(1, 1, []), entries: [entry] });
  expect(shardRecordOf(record({ id: "test:t/a", test: "t/a", outcome: "passed", pass: { kind: "k", key: heldKey(verdict), text: JSON.stringify(verdict) } })).entries).toHaveLength(1);
  expect(() => shardRecordOf(record({ id: "test:t/a", test: "t/a", outcome: "passed", pass: { kind: "k", key: "other", text: JSON.stringify(verdict) } }))).toThrow();
  expect(() => shardRecordOf(record({ id: "test:t/b", test: "t/b", outcome: "passed", pass: { kind: "k", key: heldKey(verdict), text: JSON.stringify(verdict) } }))).toThrow();
  expect(() => shardRecordOf(record({ id: "test:t/a", test: "t/a", outcome: "passed" }))).toThrow();
  expect(() => shardRecordOf(record({ id: "test:t/a", test: "t/b", outcome: "unrecorded" }))).toThrow();
  expect(() => shardRecordOf("{")).toThrow();
  expect(() => shardRecordOf(JSON.stringify({ ...recordOf(1, 1, []), env: undefined }))).toThrow();
});

const TESTS = ["t/a.test.mjs", "t/b.test.mjs", "t/c.test.mjs"];
const CONFIG = "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nverify:\n  checks:\n    - {id: integrity, command: node integrity.mjs}\n    - {id: report, command: \"node report.mjs {evidence}\", after: tests}\n  tests:\n    command: node {test}\n    under: t/\n```\n";
const REPORT = 'import { readFileSync, writeFileSync } from "node:fs";\nconst tests = Object.keys(JSON.parse(readFileSync(process.argv[2], "utf8")).tests).sort();\nwriteFileSync("records/report.txt", tests.join(","));\n';

function git(cwd: string, ...args: string[]): string {
  const result = processes.run("git", ["-c", "user.name=kit", "-c", "user.email=kit@example.invalid", "-c", "commit.gpgsign=false", ...args], cwd);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function mergeProject(prefix: string, files: Readonly<Record<string, string>> = {}): TemporaryProject {
  const project = temporaryProjects.open(prefix);
  projects.push(project);
  project.write({
    ".gitignore": "records/\nlocal.txt\n",
    "package.json": JSON.stringify({ type: "module" }),
    "kit/config.md": CONFIG,
    "integrity.mjs": "process.exit(0);\n",
    "report.mjs": REPORT,
    "t/a.test.mjs": 'import { readFileSync } from "node:fs";\nreadFileSync("local.txt");\n',
    "t/b.test.mjs": "process.exit(0);\n",
    "t/c.test.mjs": "process.exit(0);\n",
    "local.txt": "1",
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

async function shards(project: TemporaryProject, count: number): Promise<string[]> {
  const records: string[] = [];
  for (let index = 1; index <= count; index++) {
    await runVerify(request(project, "--shard", `${index}/${count}`, "--record", `records/${index}.json`));
    records.push(`records/${index}.json`);
  }
  return records;
}

test("a merge of every shard passes as one run does, runs no test, runs the after-test checks over every test, and writes the next weights", async () => {
  const project = mergeProject("kit-merge-");
  const records: string[] = [];
  for (const index of [1, 2]) {
    expect((await runVerify(request(project, "--shard", `${index}/2`, "--record", `records/${index}.json`))).exitCode).toBe(0);
    records.push(`records/${index}.json`);
  }
  const merged = await runVerify(request(project, "--merge", ...records, "--weights-out", "records/weights.json"));
  expect(merged.exitCode).toBe(0);
  for (const test of TESTS) expect(merged.stdout).toContain(`merged test:${test}`);
  expect(merged.stdout).toContain("merged integrity");
  expect(merged.stdout).toContain("passed report");
  expect(merged.stdout).not.toMatch(/^passed test:/m);
  expect(readFileSync(join(project.root, "records/report.txt"), "utf8")).toBe(TESTS.join(","));
  const summary = JSON.parse(merged.stdout.split("Kit verify ")[1] ?? "{}");
  expect(summary).toMatchObject({ scope: "all", failed: 0, merge: { shards: 2, merged: 4, groups: [{ takes: 3, merged: 3 }] } });
  expect(Object.keys(JSON.parse(readFileSync(join(project.root, "records/weights.json"), "utf8")))).toEqual(TESTS);
  expect((await runVerify(request(project))).stdout).toMatch(/^reused test:t\/a\.test\.mjs$/m);
});

test("a merge fails, naming it, where one run would fail or the shards do not cover the gate once", async () => {
  const project = mergeProject("kit-merge-fails-", { "t/c.test.mjs": "process.exit(3);\n" });
  const records = await shards(project, 2);
  expect((await runVerify(request(project))).exitCode).toBe(1);
  const failed = await runVerify(request(project, "--merge", ...records));
  expect(failed.exitCode).toBe(1);
  expect(failed.stdout).toContain("failed test:t/c.test.mjs");
  expect(failed.stdout).not.toContain("passed report");
  const half = await runVerify(request(project, "--merge", records[0] ?? ""));
  expect(half.stdout).toContain("missing shard 2/2");
});

test("a pass that no longer holds here, or a commit that moved, fails the merge", async () => {
  const project = mergeProject("kit-merge-stale-");
  const records = await shards(project, 1);
  project.write({ "local.txt": "2" });
  const stale = await runVerify(request(project, "--merge", ...records));
  expect(stale.exitCode).toBe(1);
  expect(stale.stdout).toContain("stale test:t/a.test.mjs");
  project.write({ "local.txt": "1", "t/b.test.mjs": "process.exit(0); // moved\n" });
  git(project.root, "commit", "-q", "-am", "moved");
  const moved = await runVerify(request(project, "--merge", ...records));
  expect(moved.exitCode).toBe(1);
  expect(moved.stdout).toContain("ran on commit");
  project.write({ "t/b.test.mjs": "process.exit(0); // dirty\n" });
  expect((await runVerify(request(project, "--merge", ...records))).stderr).toContain("worktree has changes");
});

test("shards under different property counts, or under counts the merge does not require, fail it as a foreign env", async () => {
  const project = mergeProject("kit-merge-env-");
  const environment = processes.environment;
  let runs = "100";
  const under = async (value: string, ...flags: string[]) => {
    runs = value;
    return runVerify(request(project, "--env-keys", "KIT_PROOF_RUNS", ...flags));
  };
  Object.assign(processes, { environment: (name: string) => (name === "KIT_PROOF_RUNS" ? runs : environment(name)) });
  try {
    await under("100", "--shard", "1/2", "--record", "records/1.json");
    await under("25", "--shard", "2/2", "--record", "records/2.json");
    const mixed = await under("100", "--merge", "records/1.json", "records/2.json");
    expect(mixed.exitCode).toBe(1);
    expect(mixed.stdout).toContain("foreign env in shard 2/2");
    await under("100", "--shard", "2/2", "--record", "records/2.json");
    expect((await under("100", "--merge", "records/1.json", "records/2.json")).exitCode).toBe(0);
    expect((await under("25", "--merge", "records/1.json", "records/2.json")).stdout).toContain("foreign env in shard 1/2");
  } finally {
    Object.assign(processes, { environment });
  }
});
