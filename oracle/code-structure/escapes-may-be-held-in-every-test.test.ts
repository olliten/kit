import { expect, test } from "vitest";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import type { Snapshot } from "../../src/core/primitives/snapshot.js";
import { capabilityContext } from "../../src/core/readings/capability-context.js";
import { compilerCheck } from "../../src/core/readings/compiler-check.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const TEST = "src/total.test.ts";
const PROOF = "oracle/sums/total-sums.test.ts";
const FILES = {
  "src/core/readings/total.ts": "export const total = (values: readonly number[]): number => values.length;\n",
  [TEST]:
    'import { total } from "./core/readings/total.js";\n' +
    "const values = [1] as number[];\n" +
    "const first: number | undefined = values[0];\n" +
    "export const checked: number = total(values) + first!;\n" +
    "export const host: string = String(globalThis.location);\n" +
    'export const wrong: number = "text";\n',
  [PROOF]: "export const read: number = (1 as unknown) as number;\n",
};

const check = (snapshot: Snapshot) => compilerCheck(snapshot, capabilityContext(snapshot, []));
const escapes = (config: Partial<KitConfig>) =>
  check(sourceFixture(FILES, config))
    .filter((finding) => finding.path === TEST || finding.path === PROOF)
    .map((finding) => [finding.debtKey.split(":").slice(0, 3).join(":"), finding.category]);

test("without the declaration a test that is no entrypoint holds no escape", () => {
  expect(escapes({}).filter(([key]) => key?.endsWith(TEST))).toEqual([]);
  const read = sourceFixture(FILES, { escapes: { scope: "all" } });
  const { escapes: _, ...undeclared } = read.config;
  expect(check({ ...read, config: undeclared }).filter((finding) => finding.path === TEST)).toEqual([]);
});

test("with escapes scope all, every test's escapes are debt keyed by the file, a proof's as proof debt", () => {
  const found = escapes({ escapes: { scope: "all" }, srcRoot: ["oracle", "src"] });
  expect(found.filter(([key]) => key === `R1:type-escape:${TEST}`)).toEqual([
    [`R1:type-escape:${TEST}`, "legacy-debt"],
    [`R1:type-escape:${TEST}`, "legacy-debt"],
  ]);
  expect(found.filter(([key]) => key === `R1:type-escape:${PROOF}`).map(([, category]) => category)).toEqual([
    "proof-debt",
    "proof-debt",
  ]);
});

test("only the type escape widens: the test's other findings stay out of scope", () => {
  expect(escapes({ escapes: { scope: "all" } }).filter(([key]) => key?.endsWith(TEST) && !key.startsWith("R1:type-escape:"))).toEqual([]);
});

test("the scope is declared as all, and nothing else", () => {
  const declared = (yaml: string) =>
    configuredKit(DEFAULT_CONFIG, kitConfig(`\`\`\`yaml\nroots:\n  src: src/\n  spec: spec/\n  oracle: oracle/\n${yaml}\n\`\`\`\n`));
  expect(declared("escapes: {scope: all}").escapes).toEqual({ scope: "all" });
  expect(() => declared("escapes: {scope: some}")).toThrow(/escapes\.scope/);
  expect(() => declared("escapes: {scopes: all}")).toThrow(/escapes\.scopes/);
});
