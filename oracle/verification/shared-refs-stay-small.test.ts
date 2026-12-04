import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { CommandResponse } from "../../src/core/primitives/command.js";
import { sharedRefs } from "../../src/core/readings/shared-passes.js";
import { calendar } from "../../src/substrate/adapters/calendar.js";
import { evidenceStore } from "../../src/substrate/adapters/evidence-store.js";
import { processes } from "../../src/substrate/adapters/processes.js";
import { toolchain } from "../../src/substrate/adapters/toolchain.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { runVerify } from "../../src/substrate/compositions/verify-run.js";
import { SMALL_APP } from "../core/primitives/small-app.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

// Shared refs stay small: a run that publishes deletes the day refs under the share prefix dated before yesterday,
// a ref holds at most `verify.shareLimit` megabytes of entries, and a refused deletion or addition is said while
// the run goes on with its own store. Each lane is run here, in this test's process, through the check and verify
// compositions.
const ENGINE = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

const DAY = 24 * 60 * 60 * 1000;
const PREFIX = "refs/kit-facts";
const OTHER_RUNTIME = "fedcba9876543210".repeat(4);
// A limit far below what any shared entry takes: one byte, in megabytes.
const TINY = 0.000001;
const config = (limit?: number): string =>
  "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nterms: spec/terms.md\nignore: [evidence/]\nverify:\n" +
  `  share: ${PREFIX}/\n` +
  (limit === undefined ? "" : `  shareLimit: ${String(limit)}\n`) +
  "  checks: []\n  tests:\n    - command: node {test}\n      under: tests/\n      reaching: [src/core/readings/double.ts]\n" +
  "```\n";
const APP: Readonly<Record<string, string>> = {
  ...SMALL_APP,
  "kit/config.md": config(),
  "kit/legacy.json": "{}\n",
  "tests/a.test.mjs": "export {};\n",
};
// A file nothing imports: a lane that adds it computes a fact the ref lacks, and so has an addition to publish.
const LEAF = { "src/core/readings/half.ts": "export const half = (n: number): number => n * 0.5;\n" };

type Receipt = { readonly files: { readonly reused: number; readonly computed: number } };
type Report = { readonly findings: unknown; readonly receipt: Receipt };
type Lane = {
  readonly root: string;
  write(files: Readonly<Record<string, string>>): void;
  check(...flags: string[]): Promise<CommandResponse>;
  verify(...flags: string[]): Promise<CommandResponse>;
};

function git(cwd: string, ...args: string[]): string {
  const result = processes.run("git", args, cwd);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

// A bare repository as `origin` and lanes beside it, each its own Git directory and so its own store.
function remote(): { origin: string; lane: (name: string, limit?: number) => Lane } {
  const project = temporaryProjects.open("kit-share-small-");
  projects.push(project);
  const origin = join(project.root, "origin.git");
  git(project.root, "init", "--quiet", "--bare", origin);
  return {
    origin,
    lane(name, limit) {
      const write = (files: Readonly<Record<string, string>>) =>
        project.write(Object.fromEntries(Object.entries(files).map(([path, text]) => [`${name}/${path}`, text])));
      write({ ...APP, "kit/config.md": config(limit) });
      const root = join(project.root, name);
      git(root, "init", "--quiet");
      git(root, "remote", "add", "origin", origin);
      const base = ["--root", root, "--config", join(root, "kit/config.md")];
      return {
        root,
        write,
        check: (...flags) => runCheck({ engineRoot: ENGINE, args: [...base, "--baseline", join(root, "kit/legacy.json"), "--report", ...flags], cwd: root }),
        verify: (...flags) => runVerify({ engineRoot: ENGINE, args: [...base, ...flags], cwd: root }),
      };
    },
  };
}

function reportOf(response: CommandResponse): Report {
  const start = response.stdout.search(/^\{$/m);
  const end = response.stdout.search(/^\}$/m);
  if (start < 0 || end < 0) throw new Error(`no report: ${response.stdout}${response.stderr}`);
  return JSON.parse(response.stdout.slice(start, end + 1));
}

const verifySummary = (response: CommandResponse): unknown => {
  const line = response.stdout.split("\n").find((each) => each.startsWith("Kit verify {"));
  if (line === undefined) throw new Error(`no summary: ${response.stdout}${response.stderr}`);
  return JSON.parse(line.slice("Kit verify ".length));
};
// What a verify run found, without how it reached it: what it selected, and how many and which checks and tests failed.
const verdictsOf = (response: CommandResponse): unknown => {
  const summary = verifySummary(response);
  const counts = typeof summary === "object" && summary !== null ? Object.entries(summary).filter(([key]) => ["selected", "failed"].includes(key)) : [];
  return { ...Object.fromEntries(counts), failures: response.stdout.split("\n").filter((line) => line.startsWith("failed ")) };
};

// The ref a runtime's day lies on, the given number of days before today.
const dayRef = (runtime: string, daysAgo: number): string => sharedRefs(PREFIX, runtime, calendar.now() - daysAgo * DAY)[0];
const refsOn = (origin: string, prefix = "refs/"): string[] =>
  git(origin, "for-each-ref", "--format=%(refname)", prefix).split("\n").filter(Boolean).sort();
const tipOf = (origin: string, ref: string): string => git(origin, "for-each-ref", "--format=%(objectname)", ref);
// The bytes of the entries a ref's tree holds.
const bytesOn = (origin: string, ref: string): number =>
  git(origin, "ls-tree", "-r", "-l", ref)
    .split("\n")
    .filter(Boolean)
    .reduce((total, line) => total + Number(line.split(/\s+/)[3] ?? "0"), 0);
// The lines of one output that mention a limit and are not in the other.
const limitLines = (said: CommandResponse, unsaid: CommandResponse): string[] => {
  const before = new Set(unsaid.stdout.split("\n"));
  return said.stdout.split("\n").filter((line) => /limit/i.test(line) && !before.has(line));
};
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The entries a ref's tree holds.
const entriesOn = (origin: string, ref: string): string[] => git(origin, "ls-tree", "-r", "--name-only", ref).split("\n").filter(Boolean);

// The facts a clone's store holds, each at the path its kind and key give in a shared tree: the store's layout
// without the fan-out directory.
function factsIn(root: string): string[] {
  const store = evidenceStore.directory(root);
  const walk = (directory: string): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(directory, entry.name)) : entry.isFile() ? [join(directory, entry.name)] : [],
    );
  let found: string[];
  try {
    found = walk(store);
  } catch {
    return [];
  }
  return found
    .map((path) => relative(store, path).split("/"))
    .filter((parts) => ["facts", "project", "reaches"].includes(parts[0] ?? "") && parts.at(-1)?.endsWith(".json"))
    .map((parts) => [...parts.slice(0, -2), parts.at(-1)].join("/"))
    .sort();
}

