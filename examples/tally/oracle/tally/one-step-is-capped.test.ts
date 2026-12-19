import { expect, test } from "vitest";
import { add } from "../../src/core/compositions/add.js";
import { STEP_LIMIT } from "../../src/core/primitives/limits.js";

test("one step adds at most the limit", () => {
  expect(add({ amounts: [] }, STEP_LIMIT + 5).amounts).toEqual([STEP_LIMIT]);
  expect(add({ amounts: [1] }, 2).amounts).toEqual([1, 2]);
});
