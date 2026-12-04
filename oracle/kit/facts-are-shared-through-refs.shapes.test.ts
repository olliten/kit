import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { CommandResponse } from "../../src/core/primitives/command.js";
import { withRoot } from "../../src/core/readings/root-token.js";
import { sharedRefs } from "../../src/core/readings/shared-passes.js";
import { storedFact } from "../../src/core/readings/verdict-reuse.js";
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
type Lane = { readonly root: string; run(...flags: string[]): Promise<CommandResponse>; report(...flags: string[]): Promise<Report> };

function git(cwd: string, ...args: string[]): string {
  const result = processes.run("git", args, cwd);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function remote(app: Readonly<Record<string, string>> = APP): { origin: string; lane: (name: string) => Lane } {
  const project = temporaryProjects.open("kit-share-shapes-");
  projects.push(project);
  const origin = join(project.root, "origin.git");
  git(project.root, "init", "--quiet", "--bare", origin);
  return {
    origin,
    lane(name) {
      project.write(Object.fromEntries(Object.entries(app).map(([path, text]) => [`${name}/${path}`, text])));
      const root = join(project.root, name);
      git(root, "init", "--quiet");
      git(root, "remote", "add", "origin", origin);
      const args = ["--root", root, "--config", join(root, "kit/config.md"), "--baseline", join(root, "kit/legacy.json")];
      const run = (...flags: string[]) => runCheck({ engineRoot: ENGINE, args: [...args, ...flags], cwd: root });
      return { root, run, report: async (...flags) => reportOf(await run("--report", ...flags)) };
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

// Every wrong body at once, each on a file's facts of its own and one on the project's, read by a clone with an
// empty store: each is counted as rejected, and the read still finds what a read without sharing finds.
test("facts shared in a shape no read writes are counted as rejected, and the read finds what a read without them finds", async () => {
  const { origin, lane } = remote();
  const one = lane("one");
  await one.report();
  const ref = today(one.root);
  const body = (path: string): Body => JSON.parse(blobAt(origin, ref, path));
  const shared = factsOn(origin, ref);
  const element = fileFacts(shared, body);
  const others = shared.filter((path) => path.startsWith("facts/") && path !== element);
  const wrongs = Object.values(WRONG);
  const [inElement] = Object.values(WRONG_ELEMENT);
  const [notAnObject] = wrongs;
  if (inElement === undefined || notAnObject === undefined) throw new Error("no wrong bodies");
  if (others.length < wrongs.length) throw new Error(`too few files' facts: ${shared.join(", ")}`);
  const put: [string, unknown][] = [
    [element, inElement(body(element))],
    ...wrongs.map((wrong, index): [string, unknown] => [others[index] ?? "", wrong(body(others[index] ?? ""))]),
    [projectFacts(shared), notAnObject(body(projectFacts(shared)))],
  ];
  for (const [path, wrong] of put) replace(origin, ref, path, JSON.stringify(wrong));

  const two = lane("two");
  const said = await two.run("--report");
  expect.soft(said.stdout).toMatch(new RegExp(`^Shared ${shared.length - put.length} facts · rejected ${put.length}\\n`, "m"));
  expect.soft(reportOf(said).findings).toEqual((await two.report("--fresh")).findings);
}, 120_000);

// What a read computes and keeps is of the shape a read takes back: every entry a fresh read writes under each fact
// kind, read as the store's reader reads it, passes storedFact. A field Kit writes but storedFact rejects fails here.
// The app with a source holding what SMALL_APP has none of, an escape and a clock access, so every list a file's
// facts hold has an element in some file, and an element of the wrong shape in any of them would be seen.
const STAMP = "src/core/readings/stamp.ts";
const FILLED_APP: Readonly<Record<string, string>> = {
  ...APP,
  [STAMP]: "export const stamp = (): number => Date.now() as any;\n",
};

test("every fact a read keeps is of the shape storedFact takes for its kind", async () => {
  const { lane } = remote(FILLED_APP);
  const one = lane("one");
  await one.report("--no-share");
  const store = evidenceStore.directory(one.root);
  const reaches = readdirSync(join(store, "reaches"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => `reaches/${entry.name}`);
  const kinds = ["facts", "project", ...reaches];
  const read = new Map(kinds.map((kind) => [kind, evidenceStore.entries(store, kind).map((text): unknown => JSON.parse(withRoot(text, one.root)))]));
  expect(read.get("facts")?.length).toBeGreaterThan(0);
  expect(read.get("project")?.length).toBeGreaterThan(0);
  expect(reaches.flatMap((kind) => read.get(kind) ?? []).length).toBeGreaterThan(0);
  for (const [kind, values] of read)
    values.forEach((value, index) => expect.soft(storedFact(kind, value), `${kind} entry ${index}: ${JSON.stringify(value)}`).toBe(true));
  // Each list a file's facts hold has an element in at least one file's facts, so storedFact's check of its elements
  // is exercised: a list empty in every file would pass whatever shape its elements took.
  const isBody = (value: unknown): value is Body => typeof value === "object" && value !== null && !Array.isArray(value);
  const elements = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const files = (read.get("facts") ?? []).filter(isBody);
  const lists = [...new Set(files.flatMap(arrays))].sort();
  expect(lists).toEqual(expect.arrayContaining(["escapes", "accesses"]));
  for (const list of lists)
    expect.soft(files.some((value) => elements(value[list]).length > 0), `${list} is empty in every file's facts`).toBe(true);
  const entries = (list: string): Body[] => files.flatMap((value) => elements(value[list]).filter(isBody));
  expect.soft(entries("escapes").filter((escape) => String(escape.file).endsWith(STAMP)).length).toBeGreaterThan(0);
  expect.soft(entries("accesses").some((access) => String(access.file).endsWith(STAMP) && access.kind === "clock")).toBe(true);
}, 120_000);
