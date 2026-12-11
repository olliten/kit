import { expect, test } from "vitest";
import { claimInventory } from "../../src/core/readings/claim-inventory.js";
import { bindingFindings } from "../core/readings/binding-findings.js";
import { snapshotOf } from "../core/readings/fixture-snapshot.js";

const inventoryOf = (text: string) => claimInventory(text, { separator: "·" });

const topic = "# Commands\n\n- Each command does what its row says. · {#commands}\n\n" +
  "  | Command | What it does |\n  | --- | --- |\n  | Skip | Skips the current item. |\n";

test("one test proves the whole table, and a repeated claim is still a finding", () => {
  const claims = (text: string) =>
    inventoryOf(text).declarations.map((claim) => ({ ...claim, file: "spec/commands.md" }));
  const proved = snapshotOf({ files: ["oracle/commands/commands.test.ts"] });
  expect(bindingFindings({ ...proved, claims: claims(topic) })).toEqual([]);
  expect(bindingFindings({ ...proved, claims: claims(topic + "- Again. · {#commands}\n") })
    .map((row) => row.debtKey)).toEqual(["R3:duplicate-claim:commands"]);
  const perRow = snapshotOf({ files: ["oracle/commands/commands.test.ts", "oracle/commands/skip.test.ts"] });
  expect(bindingFindings({ ...perRow, claims: claims(topic) }).map((row) => row.debtKey))
    .toEqual(["R3:unknown-claim:oracle/commands/skip.test.ts"]);
});

