import { expect, test } from "vitest";
import { claimInventory } from "../../src/core/readings/claim-inventory.js";
import { claimProofBinder } from "../../src/core/readings/claim-proof-binder.js";
import { topicShape } from "../../src/core/readings/topic-shape.js";
import { snapshotOf } from "../core/readings/fixture-snapshot.js";

const topic = (rows: string, modules = "  - Implementation: {{command-keys}}\n") =>
  "# Commands\n\n## Keys\n\n- Each command has one key, as its row states. · {#command-keys}\n\n" +
  rows +
  "\n" +
  modules;

const rows = "  | Command | Key | Draws |\n  | --- | --- | --- |\n  | Open {{open}} | `o` | a door |\n  | Close | c | a **cross** |\n";

test("a list claim holds its rows as data: one declaration, its cells read as text", () => {
  const prose = topic(rows);
  expect(topicShape(snapshotOf({ prose: [prose] }))).toEqual([]);
  const [claim, ...others] = claimInventory(prose).declarations;
  expect(others).toEqual([]);
  expect(claim).toMatchObject({
    anchor: "command-keys",
    line: 5,
    implementation: ["command-keys"],
    rows: {
      fields: ["Command", "Key", "Draws"],
      cells: [
        ["Open {{open}}", "o", "a door"],
        ["Close", "c", "a cross"],
      ],
    },
  });
  expect(claim?.terms).toEqual(expect.arrayContaining(["open", "command-keys"]));
  expect(claim?.terms).toHaveLength(2);
});

test("rows hold without module rows, and a claim without a table holds none", () => {
  const prose = topic(rows, "");
  expect(topicShape(snapshotOf({ prose: [prose] }))).toEqual([]);
  expect(claimInventory(prose).declarations.map((claim) => [claim.anchor, claim.rows?.cells.length])).toEqual([
    ["command-keys", 2],
  ]);
  expect(claimInventory("# Commands\n\n- Plain. · {#plain}\n").declarations[0]?.rows).toBeUndefined();
});

test("the one claim is proved at its anchor's paths, and a test named after a row names no claim", () => {
  const claims = claimInventory(topic(rows)).declarations.map((claim) => ({ ...claim, file: "spec/commands.md" }));
  const findings = (files: string[]) =>
    claimProofBinder({ ...snapshotOf({ files }), claims }).map((item) => item.debtKey);
  expect(findings(["oracle/commands/command-keys.test.ts"])).toEqual([]);
  expect(findings(["oracle/commands/command-keys.every-row.test.ts"])).toEqual([]);
  expect(findings(["oracle/commands/command-keys.test.ts", "oracle/commands/open.test.ts"])).toEqual([
    "R3:unknown-claim:oracle/commands/open.test.ts",
  ]);
  expect(findings([])).toEqual(["R3:missing-proof:spec/commands.md:command-keys"]);
});

test.each([
  ["an anchor in a row", "  | Command | Key |\n  | --- | --- |\n  | Open | o · {#open} |\n"],
  ["an anchor in the header", "  | Command {#command} | Key |\n  | --- | --- |\n  | Open | o |\n"],
  ["an unnamed field", "  | Command |  |\n  | --- | --- |\n  | Open | o |\n"],
  ["a row with a hidden extra cell", "  | Command | Key |\n  | --- | --- |\n  | Open | o | extra |\n"],
  ["a State column", "  | Command | State |\n  | --- | --- |\n  | Open | target |\n"],
  ["an Implementation column", "  | Command | Implementation |\n  | --- | --- |\n  | Open | {{open}} |\n"],
  ["a Proof column", "  | Command | Proof |\n  | --- | --- |\n  | Open | {{open}} |\n"],
])("rows with %s are a shape finding", (_, malformed) => {
  expect(topicShape(snapshotOf({ prose: [topic(malformed)] })).map((item) => item.debtKey)).toEqual([
    "R4:topic-shape:spec/topic.md:7",
  ]);
});

test("rows come only between the promise and the state or module rows", () => {
  const after = "# Commands\n\n- Each command has one key. · {#command-keys}\n  - Implementation: {{command-keys}}\n\n" +
    "  | Command | Key |\n  | --- | --- |\n  | Open | o |\n";
  expect(topicShape(snapshotOf({ prose: [after] })).map((item) => item.debtKey)).toEqual(["R4:topic-shape:spec/topic.md:3"]);
  const afterState = "# Commands\n\n- Each command has one key. · {#command-keys}\n  - State: target\n\n" +
    "  | Command | Key |\n  | --- | --- |\n  | Open | o |\n";
  expect(topicShape(snapshotOf({ prose: [afterState] })).map((item) => item.debtKey)).toEqual(["R4:topic-shape:spec/topic.md:3"]);
  const withState = topic(rows, "  - State: retiring — Replaced.\n  - Implementation: {{command-keys}}\n");
  expect(topicShape(snapshotOf({ prose: [withState] }))).toEqual([]);
});
