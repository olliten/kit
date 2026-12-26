import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import type { Snapshot } from "../../src/core/primitives/snapshot.js";
import { functionGovernance } from "../../src/core/readings/function-governance.js";
import { termModel } from "../../src/core/readings/term-model.js";
import { termOrder } from "../../src/core/readings/term-order.js";
import { projectSnapshot } from "../core/readings/project-snapshot.js";
import { recordedFunctions } from "../substrate/compositions/recorded-functions.js";

const module = "src/core/readings/pricing.ts";
const source =
  "export function price(qty: number): number {\n" +
  "  return qty > 0 ? qty * 10 : 0;\n" +
  "}\n" +
  "export function unused(): number {\n" +
  "  return 42;\n" +
  "}\n";

function runtimeSnapshot(): Snapshot {
  const facts = recordedFunctions({ [module]: source });
  const base = projectSnapshot(facts);
  return {
    ...base,
    config: {
      ...base.config,
      proofs: { mode: "property", branches: true, attribution: "runtime" },
    },
    files: [
      { path: module, type: "source" },
      { path: "oracle/billing/prices-items.test.ts", type: "test" },
    ],
    claims: [
      { file: "spec/billing.md", anchor: "prices-items", line: 1, terms: [] },
    ],
  };
}

test("proofs.attribution parses as runtime and rejects unsupported values", () => {
  const cfg = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots:\n  src: src\n  spec: spec\n  oracle: oracle\nproofs:\n  attribution: runtime\n```"),
  );
  expect(cfg.proofs?.attribution).toBe("runtime");
  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots:\n  src: src\n  spec: spec\n  oracle: oracle\nproofs:\n  attribution: static\n```"),
    ),
  ).toThrow(/proofs\.attribution/);
});

test("runtime attribution omits manual Implementation checks while enforcing function, branch, and claim binding", () => {
  const snap = runtimeSnapshot();
  const runs = {
    tests: { "oracle/billing/prices-items.test.ts": { [module]: ["price@1"] } },
    branches: { "oracle/billing/prices-items.test.ts": { [module]: { hit: ["2:0:0"], missed: ["2:0:1"] } } },
    contexts: {
      "oracle/billing/prices-items.test.ts": {
        complete: true,
        runtime: "rt",
        loaded: ["oracle/billing/prices-items.test.ts", module],
      },
    },
  };

  expect(functionGovernance(snap, runs).map((f) => f.debtKey)).toEqual([
    `R4:ungoverned-function:${module}:unused`,
  ]);

  const result = gate({ ...snap, runs }, snap.config);
  const keys = result.findings.map((f) => f.debtKey);
  expect(keys.some((k) => k.startsWith("R4:unreferenced-module:"))).toBe(false);
  expect(keys.some((k) => k.startsWith("R4:unreached-module:"))).toBe(false);
  expect(keys.some((k) => k.startsWith("R4:proof-scope:"))).toBe(false);
  expect(keys).toContain(`R4:ungoverned-function:${module}:unused`);
  expect(keys).toContain(`R4:ungoverned-branch:${module}:price+1:0:1`);

  const withEntry: Snapshot = {
    ...snap,
    config: { ...snap.config, entries: ["src/index.ts"] },
    files: [...snap.files, { path: "src/index.ts", type: "source" as const }],
    ...(snap.compiler === undefined
      ? {}
      : {
          compiler: {
            ...snap.compiler,
            projects: snap.compiler.projects.map((p) => ({
              ...p,
              exports: [
                ...p.exports,
                {
                  file: module,
                  name: "price",
                  declarationFile: module,
                  explicit: true,
                  any: false,
                  unknown: false,
                  primitive: false,
                  union: false,
                  satisfies: null,
                  resultType: null,
                  value: true,
                },
              ],
            })),
          },
        }),
    runs,
  };
  const entryKeys = gate(withEntry, withEntry.config).findings.map((f) => f.debtKey);
  expect(entryKeys).toContain(`R1:unreachable-module:${module}`);
});

test("omitting termsFile under runtime attribution skips R3:term-* checks while preserving them when termsFile exists or attribution is not runtime", () => {
  const snap = runtimeSnapshot();
  expect(termModel(snap)).toEqual({ findings: [], limits: [] });
  expect(termOrder({ ...snap, termOrder: [{ term: "alpha", line: 2, detail: "Place alpha before beta." }] })).toEqual([]);

  const gatedWithoutTerms = gate(snap, snap.config);
  const termKeysWithout = gatedWithoutTerms.findings
    .map((f) => f.debtKey)
    .filter((k) => k.startsWith("R3:terms-file:") || k.startsWith("R3:term-"));
  expect(termKeysWithout).toEqual([]);

  const withoutRuntime: Snapshot = {
    ...snap,
    config: { ...snap.config, proofs: { mode: "property", branches: true } },
  };
  const nonRuntimeKeys = termModel(withoutRuntime).findings.map((f) => f.debtKey);
  expect(nonRuntimeKeys).toContain("R3:terms-file:spec/terms.md");
  expect(nonRuntimeKeys).toContain(`R3:term-module:${module}:missing-owner`);

  const withTermsFile: Snapshot = {
    ...snap,
    files: [...snap.files, { path: "spec/terms.md", type: "spec" }],
    terms: [
      {
        term: "orphan",
        meaning: "has no matching source file",
        retired: [],
        line: 3,
        metadata: { kind: "module", role: "derived", zone: "core", references: [] },
      },
    ],
    termOrder: [{ term: "alpha", line: 5, detail: "Place alpha before orphan." }],
  };
  const withTermsKeys = gate(withTermsFile, withTermsFile.config).findings.map((f) => f.debtKey);
  expect(withTermsKeys).toContain(`R3:term-module:${module}:missing-owner`);
  expect(withTermsKeys).toContain("R3:term-home:orphan:0");
  expect(withTermsKeys).toContain("R3:term-order:alpha:5");
});

