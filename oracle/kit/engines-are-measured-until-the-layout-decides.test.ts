import { afterEach, expect, test } from "vitest";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import { engineLine, engineMap, enginePage } from "../../src/core/readings/engine-map.js";
import { textFiles } from "../../src/substrate/adapters/text-files.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { runGenerate } from "../../src/substrate/compositions/generate-run.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const ENGINES: NonNullable<KitConfig["engines"]> = { root: "src/core", map: "docs/engine-map.md", topics: { clock: "Time", lists: "List" } };
const claim = (file: string, anchor: string, implementation: readonly string[]) => ({ file, anchor, line: 1, implementation });
const FILES = {
  "src/core/readings/tick.ts": "export const tick = (at: number): number => at + 1;\n",
  "src/core/readings/order.ts": "export const order = (items: readonly number[]): number[] => [...items].sort();\n",
  "src/core/readings/day.ts": 'import { tick } from "./tick.js";\nimport { order } from "./order.js";\nexport const day = (at: number): number[] => order([tick(at)]);\n',
  "src/core/readings/helper.ts": 'import { tick } from "./tick.js";\nexport const helper = (at: number): number => tick(at) * 2;\n',
  "src/core/readings/alone.ts": "export const alone = 1;\n",
};

function measured() {
  const snapshot = sourceFixture(FILES, { engines: ENGINES });
  return engineMap({
    ...snapshot,
    claims: [
      claim("spec/clock.md", "ticks", ["tick"]),
      claim("spec/clock.md", "days-tick", ["day"]),
      claim("spec/lists.md", "orders", ["order"]),
      claim("spec/lists.md", "days-order", ["day"]),
      claim("spec/accounts.md", "anything", ["alone"]),
    ],
  });
}

test("a file named by claims takes their engines, an unnamed one its neighbours', and an unlisted topic is shared", () => {
  const files = Object.fromEntries((measured()?.files ?? []).map((each) => [each.file.split("/").pop(), each]));
  expect(files["tick.ts"]?.engines).toEqual(["Time"]);
  expect(files["order.ts"]?.engines).toEqual(["List"]);
  expect(files["day.ts"]?.engines).toEqual(["List", "Time"]);
  expect(files["day.ts"]?.dominant).toBeUndefined();
  expect(files["helper.ts"]?.engines).toEqual(["Time"]);
  expect(files["alone.ts"]?.engines).toEqual([]);
});

test("the numbers are the share in one engine, the share with a dominant one, and imports across leading engines", () => {
  const measure = measured();
  if (measure === undefined) throw new Error("The declared engines must be measured.");
  expect({ one: measure.one, dominant: measure.dominant, crossImports: measure.crossImports }).toEqual({ one: 60, dominant: 60, crossImports: 2 });
  expect(engineLine(measure)).toBe("Kit engines: 60% of 5 files in one engine, 60% with a dominant engine, 2 imports across engines.\n");
  const page = enginePage(measure);
  expect(page).toContain("## Time\n\n- `src/core/readings/helper.ts`\n- `src/core/readings/tick.ts`\n");
  expect(page).toContain("## Several engines\n\n- `src/core/readings/day.ts`: List, Time\n");
  expect(page).toContain("## Shared\n\n- `src/core/readings/alone.ts`\n");
});

test("without the declaration nothing is measured", () => {
  expect(engineMap(sourceFixture(FILES))).toBeUndefined();
});

const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

test("kit generate writes the page, and kit check prints the numbers and never fails on them", async () => {
  const project = temporaryProjects.open("kit-engines-");
  projects.push(project);
  project.write({
    ".git/HEAD": "ref: refs/heads/main\n",
    "package.json": JSON.stringify({ type: "module" }),
    "tsconfig.json": JSON.stringify({ compilerOptions: {
      target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, skipLibCheck: true, types: [],
    }, include: ["src/**/*.ts"] }),
    "kit/config.md": "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nterms: spec/terms.md\n" +
      "engines: {root: src/core, map: docs/engine-map.md, topics: {clock: Time}}\n```\n",
    "spec/terms.md": "# Terms\n",
    "src/legacy.ts": "export const legacy = 1;\n",
    "baseline.json": "{}",
  });
  const args = ["--root", project.root, "--config", `${project.root}/kit/config.md`];
  const generated = await runGenerate({ engineRoot: project.root, cwd: project.root, args });
  expect(generated.stdout).toBe("docs/engine-map.md\n");
  expect(textFiles.read(`${project.root}/docs/engine-map.md`)).toContain("# Engine map");
  const checked = await runCheck({ engineRoot: project.root, cwd: project.root, args: [...args, "--baseline", `${project.root}/baseline.json`] });
  expect(checked.stdout).toContain("Kit engines: 0% of 0 files in one engine");
});

test("the declaration names a root, a Markdown page and each topic's engine", () => {
  const declared = (yaml: string) =>
    configuredKit(DEFAULT_CONFIG, kitConfig(`\`\`\`yaml\nroots:\n  src: src/\n  spec: spec/\n  oracle: oracle/\n${yaml}\n\`\`\`\n`));
  expect(declared("engines: {root: src/core, map: docs/engine-map.md, topics: {log: Change}}").engines?.topics).toEqual({ log: "Change" });
  expect(() => declared("engines: {root: src/core, map: docs/engine-map.txt, topics: {}}")).toThrow(/engines\.map/);
  expect(() => declared("engines: {map: docs/engine-map.md, topics: {}}")).toThrow(/engines\.root/);
  expect(() => declared("engines: {root: src/core, map: docs/engine-map.md, topics: {log: ''}}")).toThrow(/engines\.topics/);
});
