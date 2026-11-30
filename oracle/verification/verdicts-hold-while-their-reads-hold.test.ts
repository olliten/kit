import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { heldKey, holding, verdictOf } from "../../src/core/readings/verdict-reuse.js";
import { digest } from "../../src/core/readings/fact-keys.js";
import { filesystem } from "../../src/substrate/adapters/filesystem.js";
import { runVerify } from "../../src/substrate/compositions/verify-run.js";
import { moduleDoubles } from "../substrate/adapters/module-doubles.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const projects: TemporaryProject[] = [];
afterEach(() => {
  moduleDoubles.restore();
  for (const project of projects.splice(0)) project.dispose();
});

const lint = 'import { readFileSync } from "node:fs";\nreadFileSync("data.txt");\n';
const APP = {
  // A repository, so the store lives in its own Git directory.
  ".git/HEAD": "ref: refs/heads/main\n",
  "kit/config.md":
    "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nverify:\n  checks:\n    - {id: lint, command: node lint.mjs}\n  tests:\n    command: node {test}\n    under: tests/\n```\n",
  "lint.mjs": lint,
  "data.txt": "1",
  "lib/a.mjs": "export const a = 1;\n",
  "tests/a.test.mjs": 'import { a } from "../lib/a.mjs";\nif (a !== 1) process.exit(1);\n',
  "tests/b.test.mjs": 'import { readFileSync } from "node:fs";\nreadFileSync("b.txt");\n',
  "b.txt": "b",
};

function app(): { project: TemporaryProject; verify: (...flags: string[]) => ReturnType<typeof runVerify> } {
  const project = temporaryProjects.open("kit-verify-");
  projects.push(project);
  project.write(APP);
  const config = join(project.root, "kit/config.md");
  return {
    project,
    verify: (...flags) => runVerify({ engineRoot: project.root, args: ["--root", project.root, "--config", config, ...flags], cwd: project.root }),
  };
}
const summary = (stdout: string) => JSON.parse(stdout.slice(stdout.indexOf("Kit verify ") + 11));
const rejectionPrefix = "Recording not kept: ";
const rejections = (stderr: string): unknown[] => stderr.split("\n").filter((line) => line.startsWith(rejectionPrefix)).map((line) => {
  const parsed: unknown = JSON.parse(line.slice(rejectionPrefix.length));
  return parsed;
});

async function observed(project: TemporaryProject, modified?: (path: string, value: number | undefined) => number | undefined) {
  const calls: { operation: string; path: string }[] = [];
  const relative = (path: string) => path.startsWith(`${project.root}/`) ? path.slice(project.root.length + 1) : path;
  moduleDoubles.restore();
  moduleDoubles.replace(new URL("../../src/substrate/adapters/filesystem.ts", import.meta.url).pathname, {
    filesystem: {
      ...filesystem,
      state(path: string) { calls.push({ operation: "state", path: relative(path) }); return filesystem.state(path); },
      kind(path: string) { calls.push({ operation: "kind", path: relative(path) }); return filesystem.kind(path); },
      version(path: string) { calls.push({ operation: "version", path: relative(path) }); return filesystem.version(path); },
      modified(path: string) {
        calls.push({ operation: "modified", path: relative(path) });
        const value = filesystem.modified(path);
        return modified === undefined ? value : modified(relative(path), value);
      },
    },
  });
  const loaded = await import("../../src/substrate/compositions/verify-run.js");
  return {
    calls,
    verify: (...flags: string[]) => loaded.runVerify({ engineRoot: project.root, args: ["--root", project.root, "--config", join(project.root, "kit/config.md"), ...flags], cwd: project.root }),
  };
}

