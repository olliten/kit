import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { configuredKit } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { claimInventory } from "../../src/core/readings/claim-inventory.js";
import { generatedCheck } from "../../src/core/readings/generated-check.js";
import { generatedModule } from "../../src/core/readings/generated-module.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { runGenerate } from "../../src/substrate/compositions/generate-run.js";
import { snapshotOf } from "../core/readings/fixture-snapshot.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const engine = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

const module = "src/core/primitives/command-keys.ts";
const claim = "spec/commands.md:command-keys";
const rows = "  | Command | Key | Shortcut label |\n  | --- | --- | --- |\n  | Open | `o` | Press \"o\" |\n  | Close all | c | C |\n";
const topic = (table = rows, names = "{{command-keys}}") =>
  `# Commands\n\nWhat the commands do.\n\n## Keys\n\n- Each command has one key. · {#command-keys}\n\n${table}\n  - Implementation: ${names}\n`;
const rendered =
  "export const COMMAND_KEYS = [\n" +
  '  { command: "Open", key: "o", shortcutLabel: "Press \\"o\\"" },\n' +
  '  { command: "Close all", key: "c", shortcutLabel: "C" },\n' +
  "] as const;\n";

const rowsOf = (table: string) => claimInventory(topic(table)).declarations[0]?.rows;

test("a claim's rows render as one constant named after the anchor, one object per row keyed by camel-case fields", () => {
  expect(generatedModule("command-keys", rowsOf(rows))).toEqual({ text: rendered });
  expect(generatedModule("command-keys", rowsOf("  | Command |\n  | --- |\n"))).toEqual({
    text: "export const COMMAND_KEYS = [\n] as const;\n",
  });
});

test.each([
  ["no rows", undefined, /holds no rows/],
  ["fields that collide", rowsOf("  | Key | key |\n  | --- | --- |\n  | o | o |\n"), /not distinct names/],
  ["a field that is no name", rowsOf("  | 2nd | Key |\n  | --- | --- |\n  | a | o |\n"), /not distinct names/],
  ["a field with no word", rowsOf("  | -- | Key |\n  | --- | --- |\n  | a | o |\n"), /not distinct names/],
])("a claim with %s renders nothing", (_, held, refusal) => {
  const result = generatedModule("command-keys", held);
  expect("refusal" in result && result.refusal).toMatch(refusal);
});

test("an anchor that names no constant renders nothing", () => {
  const result = generatedModule("2-keys", rowsOf(rows));
  expect("refusal" in result && result.refusal).toMatch(/does not name a constant/);
});

const digest = (text: string): string => createHash("sha256").update(text).digest("hex");

// One generated row checked against a snapshot whose module holds `text`, or is missing when `text` is undefined.
const checked = (prose: string, text: string | undefined, at = module) => {
  const base = snapshotOf({});
  return generatedCheck({
    ...base,
    config: { ...DEFAULT_CONFIG, generated: [{ module: at, claim }] },
    files: text === undefined ? [] : [{ path: at, type: "source", digest: digest(text) }],
    claims: claimInventory(prose).declarations.map((each) => ({ ...each, file: "spec/commands.md" })),
  }).map((item) => `${item.debtKey}: ${item.fix}`);
};

test("a module that matches its rows rendered again is no finding", () => {
  expect(checked(topic(), rendered)).toEqual([]);
});

test.each([
  ["edited by hand", topic(), rendered.replace('"o"', '"p"'), /^R3:generated-module:src\/core\/primitives\/command-keys\.ts: Edit the rows of spec\/commands\.md:command-keys, not the module, and run `kit generate`/],
  ["stale after its rows changed", topic(rows.replace("| c |", "| x |")), rendered, /run `kit generate`/],
  ["missing", topic(), undefined, /run `kit generate`/],
  ["from a missing claim", "# Commands\n\n- Other. · {#other}\n", rendered, /Name a claim declared in spec\/commands\.md/],
  ["from a claim holding no rows", "# Commands\n\n- Each command has one key. · {#command-keys}\n  - Implementation: {{command-keys}}\n", rendered, /holds no rows/],
  ["from fields that are not distinct names", topic("  | Key | key |\n  | --- | --- |\n  | o | o |\n"), rendered, /not distinct names/],
  ["from a claim that does not name it", topic(rows, "{{other}}"), rendered, /Name \{\{command-keys\}\} in spec\/commands\.md:command-keys/],
])("a module %s is one finding", (_, prose, text, fix) => {
  const findings = checked(prose, text);
  expect(findings).toHaveLength(1);
  expect(findings[0]).toMatch(fix);
});

test("an unplaced module is a finding", () => {
  expect(checked(topic(), rendered, "tools/command-keys.ts")).toEqual([
    "R3:generated-module:tools/command-keys.ts: Place tools/command-keys.ts under a code root, as placed code.",
  ]);
});