// Refs on origin, each a commit of one small entry: so a ref is a ref Git can delete, and its tip names it alone.
function seed(origin: string, refs: readonly string[]): void {
  for (const ref of refs) {
    const blob = processes.run("git", ["hash-object", "-w", "--stdin"], origin, `${ref}\n`);
    if (blob.status !== 0) throw new Error(`git hash-object: ${blob.stderr}`);
    const tree = processes.run("git", ["mktree"], origin, `100644 blob ${blob.stdout.trim()}\tseed.txt\n`);
    if (tree.status !== 0) throw new Error(`git mktree: ${tree.stderr}`);
    const commit = git(origin, "-c", "user.name=Other", "-c", "user.email=other@example.com", "commit-tree", tree.stdout.trim(), "-m", ref);
    git(origin, "update-ref", ref, commit);
  }
}

// Each kind of ref the pruning must tell apart, for the lane's runtime and another: dated two and five days ago,
// which go, yesterday and today, which stay, and refs that are no day ref under the prefix, which stay too.
function seedDays(origin: string, runtime: string): { readonly stale: readonly string[]; readonly kept: readonly string[] } {
  const stale = [dayRef(runtime, 2), dayRef(runtime, 5), dayRef(OTHER_RUNTIME, 2), dayRef(OTHER_RUNTIME, 5)];
  const kept = [
    dayRef(runtime, 1),
    dayRef(OTHER_RUNTIME, 0),
    dayRef(OTHER_RUNTIME, 1),
    // Outside the prefix, though it shares the prefix's first characters and a dated name.
    `${PREFIX}-old/${dayRef(runtime, 5).slice(PREFIX.length + 1)}`,
    "refs/heads/main",
    // Under the prefix, but not of the dated form.
    `${PREFIX}/notes`,
  ];
  seed(origin, [...stale, ...kept]);
  return { stale, kept };
}

test("a publishing kit check deletes the refs under the prefix dated before yesterday and keeps the rest", async () => {
  const { origin, lane } = remote();
  const one = lane("one");
  const runtime = toolchain.runtime(one.root);
  const { stale, kept } = seedDays(origin, runtime);
  const ran = await one.check();
  expect(reportOf(ran).receipt.files.computed).toBeGreaterThan(0);
  const today = dayRef(runtime, 0);
  // It published today's ref, so it is a run that publishes.
  expect(refsOn(origin)).toContain(today);
  for (const ref of stale) expect.soft(refsOn(origin), `${ref} is dated before yesterday`).not.toContain(ref);
  expect(refsOn(origin)).toEqual([...kept, today].sort());
}, 120_000);

test("a publishing kit verify deletes the refs under the prefix dated before yesterday and keeps the rest", async () => {
  const { origin, lane } = remote();
  const one = lane("one");
  const runtime = toolchain.runtime(one.root);
  const { kept } = seedDays(origin, runtime);
  await one.verify();
  const today = dayRef(runtime, 0);
  expect(refsOn(origin)).toContain(today);
  expect(refsOn(origin)).toEqual([...kept, today].sort());
}, 120_000);

