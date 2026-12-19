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

test("in a JavaScript file a JSDoc of type tags alone is the file's types; prose, or a TypeScript file, makes it a JSDoc", () => {
  const typedef = "/**\n * @typedef {{\n *   readonly name: string;\n * }} Named\n */";
  expect(commentShape("/** @param {string} name @returns {string[]} */", [], true)).toBeUndefined();
  expect(commentShape(typedef, [], true)).toBeUndefined();
  expect(commentShape("/** @type {Set<string>} */", [], true)).toBeUndefined();
  expect(commentShape("/** @param {string} name the name to read */", [], true)).toEqual(expect.any(String));
  expect(commentShape("/** Reads the name. @param {string} name */", [], true)).toEqual(expect.any(String));
  expect(commentShape("/** @type {Set<string>} */", [], false)).toEqual(expect.any(String));
  const debt = (file: string) => commentDebt(snapshotOf({ comments: [`${file}:1#/** @type {Set<string>} */`] })).length;
  expect([debt("src/load.mjs"), debt("src/load.ts")]).toEqual([0, 1]);
});

test("@ts-ignore is refused whatever its reason", () => {
  expect(shape("// @ts-ignore the types are wrong upstream")).toEqual(expect.stringContaining("@ts-ignore"));
  expect(
    commentDebt(snapshotOf({ comments: ["src/main.ts:2#// @ts-ignore the types are wrong upstream"] })).map(
      (f) => f.measures,
    ),
  ).toEqual([{ "comment-lines": 1 }]);
});