test("a malformed generated row is a configuration error naming its key", () => {
  const roots = { src: "src/", spec: "spec/", oracle: "oracle/" };
  const read = (generated: unknown) => () => configuredKit(DEFAULT_CONFIG, { roots, generated });
  expect(read([{ module, claim }])().generated).toEqual([{ module, claim }]);
  expect(read({ module, claim })).toThrow(/^generated: /);
  expect(read([module])).toThrow(/^generated\[0\]: /);
  expect(read([{ claim }])).toThrow(/^generated\[0\]\.module: /);
  expect(read([{ module: "src/core/primitives/command-keys.js", claim }])).toThrow(/^generated\[0\]\.module: /);
  expect(read([{ module: "/src/core/primitives/command-keys.ts", claim }])).toThrow(/^generated\[0\]\.module: /);
  expect(read([{ module }])).toThrow(/^generated\[0\]\.claim: /);
  expect(read([{ module, claim: "spec/commands.md" }])).toThrow(/^generated\[0\]\.claim: /);
  expect(read([{ module, claim }, { module, claim: "spec/other.md:keys" }])).toThrow(/^generated\[1\]: repeats generated\[0\]/);
  expect(read([{ module, claim, by: "hand" }])).toThrow(/^generated\[0\]\.by is not a key Kit reads\./);
});

function app(): TemporaryProject {
  const project = temporaryProjects.open("kit-generated-");
  projects.push(project);
  project.write({
    ".git/HEAD": "ref: refs/heads/main\n",
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", types: [], skipLibCheck: true, noEmit: true },
      include: ["src/**/*.ts"],
    }),
    "package.json": JSON.stringify({ type: "module" }),
    "kit/config.md":
      "```yaml\nroots:\n  src: src/\n  spec: spec/\n  oracle: oracle/\nterms: spec/terms.md\nlegacy-areas: []\nadapters: []\npackages: []\n" +
      `generated:\n  - {module: ${module}, claim: "${claim}"}\n` +
      "```\n",
    "kit/debt.json": "{}\n",
    "spec/terms.md": "# Terms\n\n- **command-keys** — each command's key.\n  - Role: primitive\n  - Zone: core\n",
    "spec/commands.md": topic(),
  });
  return project;
}

const request = (project: TemporaryProject, ...args: string[]) => ({
  engineRoot: engine,
  args: [...args, "--root", project.root, "--config", join(project.root, "kit/config.md")],
  cwd: project.root,
});
const read = (project: TemporaryProject, path: string): string => readFileSync(join(project.root, path), "utf8");
const generate = (project: TemporaryProject) => runGenerate(request(project));
// Only this claim's findings: the fixture proves nothing else, so its other findings are not this claim's.
const generatedFindings = async (project: TemporaryProject) =>
  (await runCheck(request(project, "--baseline", join(project.root, "kit/debt.json")))).stderr
    .split("\n")
    .filter((line) => line.startsWith("R3:generated-module:"));

test("kit generate writes each module from its rows, and kit check holds it to them", async () => {
  const project = app();
  expect(await generatedFindings(project)).toEqual([
    expect.stringMatching(/^R3:generated-module:src\/core\/primitives\/command-keys\.ts: Edit the rows/),
  ]);
  expect(await generate(project)).toEqual({ stdout: `${module}\n`, stderr: "", exitCode: 0 });
  expect(read(project, module)).toBe(rendered);
  expect(await generatedFindings(project)).toEqual([]);
  // A module already matching its rows is not written again.
  expect(await generate(project)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  project.write({ [module]: rendered.replace('"o"', '"p"') });
  expect(await generatedFindings(project)).toHaveLength(1);
  project.write({ "spec/commands.md": topic(rows.replace("| c |", "| x |")) });
  expect(await generate(project)).toEqual({ stdout: `${module}\n`, stderr: "", exitCode: 0 });
  expect(read(project, module)).toBe(rendered.replace('key: "c"', 'key: "x"'));
  expect(await generatedFindings(project)).toEqual([]);
}, 120_000);

test("kit generate names each module it cannot render, writes the rest, and fails", async () => {
  const project = app();
  project.write({
    "kit/config.md": read(project, "kit/config.md")
      .replace("generated:\n", `generated:\n  - {module: src/core/primitives/missing.ts, claim: "spec/commands.md:missing"}\n`),
  });
  expect(await generate(project)).toEqual({
    stdout: `${module}\n`,
    stderr: "Kit generate: src/core/primitives/missing.ts: No claim declares spec/commands.md:missing.\n",
    exitCode: 1,
  });
  expect(await runGenerate(request(project, "extra"))).toMatchObject({ exitCode: 1, stderr: expect.stringMatching(/^Kit generate: Usage/) });
}, 120_000);
