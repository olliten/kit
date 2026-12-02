import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { debtPolicyFindings } from "../../src/core/readings/debt-comparison.js";
import { configuredCeilings } from "../../src/core/readings/measure-ceilings.js";
import { type GateFinding, paidDebt, ratchetFindings, tightenedBaseline } from "../../src/core/readings/ratchet.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { temporaryProjects } from "../substrate/adapters/temporary-project.js";

const path = "src/legacy/report.ts";
const moduleKey = `R1:legacy-size:${path}`;
const functionKey = `R3:function-size:${path}:report`;
const sized = (statements: number, calls: number): GateFinding => ({
  rule: "R1", path, debtKey: moduleKey, category: "legacy-debt", status: "violation", blocking: true, limit: "",
  fix: "Add to this legacy module only calls into placed modules; place new code first and let the rest shrink.",
  statements, calls,
});
const spanning = (lines: number): GateFinding => ({
  rule: "R3", path, debtKey: functionKey, category: "legacy-debt", status: "violation", blocking: true, limit: "",
  fix: `report spans ${lines} lines, over the limit of 20: move parts of it into functions declared outside its body.`,
  lines,
});
const ceilings = configuredCeilings({ lines: { ceiling: 40 }, statements: { ceiling: 10 }, own: { ceiling: 6 } });
const ratchet = { mode: "ratchet", footprint: [] } as const;

test("a ceiling is a whole number from zero for any measure's name", () => {
  expect(configuredCeilings({ "growth‰": { ceiling: 1100 }, copies: { ceiling: 0 } }))
    .toEqual({ "growth‰": { ceiling: 1100 }, copies: { ceiling: 0 } });
  for (const declared of [[], { lines: 40 }, { lines: { ceiling: -1 } }, { lines: { ceiling: 1.5 } }, { lines: { ceiling: 4, floor: 1 } }])
    expect(() => configuredCeilings(declared)).toThrow(/ceiling/);
});

test("an unrecorded finding within every ceiling is admitted, and one above a ceiling or without one is new debt", () => {
  expect(ratchetFindings([sized(10, 4), spanning(40)], {}, [], [], [], ceilings)).toEqual([]);
  expect(ratchetFindings([spanning(41)], { [functionKey]: null }, [], [], [], ceilings).map(({ fix }) => fix)).toEqual([
    `${spanning(41).fix} The baseline records no lines for it, so it is new debt. Its lines, 41, is above the ceiling of 40.`,
  ]);
  // A module's statements and its own are both measured, so a ceiling on one alone admits nothing.
  expect(ratchetFindings([sized(2, 1)], {}, [], [], [], configuredCeilings({ own: { ceiling: 6 } }))).toHaveLength(1);
  // Without a ceiling the findings are what they always were.
  expect(ratchetFindings([sized(3, 1), spanning(25)], {}, [], []).map(({ fix }) => fix)).toEqual([
    "This legacy module has no recorded size, so its 3 statements are new debt: place it.",
    `${spanning(25).fix} The baseline records no lines for it, so it is new debt.`,
  ]);
});

test("a recorded measure still may only shrink, within its ceiling or not", () => {
  const recorded = { [functionKey]: { lines: 30 }, [moduleKey]: { statements: 8, calls: 4 } };
  expect(ratchetFindings([spanning(31), sized(9, 4)], recorded, [], [], [], ceilings).map(({ debtKey }) => debtKey))
    .toEqual([functionKey, moduleKey]);
  // An entry recorded above a ceiling is debt the baseline holds, and shrinks as any other.
  expect(ratchetFindings([spanning(60)], { [functionKey]: { lines: 60 } }, [], [], [], ceilings)).toEqual([]);
});

test("tightening records an admitted finding beside its reason, and never one above a ceiling", () => {
  const baseline = { [functionKey]: { reason: "Waits for the report split." } };
  const tightened = tightenedBaseline(baseline, [spanning(35), sized(10, 4)], [], ceilings);
  expect(JSON.stringify(tightened)).toBe(JSON.stringify({
    [functionKey]: { reason: "Waits for the report split.", lines: 35 },
    [moduleKey]: { statements: 10, calls: 4 },
  }));
  expect(ratchetFindings([spanning(35), sized(10, 4)], tightened, [], [])).toEqual([]);
  expect(paidDebt(tightened, [spanning(35), sized(10, 4)])).toEqual([]);
  expect(tightenedBaseline({}, [spanning(41), sized(11, 4)], [], ceilings)).toEqual({});
  expect(tightenedBaseline({}, [spanning(35)])).toEqual({});
});

