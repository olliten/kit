import { expect, test } from "vitest";
import { commentDebt } from "../../src/core/readings/comment-debt.js";
import { commentShape } from "../../src/core/readings/comment-shape.js";
import { snapshotOf } from "../core/readings/fixture-snapshot.js";

const shape = (text: string) => commentShape(text, []);

test.each([
  "// @ts-expect-error the fixture passes a string on purpose",
  "// biome-ignore lint/style/noNonNullAssertion: the index is in range by construction",
  "// eslint-disable-next-line no-console -- the command prints its answer",
  "/* eslint-disable no-console -- the command prints its answer */",
  "// eslint-enable no-console",
])("a directive with its reason is a comment: %s", (text) => {
  expect(shape(text)).toBeUndefined();
});

test.each([
  "// @ts-expect-error",
  "// @ts-expect-error   ",
  "// biome-ignore lint/style/noNonNullAssertion:",
  "// biome-ignore lint/style/noNonNullAssertion",
  "// eslint-disable-next-line no-console",
  "// eslint-disable-next-line no-console -- ",
])("a directive without a reason is not: %s", (text) => {
  expect(shape(text)).toEqual(expect.stringContaining("reason"));
});

test("@ts-ignore is refused whatever its reason", () => {
  expect(shape("// @ts-ignore the types are wrong upstream")).toEqual(expect.stringContaining("@ts-ignore"));
  expect(
    commentDebt(snapshotOf({ comments: ["src/main.ts:2#// @ts-ignore the types are wrong upstream"] })).map(
      (f) => f.measures,
    ),
  ).toEqual([{ "comment-lines": 1 }]);
});