test("a pass is reused while every path it read holds, and an edit reruns only what read it", async () => {
  const { project, verify } = app();
  expect(summary((await verify()).stdout)).toMatchObject({ ran: 3, failed: 0, recorded: 3 });
  const again = await verify();
  expect(summary(again.stdout)).toMatchObject({ reused: 3, ran: 0 });
  expect(rejections(again.stderr)).toEqual([]);
  project.write({ "data.txt": "2" });
  expect((await verify("--plan")).stdout).toBe("run lint\nreuse test:tests/a.test.mjs\nreuse test:tests/b.test.mjs\n");
  project.write({ "lib/a.mjs": "export const a = 1; // still one\n" });
  const edited = await verify();
  expect(edited.stdout).toContain("passed lint\npassed test:tests/a.test.mjs\nreused test:tests/b.test.mjs\n");
  const fresh = await verify("--fresh");
  expect(summary(fresh.stdout)).toMatchObject({ reused: 0, ran: 3 });
  expect(rejections(fresh.stderr)).toEqual([]);
});

test("a pass that loaded no Kit code holds across Kits that read the app from outside it", async () => {
  const { project } = app();
  const kits = temporaryProjects.open("kit-engines-");
  projects.push(kits);
  kits.write({ "one/src/a.ts": "export const a = 1;\n", "two/src/a.ts": "export const a = 2;\n" });
  const config = join(project.root, "kit/config.md");
  const verify = (engineRoot: string, ...flags: string[]) =>
    runVerify({ engineRoot, args: ["--root", project.root, "--config", config, ...flags], cwd: project.root });
  expect((await verify(join(kits.root, "one"))).exitCode).toBe(0);
  expect((await verify(join(kits.root, "one"), "--plan")).stdout).toContain("reuse lint\n");
  // Kit's source decides how a pass is recorded, not whether it passes, so another Kit's release reuses it.
  expect((await verify(join(kits.root, "two"), "--plan")).stdout).toContain("reuse lint\n");
  // A Kit that is the app is read like the rest of it, so its own edits don't set its passes apart.
  expect((await verify(project.root)).exitCode).toBe(0);
  project.write({ "src/unread.ts": "export const unread = 1;\n" });
  expect((await verify(project.root, "--plan")).stdout).toContain("reuse lint\n");
});

test("the app's package.json, which Node's own loader reads unseen, is part of the runtime a pass is kept under", async () => {
  const { project, verify } = app();
  project.write({ "package.json": "{}\n" });
  expect((await verify()).exitCode).toBe(0);
  expect((await verify("--plan")).stdout).toContain("reuse lint\n");
  project.write({ "package.json": '{"imports": {"#data": "./data.txt"}}\n' });
  expect((await verify("--plan")).stdout).toContain("run lint\n");
});

test("a path a check only probed holds while it is the same kind, whatever it holds", async () => {
  const { project, verify } = app();
  project.write({ "tests/c.test.mjs": 'import { existsSync } from "node:fs";\nif (!existsSync("flag.txt")) process.exit(1);\n', "flag.txt": "on" });
  const watched = await observed(project, (path) => path.endsWith("/started") ? 100 : path === "flag.txt" ? 101 : 0);
  const initial = await watched.verify();
  expect(summary(initial.stdout)).toMatchObject({ failed: 0 });
  expect(rejections(initial.stderr)).toEqual([]);
  expect(watched.calls.filter((call) => call.path === "flag.txt")).toEqual([
    { operation: "kind", path: "flag.txt" }, { operation: "modified", path: "flag.txt" },
  ]);
  project.write({ "flag.txt": "still on" });
  expect((await verify("--plan")).stdout).toContain("reuse test:tests/c.test.mjs");
  project.remove("flag.txt");
  expect((await verify("--plan")).stdout).toContain("run test:tests/c.test.mjs");
});

test("a failure is never kept, and exits 1", async () => {
  const { project, verify } = app();
  project.write({ "tests/c.test.mjs": "process.exit(3);\n" });
  const failed = await verify();
  expect(failed.exitCode).toBe(1);
  expect(failed.stdout).toContain("failed test:tests/c.test.mjs");
  expect(failed.stderr).toContain("test:tests/c.test.mjs failed:");
  expect((await verify("--plan")).stdout).toContain("run test:tests/c.test.mjs");
});

test("a pass during which a path it read changed is reported and not kept", async () => {
  const { project, verify } = app();
  await verify();
  project.write({ "lint.mjs": 'import { appendFileSync, readFileSync } from "node:fs";\nreadFileSync("data.txt");\nappendFileSync("data.txt", "+");\n' });
  expect(summary((await verify()).stdout)).toMatchObject({ ran: 1, recorded: 0, unrecorded: 1 });
});

