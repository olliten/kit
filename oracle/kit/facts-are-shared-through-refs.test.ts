import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, expect, test } from "vitest";
import { sharedRefs } from "../../src/core/readings/shared-passes.js";
import { calendar } from "../../src/substrate/adapters/calendar.js";
import { evidenceStore } from "../../src/substrate/adapters/evidence-store.js";
import { processes } from "../../src/substrate/adapters/processes.js";
import { toolchain } from "../../src/substrate/adapters/toolchain.js";
import { SMALL_APP } from "../core/primitives/small-app.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

// Each lane runs the real launchers, `node scripts/kit-check.mjs` and `node scripts/kit-verify.mjs`, as a clone's
// gate would.
const ENGINE = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

const DAY = 24 * 60 * 60 * 1000;
const PREFIX = "refs/kit-facts";
// The small app, with sharing declared, and a test group chosen by reach so `kit verify` reads the snapshot too.
const APP: Readonly<Record<string, string>> = {
  ...SMALL_APP,
  "kit/config.md":
    "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nterms: spec/terms.md\nignore: [evidence/]\nverify:\n" +
    `  share: ${PREFIX}/\n  checks: []\n  tests:\n    - command: node {test}\n      under: tests/\n      reaching: [src/core/readings/double.ts]\n` +
    "```\n",
  "kit/legacy.json": "{}\n",
  "tests/a.test.mjs": "export {};\n",
};
// A file nothing imports and no test reaches: editing it changes its own key alone.
const LEAF = { "src/core/readings/half.ts": "export const half = (n: number): number => n * 0.5;\n" };

type Ran = { readonly status: number | null; readonly stdout: string; readonly stderr: string };
type Receipt = { readonly files: { readonly reused: number; readonly computed: number }; readonly proofs: { readonly reused: number; readonly computed: number } };
type Report = { readonly findings: unknown; readonly receipt: Receipt };
type Lane = {
  readonly root: string;
  write(files: Readonly<Record<string, string>>): void;
  check(...flags: string[]): Ran;
  report(...flags: string[]): Report;
  verify(...flags: string[]): Ran;
};

