import { expect, test } from "vitest";
import { baselineFiles, mergedBaseline } from "../../src/core/readings/baseline-files.js";
import { debtPolicyFindings } from "../../src/core/readings/debt-comparison.js";
import { type GateFinding, paidDebt, ratchetFindings, tightenedBaseline } from "../../src/core/readings/ratchet.js";

const moduleKey = "R1:legacy-size:src/legacy/report.ts";
const functionKey = "R3:function-size:src/legacy/report.ts:report";
const tighten = "Run `kit check --tighten` to drop paid debt.";

const sized = (statements: number, calls: number): GateFinding => ({
  rule: "R1", path: "src/legacy/report.ts", debtKey: moduleKey, category: "legacy-debt", status: "violation", blocking: true, limit: "",
  fix: "Add to this legacy module only calls into placed modules; place new code first and let the rest shrink.",
  statements, calls,
});
const spanning = (lines: number): GateFinding => ({
  rule: "R3", path: "src/legacy/report.ts", debtKey: functionKey, category: "legacy-debt", status: "violation", blocking: true, limit: "",
  fix: `report spans ${lines} lines, over the limit of 20: move parts of it into functions declared outside its body.`,
  lines,
});

// A baseline directory's file as baselines have always been written: a module's statements and calls, a
// function's lines, and a reason beside them.
const directory = "kit/baseline";
const written = `${JSON.stringify({
  [moduleKey]: { statements: 10, calls: 4, reason: "Waits for the report split." },
  [functionKey]: { lines: 30 },
}, null, 2)}\n`;
const files = [{ path: `${directory}/src+legacy+report.ts.json`, text: written }];
const baseline = mergedBaseline(files);

test("a baseline file written before measures were named holds, and tightens to the same text", () => {
  // Calls into placed code may grow a module's statements; its own statements and a function's lines hold.
  const holding = [sized(12, 6), spanning(30)];
  expect(ratchetFindings(holding, baseline, [], [])).toEqual([]);
  expect(paidDebt(baseline, holding)).toEqual([]);
  expect(baselineFiles(directory, tightenedBaseline(baseline, holding))).toEqual(new Map(files.map(({ path, text }) => [path, text])));
});

test("growth fails with the fixes it always had, and unrecorded sizes are new debt", () => {
  expect(ratchetFindings([sized(12, 5), spanning(31)], baseline, [], []).map(({ debtKey, fix }) => [debtKey, fix])).toEqual([
    [moduleKey, "This legacy module has 7 statements of its own; its baseline records 6. Move the new code into a placed module and call it from here."],
    [functionKey, `${spanning(31).fix} Its baseline records 30, and a legacy function may only shrink.`],
  ]);
  const unsized = { [moduleKey]: { reason: "Unsized." }, [functionKey]: null };
  expect(ratchetFindings([sized(3, 1), spanning(25)], unsized, [], []).map(({ fix }) => fix)).toEqual([
    "This legacy module has no recorded size, so its 3 statements are new debt: place it.",
    `${spanning(25).fix} The baseline records no lines for it, so it is new debt.`,
  ]);
  // An entry whose calls exceed its statements records no size.
  expect(ratchetFindings([sized(3, 1)], { [moduleKey]: { statements: 3, calls: 4 } }, [], [])).toHaveLength(1);
});

test("tightening keeps the smaller of each measure in the same fields, and the shrink is paid until it does", () => {
  const shrunk = [sized(9, 3), spanning(25)];
  const tightened = tightenedBaseline(baseline, shrunk);
  expect(JSON.stringify(tightened)).toBe(JSON.stringify({
    [moduleKey]: { statements: 9, calls: 3, reason: "Waits for the report split." },
    [functionKey]: { lines: 25 },
  }));
  expect(paidDebt(baseline, shrunk)).toEqual([
    {
      debtKey: moduleKey,
      fix: `This legacy module has shrunk: its baseline records 6 statements of its own in 10, and it now owes 6 in 9. ${tighten}`,
      reason: "Waits for the report split.",
    },
    { debtKey: functionKey, fix: `This legacy function has shrunk: its baseline records 30 lines, and it now spans 25. ${tighten}` },
  ]);
  expect(paidDebt(tightened, shrunk)).toEqual([]);
});

test("a reference counts any larger measure as growth, and only a smaller held one as paydown", () => {
  const ratchet = { mode: "ratchet", footprint: [] } as const;
  const weakened = (candidate: Record<string, unknown>) =>
    debtPolicyFindings([], candidate, baseline, ratchet).map(({ debtKey }) => debtKey);
  expect(weakened(baseline)).toEqual([]);
  expect(weakened({ [moduleKey]: { statements: 11, calls: 5 } })).toEqual([`R4:baseline-reference:src/legacy/report.ts:${encodeURIComponent(moduleKey)}`]);
  expect(weakened({ [moduleKey]: { statements: 10, calls: 3 } })).toHaveLength(1);
  expect(weakened({ [functionKey]: { lines: 31 } })).toHaveLength(1);
  expect(weakened({ [functionKey]: {} })).toHaveLength(1);
  expect(weakened({ [moduleKey]: { statements: 9, calls: 4 }, [functionKey]: { lines: 29 } })).toEqual([]);
  const paydown = { mode: "paydown", footprint: ["src/legacy/report.ts"] } as const;
  const failed = (findings: readonly GateFinding[]) =>
    debtPolicyFindings(findings, baseline, baseline, paydown).some(({ debtKey }) => debtKey === "R4:debt-paydown:kit/debt");
  expect(failed([sized(9, 3), spanning(30)])).toBe(true);
  expect(failed([sized(9, 4), spanning(30)])).toBe(false);
  expect(failed([sized(10, 4), spanning(29)])).toBe(false);
});