test("a pass during which a path it read changed is not kept on a first run either, with nothing kept before it", async () => {
  const { project, verify } = app();
  project.write({ "lint.mjs": 'import { appendFileSync, readFileSync } from "node:fs";\nreadFileSync("data.txt");\nappendFileSync("data.txt", "+");\n' });
  const watched = await observed(project, (path) => path.endsWith("/started") ? 100 : path === "data.txt" ? 101 : 0);
  const initial = await watched.verify();
  expect(summary(initial.stdout)).toMatchObject({ ran: 3, recorded: 2, unrecorded: 1 });
  expect(initial.exitCode).toBe(1);
  expect(watched.calls.filter((call) => call.path === "data.txt").map((call) => call.operation)).toEqual(["version", "state", "modified", "kind"]);
  expect(initial.stderr).not.toContain(project.root);
  expect((await verify("--plan")).stdout).toContain("run lint\n");
  expect(rejections(initial.stderr)).toEqual([{ check: "lint", reason: "modified-after-start", key: "data.txt", startedMs: 100, modifiedMs: 101 }]);
});

test("runs on different trees each keep theirs, and the one whose paths hold is reused", () => {
  const one = { check: "lint", seconds: 1, states: { "data.txt": "file:1" } };
  const two = { check: "lint", seconds: 1, states: { "data.txt": "file:2" } };
  expect(heldKey(one)).not.toBe(heldKey(two));
  expect(holding([one, two], new Map([["data.txt", "file:2"]]))).toBe(two);
  expect(holding([one, two], new Map([["data.txt", "file:3"]]))).toBeUndefined();
  expect(verdictOf(JSON.stringify(one))).toEqual(one);
  expect(verdictOf("{")).toBeNull();
  expect(verdictOf(JSON.stringify({ check: "lint", seconds: 1, states: { a: 1 } }))).toBeNull();
});

test("a check declared after the tests runs once their passes are kept, and is not kept when a test's pass was not", async () => {
  const { project, verify } = app();
  project.write({
    "kit/config.md":
      "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nverify:\n  checks:\n    - {id: lint, command: node lint.mjs}\n    - {id: after, command: node -e 0, after: tests}\n  tests:\n    command: node {test}\n    under: tests/\n```\n",
    "tests/c.test.mjs": "process.exit(3);\n",
  });
  const failed = await verify();
  expect(failed.exitCode).toBe(1);
  expect(failed.stdout).toContain("passed after\n");
  expect(summary(failed.stdout)).toMatchObject({ ran: 5, failed: 1, recorded: 3, unrecorded: 1 });
  const fresh = await verify("--fresh");
  expect(summary(fresh.stdout)).toMatchObject({ reused: 0, ran: 5, failed: 1, recorded: 0, unrecorded: 0 });
  expect(rejections(fresh.stderr)).toEqual([]);
  project.write({ "tests/c.test.mjs": "process.exit(0);\n" });
  expect(summary((await verify()).stdout)).toMatchObject({ reused: 3, ran: 2, failed: 0, recorded: 2 });
  expect(summary((await verify()).stdout)).toMatchObject({ reused: 5, ran: 0 });
  expect(rejections(failed.stderr)).toEqual([{ check: "after", reason: "prior-results-not-kept" }]);
}, 120_000);