test("a reference accepts an admitted new entry as not debt, judged by the ceilings, and paydown counts a lowered measure", () => {
  const accepted = (findings: readonly GateFinding[], candidate: Record<string, unknown>, reference: Record<string, unknown> = {}) =>
    debtPolicyFindings(findings, candidate, reference, ratchet, [], ceilings).map(({ debtKey }) => debtKey);
  expect(accepted([spanning(35)], { [functionKey]: { lines: 35 } })).toEqual([]);
  // The candidate cannot admit itself: not above a ceiling, not with no measure, and not when its finding is above one.
  expect(accepted([spanning(41)], { [functionKey]: { lines: 41 } })).toHaveLength(1);
  expect(accepted([spanning(35)], { [functionKey]: null })).toHaveLength(1);
  expect(accepted([spanning(41)], { [functionKey]: { lines: 35 } })).toHaveLength(1);
  expect(debtPolicyFindings([spanning(35)], { [functionKey]: { lines: 35 } }, {}, ratchet)).toHaveLength(1);
  // Raising an approved budget fails even within its ceiling.
  expect(accepted([spanning(31)], { [functionKey]: { lines: 31 } }, { [functionKey]: { lines: 30 } })).toHaveLength(1);
  const paydown = { mode: "paydown", footprint: [path] } as const;
  const paid = (findings: readonly GateFinding[]) => !debtPolicyFindings(findings, { [functionKey]: { lines: 30 } },
    { [functionKey]: { lines: 30 } }, paydown, [], ceilings).some(({ debtKey }) => debtKey === "R4:debt-paydown:kit/debt");
  expect(paid([spanning(30)])).toBe(false);
  expect(paid([spanning(29)])).toBe(true);
});

test("one tightening check against a reference records an admitted module and rejects one above its ceiling", async () => {
  const project = temporaryProjects.open("kit-measure-ceilings-");
  try {
    project.write({
      ".git/HEAD": "ref: refs/heads/main\n",
      "package.json": JSON.stringify({ type: "module" }),
      "tsconfig.json": JSON.stringify({ compilerOptions: {
        target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, skipLibCheck: true, types: [],
      }, include: ["src/**/*.ts"] }),
      "kit/config.md": "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nterms: spec/terms.md\n" +
        "measures: {statements: {ceiling: 2}, own: {ceiling: 2}}\n```\n",
      "spec/terms.md": "# Terms\n",
      [path]: "export const kept = 1;\n",
    });
    const baselinePath = join(project.root, "baseline.json");
    const reference = join(project.root, "reference.json");
    const request = (...flags: string[]) => ({ engineRoot: project.root, cwd: project.root,
      args: ["--root", project.root, "--config", join(project.root, "kit/config.md"), "--baseline", baselinePath, ...flags] });
    const report: { readonly findings: readonly GateFinding[] } = JSON.parse((await runCheck(request("--report"))).stdout);
    expect(report.findings.find((item) => item.debtKey === moduleKey)).toMatchObject({ statements: 1, calls: 0 });
    // The approved debt is everything but the measured module, which the ceilings admit.
    const approved = Object.fromEntries(report.findings
      .filter((item) => item.category === "legacy-debt" && item.statements === undefined)
      .map((item) => [item.debtKey, null]));
    project.write({ "baseline.json": JSON.stringify(approved), "reference.json": JSON.stringify(approved) });
    const admitted = await runCheck(request());
    expect(admitted.exitCode, admitted.stderr).toBe(0);
    const drained = await runCheck(request("--tighten", "--baseline-reference", reference));
    expect(drained.exitCode, drained.stderr).toBe(0);
    expect(JSON.parse(readFileSync(baselinePath, "utf8"))[moduleKey]).toEqual({ statements: 1, calls: 0 });

    project.write({ [path]: "export const kept = 1;\nexport const more = 2;\n" });
    const raised = await runCheck(request("--tighten", "--baseline-reference", reference));
    expect(raised.exitCode).toBe(1);
    expect(raised.stderr).toContain("2 statements of its own; its baseline records 1");

    const grown = "src/legacy/grown.ts";
    project.write({ [path]: "export const kept = 1;\n", [grown]: "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n" });
    const above = await runCheck(request("--tighten", "--baseline-reference", reference));
    expect(above.exitCode).toBe(1);
    expect(above.stderr).toContain(`R1:legacy-size:${grown}: This legacy module has no recorded size, so its 3 statements are new debt: place it. Its statements, 3, is above the ceiling of 2.`);
    expect(Object.keys(JSON.parse(readFileSync(baselinePath, "utf8")))).not.toContain(`R1:legacy-size:${grown}`);
  } finally {
    project.dispose();
  }
}, 120_000);
