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

// Shared refs stay small, under a clock set ahead: a run deletes nothing while its own date is more than a day past
// the newest dated ref under the prefix, and still adds to today's ref. Each lane is run here, in this test's
// process, through the check and verify compositions, against a bare origin as the claim's main proof does.
const ENGINE = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

const DAY = 24 * 60 * 60 * 1000;
const PREFIX = "refs/kit-facts";
const OTHER_RUNTIME = "fedcba9876543210".repeat(4);
const CONFIG =
  "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nterms: spec/terms.md\nignore: [evidence/]\nverify:\n" +
  `  share: ${PREFIX}/\n` +
  "  checks: []\n  tests:\n    - command: node {test}\n      under: tests/\n      reaching: [src/core/readings/double.ts]\n" +
  "```\n";
const APP: Readonly<Record<string, string>> = {
  ...SMALL_APP,
  "kit/config.md": CONFIG,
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
function remote(): { origin: string; lane: (name: string) => Lane } {
  const project = temporaryProjects.open("kit-share-clock-");
  projects.push(project);
  const origin = join(project.root, "origin.git");
  git(project.root, "init", "--quiet", "--bare", origin);
  return {
    origin,
    lane(name) {
      const write = (files: Readonly<Record<string, string>>) =>
        project.write(Object.fromEntries(Object.entries(files).map(([path, text]) => [`${name}/${path}`, text])));
      write(APP);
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

// A clock set ahead: the run's date is today, as `calendar.now()` gives it, and the seeded refs are shifted back
// instead, so no clock is mocked. The claim reads "more than a day past the newest dated ref under the prefix":
// days are the refs' UTC dates, so a newest ref dated yesterday is exactly a day past, within the bound, and pruning
// goes on as usual; a newest ref dated two days or more before today is more than a day past, and nothing is deleted.

// Day refs of the lane's runtime and another, the newest the given number of days ago and of the other runtime,
// with older refs of both; and refs that are no day ref under the prefix, dated today, which never count as newest.
function seedSkewed(origin: string, runtime: string, newest: number): { readonly dated: readonly string[]; readonly other: readonly string[] } {
  const dated = [dayRef(OTHER_RUNTIME, newest), dayRef(runtime, newest + 2), dayRef(OTHER_RUNTIME, newest + 2), dayRef(runtime, newest + 6)];
  const other = [`${PREFIX}-old/${dayRef(runtime, 0).slice(PREFIX.length + 1)}`, `${PREFIX}/notes`];
  seed(origin, [...dated, ...other]);
  return { dated, other };
}

test("with the newest dated ref three days back, a publishing kit check deletes nothing and still adds to today's ref, with its own status and findings", async () => {
  const { origin, lane } = remote();
  const one = lane("one");
  const runtime = toolchain.runtime(one.root);
  // Newest at 3 days, older refs at 5 and 9 days.
  const { dated, other } = seedSkewed(origin, runtime, 3);
  const before = refsOn(origin);
  const today = dayRef(runtime, 0);
  expect(before).not.toContain(today);

  const ran = await one.check();
  expect(reportOf(ran).receipt.files.computed).toBeGreaterThan(0);
  for (const ref of [...dated, ...other]) expect.soft(refsOn(origin), `${ref} survives a clock set ahead`).toContain(ref);
  // The claim restricts only deletion: the run publishes its addition to today's ref as usual.
  expect(refsOn(origin)).toEqual([...before, today].sort());
  expect.soft(entriesOn(origin, today)).toEqual(expect.arrayContaining(factsIn(one.root)));
  const alone = await one.check("--no-share", "--fresh");
  expect.soft(ran.exitCode).toBe(alone.exitCode);
  expect.soft(reportOf(ran).findings).toEqual(reportOf(alone).findings);
}, 180_000);

test("with the newest dated ref three days back, a publishing kit verify deletes nothing and still adds to today's ref, with its own verdicts", async () => {
  const { origin, lane } = remote();
  const one = lane("one");
  const runtime = toolchain.runtime(one.root);
  const { dated, other } = seedSkewed(origin, runtime, 3);
  const before = refsOn(origin);
  const today = dayRef(runtime, 0);

  const ran = await one.verify();
  for (const ref of [...dated, ...other]) expect.soft(refsOn(origin), `${ref} survives a clock set ahead`).toContain(ref);
  expect(refsOn(origin)).toEqual([...before, today].sort());
  const unshared = await one.verify("--no-share", "--fresh");
  expect.soft(ran.exitCode).toBe(unshared.exitCode);
  expect.soft(verdictsOf(ran)).toEqual(verdictsOf(unshared));
}, 180_000);

test("with the newest dated ref two days back, more than a day past, a publishing kit check and kit verify delete nothing", async () => {
  const { origin, lane } = remote();
  const one = lane("one");
  const runtime = toolchain.runtime(one.root);
  const { dated, other } = seedSkewed(origin, runtime, 2);
  const before = refsOn(origin);
  const today = dayRef(runtime, 0);

  await one.check();
  for (const ref of [...dated, ...other]) expect.soft(refsOn(origin), `${ref} survives a check two days past`).toContain(ref);
  expect.soft(refsOn(origin)).toEqual([...before, today].sort());
  // The verify meets the refs as the check should have left them.
  seed(origin, dated);

  const two = lane("two");
  two.write(LEAF);
  await two.verify();
  for (const ref of [...dated, ...other]) expect.soft(refsOn(origin), `${ref} survives a verify two days past`).toContain(ref);
  expect(refsOn(origin)).toEqual([...before, today].sort());
}, 180_000);

const WITHIN: readonly { readonly newest: number; readonly name: string }[] = [
  { newest: 1, name: "yesterday, exactly a day back" },
  { newest: 0, name: "today" },
];
for (const { newest, name } of WITHIN) {
  test(`with the newest dated ref ${name}, a publishing kit check and kit verify prune as usual`, async () => {
    const { origin, lane } = remote();
    const one = lane("one");
    const runtime = toolchain.runtime(one.root);
    const { dated, other } = seedSkewed(origin, runtime, newest);
    const today = dayRef(runtime, 0);
    // The newest, yesterday's or today's, stays; the older refs, two or more days before it, go.
    const [latest, ...stale] = dated;
    const kept = [latest, ...other];

    await one.check();
    for (const ref of stale) expect.soft(refsOn(origin), `${ref} is dated before yesterday`).not.toContain(ref);
    expect(refsOn(origin)).toEqual([...new Set([...kept, today])].sort());

    seed(origin, stale);
    const two = lane("two");
    two.write(LEAF);
    await two.verify();
    for (const ref of stale) expect.soft(refsOn(origin), `${ref} is dated before yesterday`).not.toContain(ref);
    expect(refsOn(origin)).toEqual([...new Set([...kept, today])].sort());
  }, 180_000);
}
