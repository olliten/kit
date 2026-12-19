import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { exportNameCheck } from "../../src/core/readings/export-name-check.js";
import { scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const AT = "src/core/readings";
const keys = (files: Readonly<Record<string, string>>) => exportNameCheck(sourceFixture(files)).map((found) => found.debtKey);

test.each([
  ["a function holding the file's words", "place-picker", "export function createPlacePicker(): number { return 1; }\n"],
  ["a type holding them", "place-picker", "export interface PlacePickerOptions { readonly size: number }\n"],
  ["a name that is the words alone", "op-history", "export type OpHistory = readonly string[];\n"],
  ["a family's concept under the file's name", "due-codec", "export const dueCodec = { encode: (n: number): string => String(n), decode: (s: string): number => Number(s) };\n"],
  ["a constant in upper snake case", "row-limit", "export const ROW_LIMIT: number = 3;\n"],
  ["a declared plural of the file's name", "items", "export const itemCount: number = 1;\n"],
  ["a name declared, then exported", "op-history", "const opHistory: number = 1;\nexport { opHistory };\n"],
])("%s passes", (_, name, text) => {
  expect(keys({ [`${AT}/${name}.ts`]: text })).toEqual([]);
});

test.each([
  ["the words in another order", "check-run", "export const runCheck = (): number => 1;\n"],
  ["a word only as part of another", "op-history", "export const ophistoryOf = (): number => 1;\n"],
  ["only some of the words", "place-picker", "export const createPicker = (): number => 1;\n"],
])("%s is a miss", (_, name, text) => {
  expect(keys({ [`${AT}/${name}.ts`]: text })).toEqual([`R3:export-name:${AT}/${name}.ts`]);
});

test("a re-export never counts", () => {
  expect(keys({
    [`${AT}/place-picker.ts`]: 'export { createPlacePicker } from "./picker.js";\nexport const other = 1;\n',
    [`${AT}/picker.ts`]: "export const createPlacePicker = (): number => 1;\n",
  })).toContain(`R3:export-name:${AT}/place-picker.ts`);
});

test("a miss is debt keyed by its path, which a new or renamed module cannot add, and an adoptable scope", () => {
  const snapshot = sourceFixture({ [`${AT}/check-run.ts`]: "export const runCheck = (): number => 1;\n" });
  const [found] = gate(snapshot, snapshot.config).findings.filter((each) => each.debtKey.startsWith("R3:export-name:"));
  expect(found?.category).toBe("legacy-debt");
  expect(found?.fix).toContain("checkRun");
  expect(scopeOf(`R3:export-name:${AT}/check-run.ts`, DEFAULT_CONFIG)).toBe("export-name");
});

test("an unplaced module is not held", () => {
  expect(keys({ "src/legacy.ts": "export const other = 1;\n" })).toEqual([]);
});