test("a run that does not publish deletes nothing: --fresh and --no-share, and kit verify --plan", async () => {
  const { origin, lane } = remote();
  const one = lane("one");
  seedDays(origin, toolchain.runtime(one.root));
  const before = refsOn(origin);
  await one.check("--fresh");
  await one.check("--no-share");
  await one.verify("--plan");
  await one.verify("--fresh");
  await one.verify("--no-share");
  expect(refsOn(origin)).toEqual(before);
}, 120_000);

test("with a tiny verify.shareLimit, an addition that would pass the limit is not published, and the run says so and goes on", async () => {
  const { origin, lane } = remote();
  const one = lane("one");
  await one.check();
  const today = dayRef(toolchain.runtime(one.root), 0);
  const tip = tipOf(origin, today);
  expect(tip).not.toBe("");
  const limitBytes = TINY * 1024 * 1024;

  // A check whose addition would take the ref past the limit.
  const small = lane("small", TINY);
  small.write(LEAF);
  const said = await small.check();
  expect(reportOf(said).receipt.files.computed).toBeGreaterThan(0);
  // The ref's tip stays, or the ref holds no more than the limit.
  if (tipOf(origin, today) !== tip) expect.soft(bytesOn(origin, today), "bytes on today's ref after a tip move").toBeLessThanOrEqual(limitBytes);
  const alone = await small.check("--no-share", "--fresh");
  expect.soft(limitLines(said, alone), said.stdout).not.toEqual([]);
  expect.soft(said.exitCode).toBe(alone.exitCode);
  expect.soft(reportOf(said).findings).toEqual(reportOf(alone).findings);

  // A verify whose addition would too.
  const verified = lane("verified", TINY);
  verified.write({ ...LEAF, "tests/b.test.mjs": "export const b = 2;\n" });
  const told = await verified.verify();
  // The ref's tip stays, or the ref holds no more than the limit.
  if (tipOf(origin, today) !== tip) expect.soft(bytesOn(origin, today), "bytes on today's ref after a tip move").toBeLessThanOrEqual(limitBytes);
  const unshared = await verified.verify("--no-share", "--fresh");
  expect.soft(limitLines(told, unshared), told.stdout).not.toEqual([]);
  expect.soft(told.exitCode).toBe(unshared.exitCode);
  expect.soft(verdictsOf(told)).toEqual(verdictsOf(unshared));
}, 180_000);

test("a refused deletion is said, and the run still adds to today's ref, with its own status and findings", async () => {
  const { origin, lane } = remote();
  // Origin refuses every deletion and takes every other update.
  const marker = "kit-oracle: deletions are closed here";
  const hook = join(origin, "hooks/update");
  processes.run("sh", [
    "-c",
    `printf '#!/bin/sh\\ncase "$3" in 0000000000000000000000000000000000000000) echo "${marker}" >&2; exit 1;; esac\\nexit 0\\n' > '${hook}' && chmod +x '${hook}'`,
  ]);
  const one = lane("one");
  const runtime = toolchain.runtime(one.root);
  const { stale } = seedDays(origin, runtime);
  const said = new RegExp([marker, ...stale].map(escaped).join("|"));
  const today = dayRef(runtime, 0);
  expect(refsOn(origin)).not.toContain(today);

  // The check's deletions are refused, and still it adds what it computed and keeps to today's ref.
  const checked = await one.check();
  expect(reportOf(checked).receipt.files.computed).toBeGreaterThan(0);
  const checkedFacts = factsIn(one.root);
  expect(checkedFacts).not.toEqual([]);
  for (const ref of stale) expect(refsOn(origin)).toContain(ref);
  expect.soft(checked.stdout).toMatch(said);
  expect(refsOn(origin), "today's ref after a check whose deletions were refused").toContain(today);
  expect.soft(entriesOn(origin, today)).toEqual(expect.arrayContaining(checkedFacts));
  const alone = await one.check("--no-share", "--fresh");
  expect.soft(checked.exitCode).toBe(alone.exitCode);
  expect.soft(reportOf(checked).findings).toEqual(reportOf(alone).findings);

  const two = lane("two");
  two.write(LEAF);
  const tip = tipOf(origin, today);
  // The verify's deletions are refused too, and still it adds the fact it computed to today's ref.
  const verified = await two.verify();
  const verifiedFacts = factsIn(two.root);
  expect(verifiedFacts.filter((path) => !checkedFacts.includes(path))).not.toEqual([]);
  for (const ref of stale) expect(refsOn(origin)).toContain(ref);
  expect.soft(verified.stdout).toMatch(said);
  expect.soft(tipOf(origin, today), "today's tip after a verify whose deletions were refused").not.toBe(tip);
  expect.soft(entriesOn(origin, today)).toEqual(expect.arrayContaining(verifiedFacts));
  const unshared = await two.verify("--no-share", "--fresh");
  expect.soft(verified.exitCode).toBe(unshared.exitCode);
  expect.soft(verdictsOf(verified)).toEqual(verdictsOf(unshared));
}, 180_000);
