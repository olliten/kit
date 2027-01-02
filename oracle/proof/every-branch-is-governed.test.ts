import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import type { Runs } from "../../src/core/primitives/runs.js";
import type { Snapshot } from "../../src/core/primitives/snapshot.js";
import { branchGovernance } from "../../src/core/readings/branch-governance.js";
import { coverageBranches } from "../../src/core/readings/coverage-report.js";
import { invocationChunks, invocationPasses } from "../../src/core/readings/invocation-passes.js";
import { enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { testRuns } from "../../src/core/readings/test-runs.js";
import { keptRuns, verdictOf } from "../../src/core/readings/verdict-reuse.js";
import { projectSnapshot } from "../core/readings/project-snapshot.js";
import { recordedFunctions } from "../substrate/compositions/recorded-functions.js";

const module = "src/core/readings/guard.ts";
const source =
  "export function allow(ok: boolean): number {\n" +
  "  return ok ? 1 : 0;\n" +
  "}\n";

function snapshot(branchesEnabled = true, attribution?: "runtime"): Snapshot {
  const facts = recordedFunctions({ [module]: source });
  const base = projectSnapshot(facts);
  return {
    ...base,
    config: {
      ...base.config,
      proofs: {
        ...(branchesEnabled ? { branches: true } : {}),
        ...(attribution === undefined ? {} : { attribution }),
      },
    },
    files: [
      { path: module, type: "source" },
      { path: "oracle/auth/guard-checks.test.ts", type: "test" },
      { path: "oracle/auth/other-claim.test.ts", type: "test" },
    ],
    claims: [
      { file: "spec/auth.md", anchor: "guard-checks", line: 1, terms: ["guard"] },
      { file: "spec/auth.md", anchor: "other-claim", line: 2, terms: [] },
    ],
  };
}

const lcov = [
  `SF:/repo/${module}`,
  "FN:1,allow",
  "FNDA:1,allow",
  "BRDA:2,0,0,1",
  "BRDA:2,0,1,0",
  "BRDA:2,1,0,-",
  "end_of_record",
].join("\n");

test("coverageBranches and testRuns parse BRDA hits and misses per placed module", () => {
  expect(coverageBranches(lcov)).toEqual([
    { file: `/repo/${module}`, hit: ["2:0:0"], missed: ["2:0:1", "2:1:0"] },
  ]);
  const ran = testRuns(
    [{ test: "oracle/auth/guard-checks.test.ts", lcov: [lcov], v8: [] }],
    [{ path: module, type: "source" }],
    "/repo",
    { srcRoot: "src" },
  );
  expect(ran[0]?.branches).toEqual({
    [module]: { hit: ["2:0:0"], missed: ["2:0:1", "2:1:0"] },
  });

  const shiftedLcov = [
    `SF:/repo/${module}`,
    "BRDA:2,55,0,1",
    "BRDA:2,55,1,0",
    "BRDA:2,56,0,-",
    "end_of_record",
  ].join("\n");
  const shiftedOtherIsolate = [
    `SF:/repo/${module}`,
    "BRDA:2,78,0,1",
    "BRDA:2,78,1,0",
    "BRDA:2,79,0,-",
    "end_of_record",
  ].join("\n");
  expect(coverageBranches(shiftedLcov)).toEqual(coverageBranches(shiftedOtherIsolate));
  expect(coverageBranches(shiftedLcov)).toEqual([
    { file: `/repo/${module}`, hit: ["2:0:0"], missed: ["2:0:1", "2:1:0"] },
  ]);
});

test("verdicts and invocation evidence round-trip recorded branch hits", () => {
  const verdict = verdictOf(
    JSON.stringify({
      check: "test:oracle/auth/guard-checks.test.ts",
      seconds: 0.1,
      states: {},
      ran: { [module]: ["allow@1"] },
      branches: { [module]: { hit: ["2:0:0"], missed: ["2:0:1"] } },
      execution: { complete: true, runtime: "rt", loaded: ["oracle/auth/guard-checks.test.ts", module] },
    }),
  );
  expect(verdict?.branches).toEqual({ [module]: { hit: ["2:0:0"], missed: ["2:0:1"] } });
  const kept = keptRuns(new Map([["oracle/auth/guard-checks.test.ts", verdict ?? undefined]]));
  expect(kept.runs.branches).toEqual({
    "oracle/auth/guard-checks.test.ts": { [module]: { hit: ["2:0:0"], missed: ["2:0:1"] } },
  });
  const text = [...invocationChunks({
    version: 1,
    root: "/repo",
    runtime: "rt",
    scripts: "sc",
    tests: {
      "oracle/auth/guard-checks.test.ts": {
        command: "vitest",
        verdict: {
          check: "test:oracle/auth/guard-checks.test.ts",
          states: {},
          ran: { [module]: ["allow@1"] },
          branches: { [module]: { hit: ["2:0:0"], missed: ["2:0:1"] } },
          execution: { complete: true, runtime: "rt", loaded: ["oracle/auth/guard-checks.test.ts", module] },
        },
      },
    },
  })].join("");
  const parsed = invocationPasses(text, "/repo", "rt", "sc", new Map([["oracle/auth/guard-checks.test.ts", "vitest"]]));
  expect(parsed.get("oracle/auth/guard-checks.test.ts")?.branches).toEqual({
    [module]: { hit: ["2:0:0"], missed: ["2:0:1"] },
  });
});

test("branchGovernance flags unhit and incidentally-hit branches as R4:ungoverned-branch", () => {
  const runs: Runs = {
    tests: {
      "oracle/auth/guard-checks.test.ts": { [module]: ["allow@1"] },
      "oracle/auth/other-claim.test.ts": { [module]: ["allow@1"] },
    },
    branches: {
      "oracle/auth/guard-checks.test.ts": { [module]: { hit: ["2:0:0"], missed: ["2:0:1", "2:1:0"] } },
      "oracle/auth/other-claim.test.ts": { [module]: { hit: ["2:0:1"], missed: ["2:0:0", "2:1:0"] } },
    },
    contexts: {
      "oracle/auth/guard-checks.test.ts": { complete: true, runtime: "rt", loaded: ["oracle/auth/guard-checks.test.ts", module] },
      "oracle/auth/other-claim.test.ts": { complete: true, runtime: "rt", loaded: ["oracle/auth/other-claim.test.ts", module] },
    },
  };
  expect(branchGovernance(snapshot(false), runs)).toEqual([]);
  const staticFindings = branchGovernance(snapshot(true), runs);
  expect(staticFindings.map((item) => item.debtKey)).toEqual([
    `R4:ungoverned-branch:${module}:allow+1:0:1`,
    `R4:ungoverned-branch:${module}:allow+1:1:0`,
  ]);
  expect(staticFindings[0]?.fix).toContain("don't name this module");

  const runtimeFindings = branchGovernance(snapshot(true, "runtime"), runs);
  expect(runtimeFindings.map((item) => item.debtKey)).toEqual([
    `R4:ungoverned-branch:${module}:allow+1:1:0`,
  ]);

  const shiftedSource = "\n\n\n\n\n" + source;
  const shiftedFacts = recordedFunctions({ [module]: shiftedSource });
  const shiftedBase = projectSnapshot(shiftedFacts);
  const shiftedSnap: Snapshot = {
    ...snapshot(true, "runtime"),
    ...(shiftedBase.compiler === undefined ? {} : { compiler: shiftedBase.compiler }),
  };
  const shiftedRuns: Runs = {
    tests: {
      "oracle/auth/guard-checks.test.ts": { [module]: ["allow@6"] },
      "oracle/auth/other-claim.test.ts": { [module]: ["allow@6"] },
    },
    branches: {
      "oracle/auth/guard-checks.test.ts": { [module]: { hit: ["7:0:0"], missed: ["7:0:1", "7:1:0"] } },
      "oracle/auth/other-claim.test.ts": { [module]: { hit: ["7:0:1"], missed: ["7:0:0", "7:1:0"] } },
    },
    ...(runs.contexts === undefined ? {} : { contexts: runs.contexts }),
  };
  expect(branchGovernance(shiftedSnap, shiftedRuns).map((item) => item.debtKey)).toEqual(
    runtimeFindings.map((item) => item.debtKey),
  );
});

test("proofs.branches and rules.ungoverned-branch configure scope adoption and gate checks", () => {
  const cfg = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots:\n  src: src\n  spec: spec\n  oracle: oracle\nproofs:\n  branches: true\n```"),
  );
  expect(cfg.proofs?.branches).toBe(true);
  expect(enforcedScopes(cfg)).toContain("ungoverned-branch");
  expect(scopeOf(`R4:ungoverned-branch:${module}:allow+1:0:1`, cfg)).toBe("ungoverned-branch");

  const offCfg = configuredKit(
    DEFAULT_CONFIG,
    kitConfig(
      "```yaml\nroots:\n  src: src\n  spec: spec\n  oracle: oracle\nproofs:\n  branches: true\nrules:\n  ungoverned-branch:\n    off: temporary\n```",
    ),
  );
  expect(enforcedScopes(offCfg)).not.toContain("ungoverned-branch");
  const snap = snapshot(true, "runtime");
  const gated = gate(
    {
      ...snap,
      runs: {
        tests: { "oracle/auth/guard-checks.test.ts": { [module]: ["allow@1"] } },
        branches: { "oracle/auth/guard-checks.test.ts": { [module]: { hit: ["2:0:0"], missed: ["2:0:1"] } } },
        contexts: {
          "oracle/auth/guard-checks.test.ts": { complete: true, runtime: "rt", loaded: ["oracle/auth/guard-checks.test.ts", module] },
        },
      },
    },
    snap.config,
  );
  expect(gated.findings.some((f) => f.debtKey === `R4:ungoverned-branch:${module}:allow+1:0:1`)).toBe(true);
});

test("cleanLines governs V8 range-collapsed branches across split proofs without hiding dead branches", () => {
  const collapsedLcov = [
    `SF:/repo/${module}`,
    "DA:1,2",
    "DA:2,2",
    "DA:3,0",
    "end_of_record",
  ].join("\n");
  const partialLcov = [
    `SF:/repo/${module}`,
    "DA:1,1",
    "DA:2,1",
    "BRDA:2,0,0,1",
    "BRDA:2,0,1,0",
    "end_of_record",
  ].join("\n");
  expect(coverageBranches(collapsedLcov)).toEqual([
    { file: `/repo/${module}`, hit: [], missed: [], cleanLines: [1, 2] },
  ]);
  expect(coverageBranches(partialLcov)).toEqual([
    { file: `/repo/${module}`, hit: ["2:0:0"], missed: ["2:0:1"], cleanLines: [1] },
  ]);
  const ran = testRuns(
    [
      { test: "oracle/auth/guard-checks.test.ts", lcov: [collapsedLcov], v8: [] },
      { test: "oracle/auth/other-claim.test.ts", lcov: [partialLcov], v8: [] },
    ],
    [{ path: module, type: "source" }],
    "/repo",
    { srcRoot: "src" },
  );
  expect(ran[0]?.branches).toEqual({ [module]: { hit: [], missed: [], cleanLines: [1, 2] } });
  expect(ran[1]?.branches).toEqual({ [module]: { hit: ["2:0:0"], missed: ["2:0:1"], cleanLines: [1] } });

  const verdict = verdictOf(
    JSON.stringify({
      check: "test:oracle/auth/guard-checks.test.ts",
      seconds: 0.1,
      states: {},
      ran: { [module]: ["allow@1"] },
      branches: { [module]: { hit: [], missed: [], cleanLines: [2, 1] } },
    }),
  );
  expect(verdict?.branches).toEqual({ [module]: { hit: [], missed: [], cleanLines: [2, 1] } });
  expect(
    verdictOf(
      JSON.stringify({
        check: "test:oracle/auth/guard-checks.test.ts",
        seconds: 0.1,
        states: {},
        branches: { [module]: { hit: [], missed: [], cleanLines: [1.5] } },
      }),
    ),
  ).toBeNull();
  const text = [...invocationChunks({
    version: 1,
    root: "/repo",
    runtime: "rt",
    scripts: "sc",
    tests: {
      "oracle/auth/guard-checks.test.ts": {
        command: "vitest",
        verdict: {
          check: "test:oracle/auth/guard-checks.test.ts",
          states: {},
          ran: { [module]: ["allow@1"] },
          branches: { [module]: { hit: [], missed: [], cleanLines: [2, 1, 2] } },
        },
      },
    },
  })].join("");
  const parsed = invocationPasses(text, "/repo", "rt", "sc", new Map([["oracle/auth/guard-checks.test.ts", "vitest"]]));
  expect(parsed.get("oracle/auth/guard-checks.test.ts")?.branches).toEqual({
    [module]: { hit: [], missed: [], cleanLines: [1, 2] },
  });

  const governedRuns: Runs = {
    tests: {
      "oracle/auth/guard-checks.test.ts": { [module]: ["allow@1"] },
      "oracle/auth/other-claim.test.ts": { [module]: ["allow@1"] },
    },
    branches: {
      "oracle/auth/guard-checks.test.ts": { [module]: { hit: [], missed: [], cleanLines: [1, 2] } },
      "oracle/auth/other-claim.test.ts": { [module]: { hit: ["2:0:0"], missed: ["2:0:1"], cleanLines: [1] } },
    },
    contexts: {
      "oracle/auth/guard-checks.test.ts": { complete: true, runtime: "rt", loaded: ["oracle/auth/guard-checks.test.ts", module] },
      "oracle/auth/other-claim.test.ts": { complete: true, runtime: "rt", loaded: ["oracle/auth/other-claim.test.ts", module] },
    },
  };
  expect(branchGovernance(snapshot(true), governedRuns)).toEqual([]);
  expect(branchGovernance(snapshot(true, "runtime"), governedRuns)).toEqual([]);

  const incidentalRuns: Runs = {
    ...governedRuns,
    branches: {
      "oracle/auth/guard-checks.test.ts": { [module]: { hit: ["2:0:0"], missed: ["2:0:1"], cleanLines: [1] } },
      "oracle/auth/other-claim.test.ts": { [module]: { hit: [], missed: [], cleanLines: [1, 2] } },
    },
  };
  const incidentalFindings = branchGovernance(snapshot(true), incidentalRuns);
  expect(incidentalFindings.map((item) => item.debtKey)).toEqual([`R4:ungoverned-branch:${module}:allow+1:0:1`]);
  expect(incidentalFindings[0]?.fix).toContain("don't name this module");
  expect(branchGovernance(snapshot(true, "runtime"), incidentalRuns)).toEqual([]);

  const deadRuns: Runs = {
    ...governedRuns,
    branches: {
      "oracle/auth/guard-checks.test.ts": { [module]: { hit: ["2:0:0"], missed: ["2:0:1"], cleanLines: [1] } },
      "oracle/auth/other-claim.test.ts": { [module]: { hit: ["2:0:0"], missed: ["2:0:1"], cleanLines: [1] } },
    },
  };
  expect(branchGovernance(snapshot(true, "runtime"), deadRuns).map((item) => item.debtKey)).toEqual([
    `R4:ungoverned-branch:${module}:allow+1:0:1`,
  ]);
});

