import { expect, test } from "vitest";
import { claimInventory } from "../../src/core/readings/claim-inventory.js";
import { topicShape } from "../../src/core/readings/topic-shape.js";
import { snapshotOf } from "../core/readings/fixture-snapshot.js";

// A declaration's text is proved by a-claim-has-its-text; this proof compares every other field exactly.
const inventoryOf = (text: string) => {
  const inventory = claimInventory(text, { separator: "·" });
  return { ...inventory, declarations: inventory.declarations.map(({ text: _text, ...claim }) => claim) };
};

const topic = "# Commands\n\n## Available commands\n\n- Each command does what its row says. · {#commands}\n\n" +
  "  | Command | What it does | Available when |\n  | --- | --- | --- |\n" +
  "  | Complete {{complete}} | Saves the result; see [[outcomes]]. | In Focus. |\n" +
  "  | `Skip` | Skips the current item. | In Focus. |\n" +
  "  - Implementation: {{commands}}\n";

test("a table is one claim, whose rows are its cases keyed by the header", () => {
  expect(topicShape(snapshotOf({ prose: [topic] }))).toEqual([]);
  expect(inventoryOf(topic)).toEqual({
    declarations: [{
      anchor: "commands", line: 5, implementation: ["commands"], terms: ["complete", "commands"],
      cases: [
        { Command: "Complete {{complete}}", "What it does": "Saves the result; see [[outcomes]].", "Available when": "In Focus." },
        { Command: "Skip", "What it does": "Skips the current item.", "Available when": "In Focus." },
      ],
    }],
    references: [],
  });
});

test.each([
  ["a table outside a claim", "| Command | Does |\n| --- | --- |\n| Skip | Skips. · {#skip} |\n", 3],
  ["an anchor in a row", "- Commands. · {#commands}\n\n  | Command | Does |\n  | --- | --- |\n  | Skip | Skips. {#skip} |\n", 7],
  ["an anchor in the header", "- Commands. · {#commands}\n\n  | Command {#c} | Does |\n  | --- | --- |\n  | Skip | Skips. |\n", 5],
  ["a repeated field", "- Commands. · {#commands}\n\n  | Command | Command |\n  | --- | --- |\n  | Skip | Skips. |\n", 5],
  ["a table after the module rows", "- Commands. · {#commands}\n  - Implementation: {{c}}\n\n  | A |\n  | --- |\n  | B |\n", 3],
])("%s is a shape finding", (_name, claim, line) => {
  expect(topicShape(snapshotOf({ prose: ["# Commands\n\n" + claim] })).map((row) => row.debtKey))
    .toContain(`R4:topic-shape:spec/topic.md:${line}`);
  expect(inventoryOf("# Commands\n\n" + claim).declarations.every((row) => row.anchor !== "skip")).toBe(true);
});

test("a fenced example and an escaped pipe declare no case", () => {
  const text = "# Commands\n\n- Commands. · {#commands}\n\n  | Command | Does |\n  | --- | --- |\n" +
    "  | Either a\\|b | `{{example}}` and {{actual}}. |\n";
  expect(topicShape(snapshotOf({ prose: [text] }))).toEqual([]);
  expect(inventoryOf(text + "\n```md\n| Example | {#example} |\n```\n").declarations).toEqual([{
    anchor: "commands", line: 3, terms: ["actual"],
    cases: [{ Command: "Either a|b", Does: "{{example}} and {{actual}}." }],
  }]);
});
