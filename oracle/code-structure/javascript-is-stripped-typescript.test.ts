import { afterEach, expect, test } from "vitest";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import { independentRuns } from "../../src/core/readings/independent-runs.js";
import { strippedCheck } from "../../src/core/readings/stripped-check.js";
import { testRuns } from "../../src/core/readings/test-runs.js";
import { textFiles } from "../../src/substrate/adapters/text-files.js";
import { runGenerate } from "../../src/substrate/compositions/generate-run.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const MODULE = "src/core/readings/total.mts";
const TWIN = "src/core/readings/total.mjs";
const TYPED = "export function total(values: readonly number[]): number {\n  return values.length;\n}\n";
const STRIPPED = "export function total(values                   )         {\n  return values.length;\n}\n";
const CONFIG: Partial<KitConfig> = { stripped: [MODULE] };

const keys = (files: Readonly<Record<string, string>>) =>
  strippedCheck(sourceFixture(files, CONFIG)).map((found) => found.debtKey);

test("a twin that is its module stripped as Node strips it is no finding, and no module", () => {
  const snapshot = sourceFixture({ [MODULE]: TYPED, [TWIN]: STRIPPED }, CONFIG);
  expect(strippedCheck(snapshot)).toEqual([]);
  expect(snapshot.files.find((file) => file.path === TWIN)?.type).toBe("other");
  expect(snapshot.files.find((file) => file.path === MODULE)?.type).toBe("source");
});

test("a twin edited by hand, left stale or missing is a finding whose fix runs kit generate", () => {
  expect(keys({ [MODULE]: TYPED, [TWIN]: STRIPPED.replace("length", "size") })).toEqual([`R3:stripped-module:${MODULE}`]);
  expect(keys({ [MODULE]: TYPED.replace("length", "size"), [TWIN]: STRIPPED })).toEqual([`R3:stripped-module:${MODULE}`]);
  const [missing] = strippedCheck(sourceFixture({ [MODULE]: TYPED }, CONFIG));
  expect(missing?.fix).toContain("kit generate");
});

const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

test("kit generate writes each twin from its module", async () => {
  const project = temporaryProjects.open("kit-stripped-");
  projects.push(project);
  project.write({
    "kit/config.md": "```yaml\nroots:\n  src: src/\n  spec: spec/\n  oracle: oracle/\nstripped: [src/core/readings/total.mts]\n```\n",
    [MODULE]: TYPED,
  });
  const answer = await runGenerate({ engineRoot: project.root, args: ["--root", ".", "--config", "kit/config.md"], cwd: project.root });
  expect(answer.stdout).toBe(`${TWIN}\n`);
  expect(textFiles.read(`${project.root}/${TWIN}`)).toBe(STRIPPED);
});

test("a run recorded in the twin is the module's", () => {
  const files = [{ path: MODULE, type: "source" as const }, { path: TWIN, type: "other" as const }];
  const lcov = `SF:/app/${TWIN}\nFN:1,total\nFNDA:1,total\nend_of_record\n`;
  const [ran] = testRuns([{ test: "oracle/t/t.test.ts", lcov: [lcov], v8: [] }], files, "/app", { srcRoot: "src", stripped: [MODULE] });
  expect(ran?.ran).toEqual({ [MODULE]: ["total@1"] });
});

test("a test that loaded the twin loaded the module, so it keeps its independent credit", () => {
  const snapshot = sourceFixture({ [MODULE]: TYPED, [TWIN]: STRIPPED, "oracle/t/t.test.ts": "export {};\n" }, CONFIG);
  const runs = (loaded: readonly string[]) =>
    Object.keys(independentRuns(snapshot, {
      tests: { "oracle/t/t.test.ts": { [MODULE]: ["total@1"] } },
      contexts: { "oracle/t/t.test.ts": { complete: true, runtime: "node", loaded: ["oracle/t/t.test.ts", ...loaded] } },
    }).tests);
  expect(runs([TWIN])).toEqual(["oracle/t/t.test.ts"]);
  expect(runs([MODULE])).toEqual(["oracle/t/t.test.ts"]);
  expect(runs([TWIN, "src/unknown.mjs"])).toEqual([]);
});

test("only relative .mts, .cts or .ts paths may be listed", () => {
  const declared = (yaml: string) =>
    configuredKit(DEFAULT_CONFIG, kitConfig(`\`\`\`yaml\nroots:\n  src: src/\n  spec: spec/\n  oracle: oracle/\n${yaml}\n\`\`\`\n`));
  expect(declared("stripped: [src/a.mts, scripts/b.ts]").stripped).toEqual(["src/a.mts", "scripts/b.ts"]);
  expect(() => declared("stripped: [src/a.mjs]")).toThrow(/stripped\[0\]/);
  expect(() => declared("stripped: [/abs/a.mts]")).toThrow(/stripped\[0\]/);
  expect(() => declared("stripped: src/a.mts")).toThrow(/stripped/);
});
