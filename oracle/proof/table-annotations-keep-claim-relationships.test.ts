import { expect, test } from "vitest";
import { claimInventory } from "../../src/core/readings/claim-inventory.js";
import { topicShape } from "../../src/core/readings/topic-shape.js";
import { bindingFindings } from "../core/readings/binding-findings.js";
import { snapshotOf } from "../core/readings/fixture-snapshot.js";

const inventoryOf = (...input: Parameters<typeof claimInventory>) => {
  const inventory = claimInventory(...input);
  return { ...inventory, declarations: inventory.declarations.map(({ text: _text, ...claim }) => claim) };
};

test.each([false, true])("annotations keep list relationships and proof binding, roles last=%s", (last) => {
  const text = "# Tally\n\n" + (last
    ? "| Promise | Implementation | Proof |\n| --- | --- | --- |\n" +
      "| A total is exact. | {{total}}, {{surface}} | {{cases}} · {#exact} |\n"
    : "| Proof | Implementation | Promise |\n| --- | --- | --- |\n" +
      "| {{cases}} | {{total}}, {{surface}} | A total is exact. · {#exact} |\n");
  const list = "- A total is exact. · {#exact}\n  - Implementation: {{total}}, {{surface}}\n  - Proof: {{cases}}\n";
  expect(topicShape(snapshotOf({ prose: [text] }))).toEqual([]);
  const row = inventoryOf(text).declarations[0];
  const old = inventoryOf(list).declarations[0];
  expect(row).toMatchObject({ anchor: "exact", implementation: ["total", "surface"], proof: ["cases"] });
  if (row === undefined) throw new Error("the table declares no claim");
  expect([...(row.terms ?? [])].sort()).toEqual([...(old?.terms ?? [])].sort());
  const snapshot = snapshotOf({ files: ["oracle/tally/exact.test.ts"] });
  expect(bindingFindings({ ...snapshot, claims: [{ ...row, file: "spec/tally.md" }] })).toEqual([]);
});

test("empty annotation cells omit relationships and state, including an anchor-only final cell", () => {
  const text = "# Tally\n\n| Promise | State | Implementation | Proof |\n| --- | --- | --- | --- |\n" +
    "| Exact. {{total}} | | | · {#exact} |\n";
  expect(topicShape(snapshotOf({ prose: [text] }))).toEqual([]);
  expect(inventoryOf(text).declarations).toEqual([
    { anchor: "exact", line: 5, terms: ["total"] },
  ]);
  const stateLast = "# Tally\n\n| Promise | State |\n| --- | --- |\n| Exact. {{total}} | · {#exact} |\n";
  expect(topicShape(snapshotOf({ prose: [stateLast] }))).toEqual([]);
  expect(inventoryOf(stateLast).declarations).toEqual([
    { anchor: "exact", line: 5, terms: ["total"] },
  ]);
});

test.each([
  { state: "target", last: false },
  { state: "target", last: true },
  { state: "retiring -> {#other}", last: false },
  { state: "retiring -> {#first}, {#second}", last: true },
  { state: "retiring — Replaced by another rule.", last: false },
  { state: "retiring — Replaced by another rule.", last: true },
])("a State column keeps the same claim state as a list State row: $state (last=$last)", ({ state, last }) => {
  const table = "# Tally\n\n" + (last
    ? `| Promise | State |\n| --- | --- |\n| A total is exact. | ${state} · {#exact} |\n`
    : `| State | Promise |\n| --- | --- |\n| ${state} | A total is exact. · {#exact} |\n`);
  const list = `# Tally\n\n- A total is exact. · {#exact}\n  - State: ${state}\n`;
  expect(topicShape(snapshotOf({ prose: [table] }))).toEqual([]);
  expect(topicShape(snapshotOf({ prose: [list] }))).toEqual([]);
  const row = inventoryOf(table).declarations[0];
  const fromList = inventoryOf(list).declarations[0];
  expect(row).toBeDefined();
  expect(fromList).toBeDefined();
  expect(row).toEqual({ ...fromList, line: row?.line });
  expect(row).not.toEqual({ anchor: "exact", line: row?.line });
});

test.each([
  "{{total}}, {{Total}}", "{{total}},", "{{ }}", "{{total}} and behavior",
  "`{{total}}`", "**{{total}}**", "\\{{total}}", "&#123;&#123;total&#125;&#125;",
])("malformed annotation is a finding: %s", (value) => {
  const text = "# Tally\n\n| Implementation | Promise |\n| --- | --- |\n" +
    `| ${value} | Exact. {#exact} |\n`;
  expect(topicShape(snapshotOf({ prose: [text] })).length).toBe(1);
});

test.each([
  "live", "draft", "retiring", "retiring ->", "retiring -> #other", "retiring — ", "`target`", "**target**",
])("malformed State cell is a finding: %s", (value) => {
  const text = "# Tally\n\n| State | Promise |\n| --- | --- |\n" +
    `| ${value} | Exact. {#exact} |\n`;
  expect(topicShape(snapshotOf({ prose: [text] })).length).toBe(1);
});

test.each(["State", "Implementation", "Proof"])("duplicate %s columns are a finding", (role) => {
  const text = `# Tally\n\n| ${role} | ${role} | Promise |\n| --- | --- | --- |\n` +
    "| | | Exact. {#exact} |\n";
  expect(topicShape(snapshotOf({ prose: [text] })).length).toBeGreaterThan(0);
});

test("a configured claim separator is not part of a final annotation value", () => {
  const text = "# Tally\n\n| Promise | Proof |\n| --- | --- |\n| Exact. | {{cases}} ~ {#exact} |\n";
  const snapshot = snapshotOf({ prose: [text] });
  expect(topicShape({ ...snapshot, config: { ...snapshot.config, claimSeparator: "~" } })).toEqual([]);
  expect(inventoryOf(text, { separator: "~" }).declarations).toEqual([
    { anchor: "exact", line: 5, terms: ["cases"], proof: ["cases"] },
  ]);
  const stateTable = "# Tally\n\n| Promise | State |\n| --- | --- |\n| Exact. | target ~ {#exact} |\n";
  const stateList = "# Tally\n\n- Exact. ~ {#exact}\n  - State: target\n";
  const stateSnapshot = snapshotOf({ prose: [stateTable] });
  expect(topicShape({ ...stateSnapshot, config: { ...stateSnapshot.config, claimSeparator: "~" } })).toEqual([]);
  const row = inventoryOf(stateTable, { separator: "~" }).declarations[0];
  const fromList = inventoryOf(stateList, { separator: "~" }).declarations[0];
  expect(row).toEqual({ ...fromList, line: row?.line });
  expect(row).not.toEqual({ anchor: "exact", line: row?.line });
});