test("a planned mismatch reports only the first sorted key and digests without extending filesystem observations", async () => {
  const { project, verify } = app();
  const before = "PRIVATE_READ_BYTES_BEFORE";
  const after = `${before}+`;
  const reader = 'import { readFileSync, appendFileSync } from "node:fs";\nreadFileSync("z-private.txt");\nreadFileSync("a-private.txt");\n';
  project.write({ "a-private.txt": before, "z-private.txt": before, "lint.mjs": reader });
  expect((await verify()).exitCode).toBe(0);
  const writer = `${reader}const environmentValue = "PRIVATE_ENV_VALUE";\nappendFileSync("a-private.txt", "+");\nappendFileSync("z-private.txt", "+");\n`;
  project.write({ "lint.mjs": writer });
  const watched = await observed(project, () => 0);
  const rejected = await watched.verify();
  expect(summary(rejected.stdout)).toMatchObject({ reused: 2, ran: 1, failed: 0, recorded: 0, unrecorded: 1, invalidated: 1 });
  expect(rejected.exitCode).toBe(1);
  expect(rejected.stdout.startsWith("passed lint\nreused test:tests/a.test.mjs\nreused test:tests/b.test.mjs\nKit verify ")).toBe(true);
  expect(rejected.stdout).not.toContain(rejectionPrefix);
  expect(watched.calls.filter((call) => call.path === "a-private.txt" || call.path === "z-private.txt")).toEqual([
    { operation: "version", path: "a-private.txt" }, { operation: "state", path: "a-private.txt" },
    { operation: "version", path: "z-private.txt" }, { operation: "state", path: "z-private.txt" },
    { operation: "version", path: "a-private.txt" }, { operation: "state", path: "a-private.txt" },
    { operation: "version", path: "z-private.txt" }, { operation: "state", path: "z-private.txt" },
  ]);
  for (const privateValue of [before, after, `file:${digest(before)}`, `file:${digest(after)}`, writer, "PRIVATE_ENV_VALUE", "node lint.mjs", project.root]) expect(rejected.stderr).not.toContain(privateValue);
  expect((await watched.verify("--plan")).stdout).toContain("run lint\n");
  expect(rejections(rejected.stderr)).toEqual([{
    check: "lint", reason: "state-mismatch", key: "a-private.txt",
    plannedStateDigest: digest(`file:${digest(before)}`), currentStateDigest: digest(`file:${digest(after)}`),
  }]);
});

test("a directory touched during a check is judged by its listing, without a false rejection or extra observations", async () => {
  const { project } = app();
  project.directory("listed");
  project.write({ "lint.mjs": 'import { readdirSync, writeFileSync, unlinkSync } from "node:fs";\nreaddirSync("listed");\nwriteFileSync("listed/temporary", "x");\nunlinkSync("listed/temporary");\n' });
  const watched = await observed(project, (path) => path.endsWith("/started") ? 100 : path === "listed" ? 101 : 0);
  const result = await watched.verify();
  expect(result.exitCode).toBe(0);
  expect(summary(result.stdout)).toMatchObject({ recorded: 3, unrecorded: 0, invalidated: 0 });
  expect(rejections(result.stderr)).toEqual([]);
  expect(watched.calls.filter((call) => call.path === "listed").map((call) => call.operation)).toEqual(["version", "state", "modified", "kind"]);
});

test("a package's modified-time rejection reports its existing lockfile guard without another probe", async () => {
  const { project } = app();
  project.write({
    "package-lock.json": '{"lockfileVersion":3,"packages":{"node_modules/example":{"version":"1.0.0"}}}\n',
    "node_modules/example/package.json": '{"name":"example","version":"1.0.0"}\n',
    "node_modules/example/index.js": "export const value = 1;\n",
    "lint.mjs": 'import { readFileSync, appendFileSync } from "node:fs";\nreadFileSync("node_modules/example/index.js");\nappendFileSync("package-lock.json", "\\n");\n',
  });
  const watched = await observed(project, (path) => path.endsWith("/started") ? 100 : path === "package-lock.json" ? 101 : 0);
  const result = await watched.verify();
  expect(result.exitCode).toBe(1);
  expect(summary(result.stdout)).toMatchObject({ failed: 0, recorded: 2, unrecorded: 1, invalidated: 1 });
  expect(watched.calls.filter((call) => call.path === "package-lock.json").map((call) => call.operation)).toEqual(["modified", "kind"]);
  expect(result.stderr).not.toContain(project.root);
  expect(rejections(result.stderr)).toEqual([{ check: "lint", reason: "modified-after-start", key: "#package:node_modules/example", guardPath: "package-lock.json", startedMs: 100, modifiedMs: 101 }]);
});