function git(cwd: string, ...args: string[]): string {
  const result = processes.run("git", args, cwd);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

// A bare repository as `origin` and lanes beside it, each its own Git directory and so its own store.
function remote(): { origin: string; lane: (name: string, linked?: boolean) => Lane } {
  const project = temporaryProjects.open("kit-share-facts-");
  projects.push(project);
  const origin = join(project.root, "origin.git");
  git(project.root, "init", "--quiet", "--bare", origin);
  return {
    origin,
    lane(name, linked = true) {
      const write = (files: Readonly<Record<string, string>>) =>
        project.write(Object.fromEntries(Object.entries(files).map(([path, text]) => [`${name}/${path}`, text])));
      write(APP);
      const root = join(project.root, name);
      git(root, "init", "--quiet");
      if (linked) git(root, "remote", "add", "origin", origin);
      const launch = (script: string, flags: readonly string[]): Ran =>
        processes.run("node", [join(ENGINE, "scripts", script), "--root", root, "--config", join(root, "kit/config.md"), ...flags], root);
      const check = (...flags: string[]) => launch("kit-check.mjs", ["--baseline", join(root, "kit/legacy.json"), ...flags]);
      return {
        root,
        write,
        check,
        report: (...flags) => reportOf(check("--report", ...flags)),
        verify: (...flags) => launch("kit-verify.mjs", flags),
      };
    },
  };
}

function reportOf(ran: Ran): Report {
  const start = ran.stdout.search(/^\{$/m);
  const end = ran.stdout.search(/^\}$/m);
  if (start < 0 || end < 0) throw new Error(`no report: ${ran.stdout}${ran.stderr}`);
  return JSON.parse(ran.stdout.slice(start, end + 1));
}

// The receipt `kit check` prints on its summary line.
function receiptOf(ran: Ran): Receipt {
  const line = ran.stdout.split("\n").find((each) => each.startsWith("Kit check "));
  if (line === undefined) throw new Error(`no summary: ${ran.stdout}${ran.stderr}`);
  return JSON.parse(line.slice("Kit check ".length)).receipt;
}

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const today = (root: string): string => sharedRefs(PREFIX, toolchain.runtime(root), calendar.now())[0];
const yesterday = (root: string): string => sharedRefs(PREFIX, toolchain.runtime(root), calendar.now())[1];
const earlier = (root: string): string => sharedRefs(PREFIX, toolchain.runtime(root), calendar.now() - DAY)[1];
const refsOn = (origin: string): string[] => git(origin, "for-each-ref", "--format=%(refname)", PREFIX).split("\n").filter(Boolean);
const tipOf = (origin: string, ref: string): string => git(origin, "for-each-ref", "--format=%(objectname)", ref);
const blobAt = (origin: string, ref: string, path: string): string => git(origin, "cat-file", "blob", `${ref}:${path}`);
// The facts a ref holds: every path of its tree but the passes.
const factsOn = (origin: string, ref: string): string[] =>
  git(origin, "ls-tree", "-r", "--name-only", ref).split("\n").filter((path) => path !== "" && !path.startsWith("verdicts/")).sort();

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

// A commit on the ref, on origin itself, that puts and removes files, as another clone's publish or a torn one would.
function rewrite(origin: string, ref: string, put: Readonly<Record<string, string>>, drop: readonly string[] = []): void {
  const data = (text: string): string => `data <<KIT_END\n${text}\nKIT_END\n`;
  const stream =
    `commit ${ref}\ncommitter Other <other@example.com> 0 +0000\n${data("other clone")}from ${tipOf(origin, ref)}\n` +
    Object.entries(put).map(([path, text]) => `M 100644 inline ${path}\n${data(text)}`).join("") +
    drop.map((path) => `D ${path}\n`).join("") +
    "done\n";
  const result = processes.run("git", ["fast-import", "--quiet", "--done"], origin, stream);
  if (result.status !== 0) throw new Error(`git fast-import: ${result.stderr}`);
}

function move(origin: string, from: string, to: string): void {
  git(origin, "update-ref", to, tipOf(origin, from));
  git(origin, "update-ref", "-d", from);
}

test("kit check adds the facts it computed to today's ref, each once by key", () => {
  const { origin, lane } = remote();
  const one = lane("one");
  const first = one.report();
  expect(first.receipt.files.computed).toBeGreaterThan(0);
  expect(refsOn(origin)).toEqual([today(one.root)]);
  const shared = factsOn(origin, today(one.root));
  expect(shared).toEqual(factsIn(one.root));
  expect(shared.filter((path) => /^facts\/[0-9a-f]{64}\.json$/.test(path))).toHaveLength(first.receipt.files.computed);
  expect(shared.filter((path) => /^project\/[0-9a-f]{64}\.json$/.test(path))).toHaveLength(1);
  expect(shared.filter((path) => /^reaches\/[0-9a-f]{64}\/[0-9a-f]{64}\.json$/.test(path))).toHaveLength(first.receipt.proofs.computed);
  expect(shared.every((path) => /^(facts|project|reaches\/[0-9a-f]{64})\/[0-9a-f]{64}\.json$/.test(path))).toBe(true);
  const tip = tipOf(origin, today(one.root));
  // A run that computed nothing adds nothing.
  expect(one.report().receipt.files.computed).toBe(0);
  expect(tipOf(origin, today(one.root))).toBe(tip);
}, 120_000);

test("another clone reads the shared facts, computes only the file whose key differs, and finds what a read without them finds", () => {
  const { origin, lane } = remote();
  const one = lane("one");
  one.report();
  const ref = today(one.root);
  const before = factsOn(origin, ref);

  const unchanged = lane("unchanged");
  const read = unchanged.report();
  expect(read.receipt.files.computed).toBe(0);
  expect(read.receipt.proofs.computed).toBe(0);
  expect(read.findings).toEqual(unchanged.report("--fresh").findings);
  expect(factsOn(origin, ref)).toEqual(before);

  const edited = lane("edited");
  edited.write(LEAF);
  const third = edited.report();
  expect(third.receipt.files).toMatchObject({ computed: 1 });
  expect(third.receipt.proofs).toMatchObject({ computed: 0 });
  expect(third.findings).toEqual(edited.report("--fresh").findings);
  const added = factsOn(origin, ref).filter((path) => !before.includes(path));
  expect(added).toHaveLength(1);
  expect(added[0]).toMatch(/^facts\/[0-9a-f]{64}\.json$/);
  expect(factsIn(edited.root)).toContain(added[0]);
  expect(factsIn(one.root)).not.toContain(added[0]);

  // A clone with the same edit finds that fact too, and the ref keeps it once.
  const tip = tipOf(origin, ref);
  const same = lane("same");
  same.write(LEAF);
  expect(same.report().receipt.files.computed).toBe(0);
  expect(tipOf(origin, ref)).toBe(tip);
}, 180_000);

test("a shared fact under a key this clone would not compute is never used, and a key the ref holds is not added again", () => {
  const { origin, lane } = remote();
  const one = lane("one");
  one.report();
  const ref = today(one.root);
  const shared = factsOn(origin, ref);
  const [torn, other] = shared.filter((path) => path.startsWith("facts/"));
  const reach = shared.find((path) => path.startsWith("reaches/"));
  if (torn === undefined || other === undefined || reach === undefined) throw new Error(`too few facts: ${shared.join(", ")}`);
  // A reach whose states still hold here but whose proof is another's, under a key its states don't give, beside a
  // file's facts torn under their own key and another file's facts under a key no file here has.
  const kept: { proof: Record<string, unknown>; states: unknown } = JSON.parse(blobAt(origin, ref, reach));
  const foreignReach = `${reach.slice(0, reach.lastIndexOf("/"))}/${sha("foreign reach")}.json`;
  rewrite(
    origin,
    ref,
    {
      [torn]: "{",
      [`facts/${sha("foreign facts")}.json`]: blobAt(origin, ref, other),
      [foreignReach]: JSON.stringify({ ...kept, proof: { ...kept.proof, reached: [], whole: [], declarations: [], uses: [] } }),
    },
    [reach],
  );
  const tampered = factsOn(origin, ref);

  const two = lane("two");
  const read = two.report();
  expect(read.receipt.files.computed).toBe(1);
  expect(read.receipt.proofs.computed).toBe(1);
  expect(read.findings).toEqual(two.report("--fresh").findings);
  // The reach it computed is the one the ref lacked; the torn file's key is already there and stays as it is.
  expect(factsOn(origin, ref)).toEqual([...tampered, reach].sort());
  expect(blobAt(origin, ref, torn)).toBe("{");
}, 120_000);

test("only today's and yesterday's refs are read", () => {
  const { origin, lane } = remote();
  const one = lane("one");
  const computed = one.report().receipt.files.computed;
  const published = factsOn(origin, today(one.root));
  move(origin, today(one.root), yesterday(one.root));

  const two = lane("two");
  const read = two.report();
  expect(read.receipt.files.computed).toBe(0);
  expect(read.receipt.proofs.computed).toBe(0);
  expect(read.findings).toEqual(two.report("--fresh").findings);
  // It computed nothing, so it adds nothing.
  expect(refsOn(origin)).toEqual([yesterday(one.root)]);

  move(origin, yesterday(one.root), earlier(one.root));
  const three = lane("three");
  expect(three.report().receipt.files.computed).toBe(computed);
  expect(factsOn(origin, today(one.root))).toEqual(published);
}, 120_000);

test("no origin, a refused push or a moved ref is said, and the run goes on with its own store and its own status", () => {
  const alone = remote().lane("alone", false);
  const isolated = alone.check();
  expect(isolated.stdout).toMatch(/^Shared no facts: .+$/m);
  expect(receiptOf(isolated).files.computed).toBeGreaterThan(0);
  expect(alone.check("--no-share").status).toBe(isolated.status);
  expect(receiptOf(alone.check()).files.computed).toBe(0);

  const closed = remote();
  const hook = join(closed.origin, "hooks/pre-receive");
  processes.run("sh", ["-c", `printf '#!/bin/sh\\necho closed >&2\\nexit 1\\n' > '${hook}' && chmod +x '${hook}'`]);
  const refused = closed.lane("refused");
  const declined = refused.check();
  expect(declined.stdout).toMatch(/^Published no facts: .+$/m);
  expect(refused.check("--no-share").status).toBe(declined.status);
  expect(receiptOf(refused.check()).files.computed).toBe(0);
  expect(refsOn(closed.origin)).toEqual([]);

  // Each push finds the ref moved by another clone just before it lands.
  const busy = remote();
  const one = busy.lane("one");
  one.report();
  const ref = today(one.root);
  const before = factsOn(busy.origin, ref);
  const update = join(busy.origin, "hooks/update");
  processes.run("sh", [
    "-c",
    `printf '#!/bin/sh\\nmoved=$(GIT_AUTHOR_NAME=o GIT_AUTHOR_EMAIL=o@example.com GIT_COMMITTER_NAME=o GIT_COMMITTER_EMAIL=o@example.com git commit-tree "$2^{tree}" -p "$2" -m moved) && git update-ref "$1" "$moved" "$2"\\nexit 0\\n' > '${update}' && chmod +x '${update}'`,
  ]);
  const late = busy.lane("late");
  late.write(LEAF);
  const lost = late.check();
  expect(lost.stdout).toMatch(/^Published no facts: .+$/m);
  expect(receiptOf(lost).files.computed).toBe(1);
  expect(late.check("--no-share").status).toBe(lost.status);
  expect(factsOn(busy.origin, ref)).toEqual(before);
}, 180_000);

test("--fresh and --no-share neither read nor publish", () => {
  const { origin, lane } = remote();
  const one = lane("one");
  one.report("--fresh");
  one.report("--no-share");
  expect(refsOn(origin)).toEqual([]);
  const two = lane("two");
  two.report();
  const ref = today(two.root);
  expect(refsOn(origin)).toEqual([ref]);
  const tip = tipOf(origin, ref);

  const three = lane("three");
  three.write(LEAF);
  three.report("--fresh");
  expect(factsIn(three.root)).toEqual([]);
  const alone = three.report("--no-share");
  expect(alone.receipt.files.computed).toBe(two.report("--fresh").receipt.files.computed);
  expect(alone.receipt.proofs.computed).toBeGreaterThan(0);
  expect(tipOf(origin, ref)).toBe(tip);
}, 120_000);

test("kit verify reads the facts on the ref the store lacks and adds those it computed", () => {
  const { origin, lane } = remote();
  const zero = lane("zero");
  zero.verify("--no-share");
  zero.verify("--fresh");
  expect(refsOn(origin)).toEqual([]);

  const one = lane("one");
  one.verify();
  const ref = today(one.root);
  const shared = factsOn(origin, ref);
  expect(shared.some((path) => path.startsWith("facts/"))).toBe(true);
  expect(shared).toEqual(factsIn(one.root));
  const tip = tipOf(origin, ref);

  const two = lane("two");
  two.verify();
  expect(tipOf(origin, ref)).toBe(tip);
  // What the verify read is in the store, so a check that shares nothing computes nothing.
  const after = two.report("--no-share");
  expect(after.receipt.files.computed).toBe(0);
  expect(after.receipt.proofs.computed).toBe(0);
}, 180_000);
