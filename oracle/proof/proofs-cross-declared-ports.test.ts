import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import type { Runs } from "../../src/core/primitives/runs.js";
import type { Snapshot } from "../../src/core/primitives/snapshot.js";
import { branchGovernance } from "../../src/core/readings/branch-governance.js";
import { excerptCohesion } from "../../src/core/readings/excerpt-cohesion.js";
import { functionGovernance } from "../../src/core/readings/function-governance.js";
import { handoverCheck } from "../../src/core/readings/handover-check.js";
import { portBoundary } from "../../src/core/readings/port-boundary.js";
import { enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { projectSnapshot } from "../core/readings/project-snapshot.js";

function makeSnapshot(ports?: readonly string[]): Snapshot {
  const base = projectSnapshot({
    files: [
      "src/core/readings/internal.ts",
      "src/ports/server.ts",
      "oracle/helpers/scenario.ts",
      "oracle/auth/logs-in.test.ts",
    ],
    ambientFiles: [],
    imports: [
      { file: "oracle/auth/logs-in.test.ts", specifier: "../../src/ports/server.js", target: "src/ports/server.ts", typeOnly: false },
      { file: "oracle/auth/logs-in.test.ts", specifier: "../helpers/scenario.js", target: "oracle/helpers/scenario.ts", typeOnly: false },
      { file: "oracle/auth/logs-in.test.ts", specifier: "../../src/core/readings/internal.js", target: "src/core/readings/internal.ts", typeOnly: false },
      { file: "oracle/helpers/scenario.ts", specifier: "../../src/core/readings/internal.js", target: "src/core/readings/internal.ts", typeOnly: true },
      { file: "src/ports/server.ts", specifier: "../core/readings/internal.js", target: "src/core/readings/internal.ts", typeOnly: false },
    ],
  });
  return {
    ...base,
    config: {
      ...base.config,
      srcRoot: ["src", "oracle"],
      ...(ports === undefined ? {} : { proofs: { ports } }),
    },
    files: [
      { path: "src/core/readings/internal.ts", type: "source" },
      { path: "src/ports/server.ts", type: "source" },
      { path: "oracle/helpers/scenario.ts", type: "source" },
      { path: "oracle/auth/logs-in.test.ts", type: "test" },
    ],
    claims: [{ file: "spec/auth.md", anchor: "logs-in", line: 1, terms: [] }],
  };
}

test("proofs.ports validates exact relative paths and registers port-boundary scope", () => {
  const cfg = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots:\n  src: src\n  spec: spec\n  oracle: oracle\nproofs:\n  ports:\n    - src/ports/server.ts\n    - src/ports/client.ts\n```"),
  );
  expect(cfg.proofs?.ports).toEqual(["src/ports/client.ts", "src/ports/server.ts"]);
  expect(enforcedScopes(cfg)).toContain("port-boundary");
  expect(scopeOf("R4:port-boundary:oracle/auth/logs-in.test.ts:src/core/readings/internal.ts", cfg)).toBe("port-boundary");

  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots:\n  src: src\n  spec: spec\n  oracle: oracle\nproofs:\n  ports: []\n```"),
    ),
  ).toThrow(/proofs\.ports/);
});

test("portBoundary allows declared ports and oracle helpers while flagging direct internal src imports", () => {
  expect(portBoundary(makeSnapshot())).toEqual([]);

  const snap = makeSnapshot(["src/ports/server.ts"]);
  const findings = portBoundary(snap);
  expect(findings.map((f) => f.debtKey)).toEqual([
    "R4:port-boundary:oracle/auth/logs-in.test.ts:src/core/readings/internal.ts",
    "R4:port-boundary:oracle/helpers/scenario.ts:src/core/readings/internal.ts",
  ]);
  expect(findings.every((f) => f.category === "legacy-debt")).toBe(true);

  const oraclePortSnap = makeSnapshot(["src/ports/server.ts", "oracle/helpers/scenario.ts"]);
  expect(portBoundary(oraclePortSnap).map((f) => f.debtKey)).toEqual([
    "R4:port-boundary:oracle/auth/logs-in.test.ts:src/core/readings/internal.ts",
  ]);

  const gated = gate(snap, snap.config);
  expect(gated.findings.some((f) => f.debtKey === "R4:port-boundary:oracle/auth/logs-in.test.ts:src/core/readings/internal.ts")).toBe(true);
});

