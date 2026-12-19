import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { nameCheck } from "../../src/core/readings/name-check.js";
import { enforcedScopes, recordedScopes, scopeAdoption, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { snapshotOf } from "../core/readings/fixture-snapshot.js";

const keys = (parts: Parameters<typeof snapshotOf>[0]) =>
  nameCheck(snapshotOf({ terms: ["amount · retired: total", "sub"], ...parts })).map(
    (f) => f.debtKey,
  );

test("a retired word in a name is a finding, and its fix names the term that replaced it", () => {
  const [f, ...rest] = nameCheck(
    snapshotOf({ terms: ["amount · retired: total"], files: ["src/core/primitives/total.ts"] }),
  );
  expect(rest).toEqual([]);
  expect(f?.debtKey).toBe("R3:retired-word:core/primitives/total:total");
  expect(f?.fix).toContain("`amount`");
});

test("a retired word matches only a whole word: `subtotal` is not `total`", () => {
  expect(
    keys({ files: ["src/core/primitives/sub-total.ts", "src/core/primitives/subtotal.ts"] }),
  ).toEqual(["R3:retired-word:core/primitives/sub-total:total"]);
});

test("a retired word in spec prose or an exported symbol is a finding; other prose words are free", () => {
  expect(
    keys({
      prose: ["Each subtotal is an amount; the Total is gone."],
      symbols: ["src/core/primitives/amount.ts#subTotal"],
    }),
  ).toEqual([
    "R3:retired-word:core/primitives/amount:total",
    "R3:retired-word:spec/topic.md:total",
  ]);
});

test("claim-first proof names still reject explicitly retired words without term fragments", () => {
  expect(keys({ terms: ["amount"], files: ["oracle/topic/total-sums.test.ts"] })).toEqual([]);
  expect(
    keys({ terms: ["amount · retired: sums"], files: ["oracle/topic/total-sums.test.ts"] }),
  ).toEqual(["R3:retired-word:oracle/topic/total-sums.test.ts:sums"]);
});

test("a retired word in a placed file's comment is a finding; a legacy file's comment is not held", () => {
  expect(
    keys({
      comments: ["src/core/primitives/amount.ts#// Keeps the total small.", "src/main.ts#// total"],
    }),
  ).toEqual(["R3:retired-word:core/primitives/amount:total"]);
});

test("a retired word's use is debt, adopted once per word, then drained: a new use under a recorded word is refused", () => {
  const snapshot = snapshotOf({ terms: ["proposal · retired: suggestion"], files: ["src/core/primitives/suggestion-list.ts"] });
  const [found] = gate(snapshot, snapshot.config).findings.filter((item) => item.debtKey.startsWith("R3:retired-word:"));
  expect(found?.category).toBe("legacy-debt");
  const key = "R3:retired-word:core/primitives/suggestion-list:suggestion";
  expect(scopeOf(key, DEFAULT_CONFIG)).toBe("retired-word:suggestion");
  expect(enforcedScopes(DEFAULT_CONFIG, ["Suggestion"])).toContain("retired-word:suggestion");
  expect([...scopeAdoption([key], DEFAULT_CONFIG, [], ["suggestion"])]).toEqual([key]);
  expect([...scopeAdoption([key], DEFAULT_CONFIG, ["retired-word:suggestion"], ["suggestion"])]).toEqual([]);
  expect([...scopeAdoption([key], DEFAULT_CONFIG, [], [])]).toEqual([]);
  expect(recordedScopes('["retired-word:suggestion"]', "x")).toEqual(["retired-word:suggestion"]);
});

test("an inflection of a retired word is a use of that word, keyed and adopted by the word itself", () => {
  const snapshot = snapshotOf({ terms: ["proposal · retired: suggestion"], files: ["oracle/set/asks-suggestions-first.test.ts"], prose: ["Suggestions come first."] });
  const found = nameCheck(snapshot);
  expect(found.map((item) => item.debtKey)).toEqual([
    "R3:retired-word:oracle/set/asks-suggestions-first.test.ts:suggestion",
    "R3:retired-word:spec/topic.md:suggestion",
  ]);
  expect(found[0]?.fix).toContain("`suggestions` is retired");
  expect([...scopeAdoption(found.map((item) => item.debtKey), DEFAULT_CONFIG, [], ["suggestion"])]).toHaveLength(2);
});
