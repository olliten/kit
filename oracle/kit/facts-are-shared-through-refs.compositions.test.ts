import { createHash } from "node:crypto";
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

// The same sharing as the launchers show, run here in this test's own process through the check and verify
// compositions, so what they run is what this test ran.
const ENGINE = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

const PREFIX = "refs/kit-facts";
const APP: Readonly<Record<string, string>> = {
  ...SMALL_APP,
  "kit/config.md":
    "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nterms: spec/terms.md\nignore: [evidence/]\nverify:\n" +
    `  share: ${PREFIX}/\n  checks: []\n  tests:\n    - command: node {test}\n      under: tests/\n      reaching: [src/core/readings/double.ts]\n` +
    "```\n",
  "kit/legacy.json": "{}\n",
  "tests/a.test.mjs": "export {};\n",
};
const LEAF = { "src/core/readings/half.ts": "export const half = (n: number): number => n * 0.5;\n" };

type Receipt = { readonly files: { readonly reused: number; readonly computed: number }; readonly proofs: { readonly reused: number; readonly computed: number } };
type Report = { readonly findings: unknown; readonly receipt: Receipt };
type Lane = {
  readonly root: string;
  write(files: Readonly<Record<string, string>>): void;
  check(...flags: string[]): Promise<CommandResponse>;
  report(...flags: string[]): Promise<Report>;
  verify(...flags: string[]): Promise<CommandResponse>;
};

function git(cwd: string, ...args: string[]): string {
  const result = processes.run("git", args, cwd);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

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
      const base = ["--root", root, "--config", join(root, "kit/config.md")];
      const check = (...flags: string[]) =>
        runCheck({ engineRoot: ENGINE, args: [...base, "--baseline", join(root, "kit/legacy.json"), ...flags], cwd: root });
      return {
        root,
        write,
        check,
        report: async (...flags) => reportOf(await check("--report", ...flags)),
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

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const today = (root: string): string => sharedRefs(PREFIX, toolchain.runtime(root), calendar.now())[0];
const refsOn = (origin: string): string[] => git(origin, "for-each-ref", "--format=%(refname)", PREFIX).split("\n").filter(Boolean);
const tipOf = (origin: string, ref: string): string => git(origin, "for-each-ref", "--format=%(objectname)", ref);
const factsOn = (origin: string, ref: string): string[] =>
  git(origin, "ls-tree", "-r", "--name-only", ref).split("\n").filter((path) => path !== "" && !path.startsWith("verdicts/")).sort();

// The facts a clone's store holds, at the paths their kind and key give in a shared tree.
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

test("check-run publishes the facts it computed, and another clone's check reads them and finds what a read without them finds", async () => {
  const { origin, lane } = remote();
  const one = lane("one");
  const first = await one.report();
  expect(first.receipt.files.computed).toBeGreaterThan(0);
  const ref = today(one.root);
  expect(refsOn(origin)).toEqual([ref]);
  const before = factsOn(origin, ref);
  expect(before).toEqual(factsIn(one.root));

  const two = lane("two");
  two.write(LEAF);
  const read = await two.report();
  expect(read.receipt.files.computed).toBe(1);
  expect(read.receipt.proofs.computed).toBe(0);
  expect(read.findings).toEqual((await two.report("--fresh")).findings);
  const added = factsOn(origin, ref).filter((path) => !before.includes(path));
  expect(added).toHaveLength(1);
  expect(added[0]).toMatch(/^facts\/[0-9a-f]{64}\.json$/);
}, 120_000);

test("a reach shared under a key its states don't give is never used", async () => {
  const { origin, lane } = remote();
  const one = lane("one");
  await one.report();
  const ref = today(one.root);
  const reach = factsOn(origin, ref).find((path) => path.startsWith("reaches/"));
  if (reach === undefined) throw new Error("no reach shared");
  const kept: { proof: Record<string, unknown>; states: unknown } = JSON.parse(git(origin, "cat-file", "blob", `${ref}:${reach}`));
  const foreign = `${reach.slice(0, reach.lastIndexOf("/"))}/${sha("foreign reach")}.json`;
  const text = JSON.stringify({ ...kept, proof: { ...kept.proof, reached: [], whole: [], declarations: [], uses: [] } });
  const data = (body: string): string => `data <<KIT_END\n${body}\nKIT_END\n`;
  const stream = `commit ${ref}\ncommitter Other <other@example.com> 0 +0000\n${data("other clone")}from ${tipOf(origin, ref)}\nM 100644 inline ${foreign}\n${data(text)}D ${reach}\ndone\n`;
  expect(processes.run("git", ["fast-import", "--quiet", "--done"], origin, stream).status).toBe(0);

  const two = lane("two");
  const read = await two.report();
  expect(read.receipt.files.computed).toBe(0);
  expect(read.receipt.proofs.computed).toBe(1);
  expect(read.findings).toEqual((await two.report("--fresh")).findings);
  expect(factsOn(origin, ref)).toContain(reach);
}, 120_000);

test("verify-run publishes the facts its read computed, and another clone's verify reads them", async () => {
  const { origin, lane } = remote();
  const one = lane("one");
  await one.verify();
  const ref = today(one.root);
  const shared = factsOn(origin, ref);
  expect(shared.some((path) => path.startsWith("facts/"))).toBe(true);
  expect(shared).toEqual(factsIn(one.root));
  const tip = tipOf(origin, ref);
  const two = lane("two");
  await two.verify();
  expect(tipOf(origin, ref)).toBe(tip);
  expect((await two.report("--no-share")).receipt.files.computed).toBe(0);
}, 120_000);

test("no origin is said, and --fresh and --no-share neither read nor publish", async () => {
  const alone = remote().lane("alone", false);
  const isolated = await alone.check();
  expect(isolated.stdout).toMatch(/^Shared no facts: .+$/m);
  expect((await alone.check("--no-share")).exitCode).toBe(isolated.exitCode);

  const { origin, lane } = remote();
  const one = lane("one");
  await one.report("--fresh");
  await one.report("--no-share");
  await one.verify("--fresh");
  await one.verify("--no-share");
  expect(refsOn(origin)).toEqual([]);
  const two = lane("two");
  await two.report();
  const ref = today(two.root);
  expect(refsOn(origin)).toEqual([ref]);
  const tip = tipOf(origin, ref);
  const three = lane("three");
  three.write(LEAF);
  await three.report("--fresh");
  expect(factsIn(three.root)).toEqual([]);
  expect((await three.report("--no-share")).receipt.proofs.computed).toBeGreaterThan(0);
  expect(tipOf(origin, ref)).toBe(tip);
}, 120_000);