test("declared proofs.ports are exempt from handover, excerpt cohesion, function governance, and branch governance", () => {
  const portPath = "oracle/substrate/compositions/server-port.ts";
  const base = projectSnapshot({
    files: [portPath, "oracle/auth/logs-in.test.ts", "oracle/auth/logs-out.test.ts"],
    ambientFiles: [],
    functions: [
      { file: portPath, id: "openPort", name: "openPort", line: 1, lines: 1, holder: null },
      { file: portPath, id: "helperA", name: "helperA", line: 4, lines: 1, holder: null },
      { file: portPath, id: "helperB", name: "helperB", line: 5, lines: 1, holder: null },
      { file: portPath, id: "unusedHelper", name: "unusedHelper", line: 6, lines: 1, holder: null },
    ],
    imports: [
      {
        file: "oracle/auth/logs-in.test.ts",
        specifier: "../substrate/compositions/server-port.js",
        target: portPath,
        typeOnly: false,
        namedImports: ["openPort"],
      },
    ],
    exports: [
      {
        file: portPath,
        name: "openPort",
        declarationFile: portPath,
        explicit: true,
        any: false,
        unknown: false,
        primitive: false,
        union: false,
        satisfies: null,
        resultType: null,
        value: true,
        acceptsBehaviour: true,
      },
    ],
  });
  const makeSnap = (declared: boolean): Snapshot => ({
    ...base,
    config: {
      ...base.config,
      srcRoot: ["src", "oracle"],
      proofs: {
        branches: true,
        attribution: "runtime",
        ...(declared ? { ports: [portPath] } : {}),
      },
    },
    files: [
      { path: portPath, type: "source" },
      { path: "oracle/auth/logs-in.test.ts", type: "test" },
      { path: "oracle/auth/logs-out.test.ts", type: "test" },
    ],
    claims: [
      { file: "spec/auth.md", anchor: "logs-in", line: 1, terms: [] },
      { file: "spec/auth.md", anchor: "logs-out", line: 2, terms: [] },
    ],
  });
  const runs: Runs = {
    tests: {
      "oracle/auth/logs-in.test.ts": { [portPath]: ["helperA@4"] },
      "oracle/auth/logs-out.test.ts": { [portPath]: ["helperB@5"] },
    },
    branches: {
      "oracle/auth/logs-in.test.ts": { [portPath]: { hit: ["2:0:0"], missed: ["2:0:1"] } },
      "oracle/auth/logs-out.test.ts": { [portPath]: { hit: ["2:0:0"], missed: ["2:0:1"] } },
    },
    contexts: {
      "oracle/auth/logs-in.test.ts": { complete: true, runtime: "rt", loaded: ["oracle/auth/logs-in.test.ts", portPath] },
      "oracle/auth/logs-out.test.ts": { complete: true, runtime: "rt", loaded: ["oracle/auth/logs-out.test.ts", portPath] },
    },
  };

  const withoutPort = makeSnap(false);
  expect(handoverCheck(withoutPort).length).toBeGreaterThan(0);
  expect(excerptCohesion(withoutPort, runs).length).toBeGreaterThan(0);
  expect(functionGovernance(withoutPort, runs).length).toBeGreaterThan(0);
  expect(branchGovernance(withoutPort, runs).length).toBeGreaterThan(0);

  const withPort = makeSnap(true);
  expect(handoverCheck(withPort)).toEqual([]);
  expect(excerptCohesion(withPort, runs)).toEqual([]);
  expect(functionGovernance(withPort, runs)).toEqual([]);
  expect(branchGovernance(withPort, runs)).toEqual([]);
});
