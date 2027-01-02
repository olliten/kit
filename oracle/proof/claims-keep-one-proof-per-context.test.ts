import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import type { Snapshot } from "../../src/core/primitives/snapshot.js";
import { configIssues } from "../../src/core/readings/config-schema.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { singleProof } from "../../src/core/readings/single-proof.js";
import { projectSnapshot } from "../core/readings/project-snapshot.js";

function makeSnapshot(options: {
  readonly singleProof?: boolean;
  readonly files: readonly { readonly path: string; readonly type: "source" | "test" }[];
  readonly claims?: Snapshot["claims"];
  readonly imports?: readonly { readonly from: string; readonly to: string }[];
  readonly verify?: KitConfig["verify"];
}): Snapshot {
  const base = projectSnapshot({
    files: options.files.map((file) => file.path),
    ambientFiles: [],
    imports: [],
  });
  return {
    ...base,
    config: {
      ...base.config,
      ...(options.singleProof === undefined ? {} : { proofs: { singleProof: options.singleProof } }),
      ...(options.verify === undefined ? {} : { verify: options.verify }),
    },
    files: options.files,
    imports: options.imports ?? [],
    ...(options.claims === undefined ? {} : { claims: options.claims }),
  };
}

test("proofs.singleProof validates boolean config and registers single-proof adoptable scope", () => {
  const rawEnabled = kitConfig("```yaml\nroots:\n  src: src\n  spec: spec\n  oracle: oracle\nproofs:\n  singleProof: true\n```");
  expect(configIssues(rawEnabled)).toEqual([]);
  const enabled = configuredKit(DEFAULT_CONFIG, rawEnabled);
  expect(enabled.proofs?.singleProof).toBe(true);
  expect(ADOPTABLE_SCOPES).toContain("single-proof");
  expect(enforcedScopes(enabled)).toContain("single-proof");
  expect(scopeOf("R3:claim-variant:oracle/state/one-frame.extra.test.ts:one-frame", enabled)).toBe("single-proof");

  const disabled = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots:\n  src: src\n  spec: spec\n  oracle: oracle\nproofs:\n  singleProof: false\n```"),
  );
  expect(disabled.proofs?.singleProof).toBe(false);
  expect(enforcedScopes(disabled)).not.toContain("single-proof");

  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots:\n  src: src\n  spec: spec\n  oracle: oracle\nproofs:\n  singleProof: yes\n```"),
    ),
  ).toThrow("Declare proofs.singleProof as true or false.");
});

test("singleProof flags extra claim proofs in the same context and prefers the canonical file", () => {
  const files = [
    { path: "src/core/readings/frame.ts", type: "source" as const },
    { path: "oracle/helper.test.ts", type: "test" as const },
    { path: "oracle/state/unknown.test.ts", type: "test" as const },
    { path: "oracle/state/one-frame.beta.test.ts", type: "test" as const },
    { path: "oracle/state/one-frame.test.ts", type: "test" as const },
    { path: "oracle/state/one-frame.alpha.test.ts", type: "test" as const },
    { path: "oracle/state/two-variants.zeta.test.ts", type: "test" as const },
    { path: "oracle/state/two-variants.alpha.test.ts", type: "test" as const },
  ];
  const claims = [
    { file: "spec/state.md", anchor: "one-frame", line: 1, terms: [] },
    { file: "spec/state.md", anchor: "two-variants", line: 2, terms: [] },
  ];

  expect(singleProof(makeSnapshot({ files, claims }))).toEqual([]);
  expect(singleProof(makeSnapshot({ singleProof: false, files, claims }))).toEqual([]);
  expect(singleProof(makeSnapshot({ singleProof: true, files }))).toEqual([]);

  const snap = makeSnapshot({ singleProof: true, files, claims });
  const findings = singleProof(snap);
  expect(findings.map((item) => item.debtKey)).toEqual([
    "R3:claim-variant:oracle/state/one-frame.alpha.test.ts:one-frame",
    "R3:claim-variant:oracle/state/one-frame.beta.test.ts:one-frame",
    "R3:claim-variant:oracle/state/two-variants.zeta.test.ts:two-variants",
  ]);
  expect(findings.every((item) => item.category === "legacy-debt" && item.status === "violation" && item.blocking)).toBe(true);
  expect(findings[0]?.fix).toContain("oracle/state/one-frame.test.ts");
  expect(findings[0]?.fix).toContain("the default runtime context");
  expect(findings[2]?.fix).toContain("oracle/state/two-variants.alpha.test.ts");

  const gated = gate(snap, snap.config);
  expect(gated.findings.filter((item) => item.debtKey.startsWith("R3:claim-variant:")).map((item) => item.debtKey)).toEqual(
    findings.map((item) => item.debtKey),
  );
});

test("singleProof allows one proof per distinct verify.tests runtime context and flags duplicates within a context", () => {
  const verify: KitConfig["verify"] = {
    checks: [],
    tests: [
      {
        id: "browser",
        command: "vitest run {tests}",
        under: ["oracle"],
        reaching: ["oracle/shell/browser-port"],
        contexts: ["browser"],
      },
      {
        id: "unit",
        command: "vitest run {tests}",
        under: ["oracle"],
      },
    ],
  };
  const claims = [{ file: "spec/state.md", anchor: "one-frame", line: 1, terms: [] }];

  const onePerContext = makeSnapshot({
    singleProof: true,
    verify,
    claims,
    files: [
      { path: "oracle/shell/browser-port.ts", type: "source" },
      { path: "oracle/state/one-frame.test.ts", type: "test" },
      { path: "oracle/state/one-frame.browser-host.test.ts", type: "test" },
    ],
    imports: [{ from: "oracle/state/one-frame.browser-host.test.ts", to: "oracle/shell/browser-port.ts" }],
  });
  expect(singleProof(onePerContext)).toEqual([]);

  const duplicateInBrowser = makeSnapshot({
    singleProof: true,
    verify,
    claims,
    files: [
      { path: "oracle/shell/browser-port.ts", type: "source" },
      { path: "oracle/state/one-frame.test.ts", type: "test" },
      { path: "oracle/state/one-frame.browser-a.test.ts", type: "test" },
      { path: "oracle/state/one-frame.browser-b.test.ts", type: "test" },
    ],
    imports: [
      { from: "oracle/state/one-frame.browser-a.test.ts", to: "oracle/shell/browser-port.ts" },
      { from: "oracle/state/one-frame.browser-b.test.ts", to: "oracle/shell/browser-port.ts" },
    ],
  });
  const findings = singleProof(duplicateInBrowser);
  expect(findings.map((item) => item.debtKey)).toEqual([
    "R3:claim-variant:oracle/state/one-frame.browser-b.test.ts:one-frame",
  ]);
  expect(findings[0]?.fix).toContain("runtime context [browser]");
  expect(findings[0]?.fix).toContain("oracle/state/one-frame.browser-a.test.ts");
});
