import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { CommandResponse } from "../../src/core/primitives/command.js";
import { sharedRefs } from "../../src/core/readings/shared-passes.js";
import { calendar } from "../../src/substrate/adapters/calendar.js";
import { evidenceStore } from "../../src/substrate/adapters/evidence-store.js";
import { processes } from "../../src/substrate/adapters/processes.js";
import { toolchain } from "../../src/substrate/adapters/toolchain.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { SMALL_APP } from "../core/primitives/small-app.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

// A shared fact is used only when it is what a fact computed here would be. A body under the right key that parses
// but is not a fact of the shape Kit computes (another version's, a torn writer's, a hand edit) is computed again,
// so a read with shared facts still equals a read without them. Run in this test's own process through the check
// composition.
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

type Receipt = { readonly files: { readonly reused: number; readonly computed: number }; readonly proofs: { readonly reused: number; readonly computed: number } };
type Report = { readonly findings: unknown; readonly receipt: Receipt };
type Lane = { readonly root: string; report(...flags: string[]): Promise<Report> };

function git(cwd: string, ...args: string[]): string {
  const result = processes.run("git", args, cwd);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function remote(): { origin: string; lane: (name: string) => Lane } {
  const project = temporaryProjects.open("kit-share-shapes-");
  projects.push(project);
  const origin = join(project.root, "origin.git");
  git(project.root, "init", "--quiet", "--bare", origin);
  return {
    origin,
    lane(name) {
      project.write(Object.fromEntries(Object.entries(APP).map(([path, text]) => [`${name}/${path}`, text])));
      const root = join(project.root, name);
      git(root, "init", "--quiet");
      git(root, "remote", "add", "origin", origin);
      const args = ["--root", root, "--config", join(root, "kit/config.md"), "--baseline", join(root, "kit/legacy.json")];
      return {
        root,
        report: async (...flags) => reportOf(await runCheck({ engineRoot: ENGINE, args: [...args, "--report", ...flags], cwd: root })),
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

const today = (root: string): string => sharedRefs(PREFIX, toolchain.runtime(root), calendar.now())[0];
const tipOf = (origin: string, ref: string): string => git(origin, "for-each-ref", "--format=%(objectname)", ref);
const blobAt = (origin: string, ref: string, path: string): string => git(origin, "cat-file", "blob", `${ref}:${path}`);
const factsOn = (origin: string, ref: string): string[] =>
  git(origin, "ls-tree", "-r", "--name-only", ref).split("\n").filter((path) => path !== "" && !path.startsWith("verdicts/")).sort();

// The body a clone's store holds for a shared path (`<kind>/<key>.json`), found under the store's fan-out directory.
function storedAt(root: string, shared: string): unknown {
  const store = evidenceStore.directory(root);
  const walk = (directory: string): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(directory, entry.name)) : entry.isFile() ? [join(directory, entry.name)] : [],
    );
  const [kind, name] = shared.split("/");
  const found = walk(store).filter((path) => {
    const parts = relative(store, path).split("/");
    return parts[0] === kind && parts.at(-1) === name;
  });
  if (found.length !== 1) throw new Error(`${shared} is in the store ${found.length} times`);
  return JSON.parse(readFileSync(found[0] ?? "", "utf8"));
}

// A commit on the ref, on origin itself, that replaces one file, as another clone's publish would.
function replace(origin: string, ref: string, path: string, text: string): void {
  const data = (body: string): string => `data <<KIT_END\n${body}\nKIT_END\n`;
  const stream =
    `commit ${ref}\ncommitter Other <other@example.com> 0 +0000\n${data("other clone")}from ${tipOf(origin, ref)}\n` +
    `M 100644 inline ${path}\n${data(text)}done\n`;
  const result = processes.run("git", ["fast-import", "--quiet", "--done"], origin, stream);
  if (result.status !== 0) throw new Error(`git fast-import: ${result.stderr}`);
}

type Body = Record<string, unknown>;
const arrays = (real: Body): string[] => Object.keys(real).filter((field) => Array.isArray(real[field]));
// A field whose value is a non-empty list of objects.
const filled = (real: Body): string | undefined =>
  Object.keys(real).find((field) => {
    const value = real[field];
    return Array.isArray(value) && value.length > 0 && typeof value[0] === "object" && value[0] !== null;
  });
function field(real: Body, found: string | undefined): string {
  if (found === undefined) throw new Error(`no field to change: ${JSON.stringify(real)}`);
  return found;
}

// Bodies that parse but are not of the shape of `real`, a body Kit computed: not an object, an object of none of its
// fields, and `real` with a field missing, of the wrong type, or holding an element of the wrong type.
const WRONG: Readonly<Record<string, (real: Body) => unknown>> = {
  "an empty object": () => ({}),
  "an array": () => [],
  "a number": () => 1,
  "an object of none of its fields": () => ({ unexpected: 1 }),
  "the body without its first field": (real) => Object.fromEntries(Object.entries(real).slice(1)),
  "the body with a list field as a string": (real) => ({ ...real, [field(real, arrays(real)[0])]: "unexpected" }),
  "the body with a list field as an object": (real) => ({ ...real, [field(real, arrays(real)[0])]: {} }),
};
// Only a file's facts hold a list of objects in this app.
const WRONG_ELEMENT: Readonly<Record<string, (real: Body) => unknown>> = {
  "the body with a list of objects holding a number": (real) => ({ ...real, [field(real, filled(real))]: [1] }),
};

// Lane A publishes; the wrong body then replaces `path` on the ref, and lane B, with an empty store, reads it.
async function readWrongShape(pick: (shared: readonly string[], body: (path: string) => Body) => string, wrong: (real: Body) => unknown): Promise<Receipt> {
  const { origin, lane } = remote();
  const one = lane("one");
  await one.report();
  const ref = today(one.root);
  const body = (path: string): Body => JSON.parse(blobAt(origin, ref, path));
  const path = pick(factsOn(origin, ref), body);
  const real = body(path);
  const text = JSON.stringify(wrong(real));
  replace(origin, ref, path, text);
  const tip = tipOf(origin, ref);
  const before = factsOn(origin, ref);

  const two = lane("two");
  const read = await two.report();
  expect.soft(read.findings).toEqual((await two.report("--fresh")).findings);
  expect.soft(storedAt(two.root, path)).toEqual(real);
  // The key is on the ref already, so the fact computed again is not added again.
  expect.soft(tipOf(origin, ref)).toBe(tip);
  expect.soft(factsOn(origin, ref)).toEqual(before);
  expect.soft(blobAt(origin, ref, path)).toBe(text);
  return read.receipt;
}

// A file's facts with a list of objects in them, so a wrong body would change what rules see.
const fileFacts = (shared: readonly string[], body: (path: string) => Body): string => {
  const path = shared.find((each) => each.startsWith("facts/") && filled(body(each)) !== undefined);
  if (path === undefined) throw new Error(`no file's facts shared: ${shared.join(", ")}`);
  return path;
};
const projectFacts = (shared: readonly string[]): string => {
  const path = shared.find((each) => each.startsWith("project/"));
  if (path === undefined) throw new Error(`no project facts shared: ${shared.join(", ")}`);
  return path;
};

test.each(Object.entries({ ...WRONG, ...WRONG_ELEMENT }))("a file's facts shared as %s under their own key are computed again, not used", async (_, wrong) => {
  const receipt = await readWrongShape(fileFacts, wrong);
  expect.soft(receipt.files.computed).toBe(1);
  expect.soft(receipt.proofs.computed).toBe(0);
}, 120_000);

test.each(Object.entries(WRONG))("project facts shared as %s under their own key are computed again, not used", async (_, wrong) => {
  const receipt = await readWrongShape(projectFacts, wrong);
  // Every file's facts and every reach are on the ref as published, so only the project's facts are computed.
  expect.soft(receipt.files.computed).toBe(0);
  expect.soft(receipt.proofs.computed).toBe(0);
}, 120_000);
