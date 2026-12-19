import { expect, test } from "vitest";
import { commentCheck } from "../../src/core/readings/comment-check.js";
import { snapshotOf } from "../core/readings/fixture-snapshot.js";

const keys = (...comments: string[]) =>
  commentCheck(snapshotOf({ comments })).map((f) => f.debtKey);

test("a comment that says why the code is built this way is free", () => {
  expect(
    keys("src/core/readings/total.ts#// One pass: the amounts list can hold a year of steps."),
  ).toEqual([]);
});

test("a claim anchor, a Markdown file and a module identity are citations", () => {
  expect(
    keys(
      "src/core/readings/total.ts#// Sums the amounts {#total-sums} as spec/tally.md says.",
      "src/core/compositions/add.ts#/* Reads core/primitives/limits before it adds. */",
    ),
  ).toEqual([
    "R3:comment-citation:core/compositions/add:core/primitives/limits",
    "R3:comment-citation:core/readings/total:spec/tally.md",
    "R3:comment-citation:core/readings/total:{#total-sums}",
  ]);
});

test("the citation's fix says what to delete, and a pattern with placeholders is not a citation", () => {
  const [f] = commentCheck(
    snapshotOf({ comments: ["src/core/primitives/limits.ts#// see {#max-step}"] }),
  );
  expect(f?.fix).toContain("delete the citation `{#max-step}`");
  expect(
    keys("src/core/readings/placement-of.ts#// Reads <zone>/<layer>/<name> from a path."),
  ).toEqual([]);
});

test("a topic link and a term link are citations", () => {
  expect(
    keys("src/core/readings/total.ts#// order: read [[tally]] before {{limit}}"),
  ).toEqual([
    "R3:comment-citation:core/readings/total:[[tally]]",
    "R3:comment-citation:core/readings/total:{{limit}}",
  ]);
});

test("a test's comments are held under the test's path; a legacy file's are its comment debt instead", () => {
  expect(
    keys(
      "oracle/topic/total-sums.test.ts#// Pins {#total-sums}.",
      "src/main.ts#// Legacy may still cite {#total-sums} until it moves.",
    ),
  ).toEqual(["R3:comment-citation:oracle/topic/total-sums.test.ts:{#total-sums}"]);
});

test("a citation of a canonical reading module is flagged", () => {
  expect(keys("src/core/compositions/add.ts#// Reads core/readings/x before adding.")).toEqual([
    "R3:comment-citation:core/compositions/add:core/readings/x",
  ]);
});
