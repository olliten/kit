import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { configIssues } from "../../src/core/readings/config-schema.js";
import { parameterGovernance } from "../../src/core/readings/parameter-governance.js";
import { enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

test("proofs.parameters configures schema, kitConfig, and undocumented-parameter scope adoption", () => {
  const configText = "```yaml\nroots:\n  src: src\n  spec: spec\n  oracle: oracle\nproofs:\n  parameters: true\n```\n";
  const declared = kitConfig(configText);
  expect(configIssues(declared)).toEqual([]);
  const config = configuredKit(DEFAULT_CONFIG, declared);
  expect(config.proofs?.parameters).toBe(true);
  expect(enforcedScopes(config)).toContain("undocumented-parameter");
  expect(scopeOf("R4:undocumented-parameter:src/core/primitives/limits.ts:MAX_RETRIES", config)).toBe(
    "undocumented-parameter",
  );

  const disabled = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: {src: src, spec: spec, oracle: oracle}\nproofs: {parameters: false}\n```"),
  );
  expect(enforcedScopes(disabled)).not.toContain("undocumented-parameter");

  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig('```yaml\nroots: {src: src, spec: spec, oracle: oracle}\nproofs: {parameters: "yes"}\n```'),
    ),
  ).toThrow("Declare proofs.parameters as true or false.");
});

test("documented primitives parameters pass via literal, separator, and SI/IEC unit equivalences", () => {
  const snapshot = sourceFixture(
    {
      "src/core/primitives/limits.ts": [
        "export const TRIVIAL_ZERO = 0;",
        "export const TRIVIAL_ONE = 1;",
        "export const TRIVIAL_NEG_ONE = -1;",
        "export const TRIVIAL_TWO = 2;",
        "const PRIVATE_NUMBER = 9999;",
        "export const MAX_RETRIES = 7;",
        "export const MIN_SCORE = -15;",
        "export const SCALE_FACTOR = 0.75;",
        "export const BATCH_LIMIT = 1_000;",
        "export const QUEUE_CAP = 25000;",
        "export const WINDOW_MIN = 300;",
        "export const WINDOW_MAX = 500;",
        "export const DEBOUNCE_MS = 250;",
        "export const IDLE_TIMEOUT_MS = 30_000;",
        "export const SESSION_TTL_MS = 5 * 60 * 1000;",
        "export const BACKOFF_MS = [1500, 7_200_000, 604_800_000] as const;",
        "export const GENERIC_DELAY = 10_000;",
        "export const CACHE_TTL_SEC = 45;",
        "export const REFRESH_INTERVAL_SEC = 300;",
        "export const TOKEN_LIFETIME_SEC = 7200;",
        "export const ARCHIVE_RETENTION_SEC = 259200;",
        "export const LIMITS = {",
        "  minHeaderBytes: 512,",
        "  decimalChunkBytes: 4_000,",
        "  binaryChunkBytes: 4_096,",
        "  decimalUploadBytes: 2_000_000,",
        "  binaryUploadBytes: 2 * 1024 * 1024,",
        "} as const;",
        "export function helper(): number { return PRIVATE_NUMBER; }",
        "",
      ].join("\n"),
      "src/core/readings/internal.ts": [
        "export const READING_MAGIC = 424242;",
        "",
      ].join("\n"),
      "oracle/core/primitives/fixture-limits.ts": [
        "export const TEST_HARNESS_LIMIT = 777777;",
        "",
      ].join("\n"),
      "spec/limits.md": [
        "# Limits",
        "",
        "System thresholds are explicit.",
        "",
        "- Retries up to 7 times, minimum score -15, scale factor 0.75, batch size 1,000, queue cap 25_000, window 300-500. · {#core-limits}",
        "- Timing uses 250ms debounce, 30s idle timeout, 5 min session TTL, 1.5s / 2 hours / 7 days backoff, and 10 seconds generic delay. · {#time-limits}",
        "- Secondary timers use 45s cache TTL, 5m refresh, 2h token lifetime, and 3 days archive retention. · {#sec-limits}",
        "- Sizes use 512 B header, 4 KB decimal chunk, 4 KiB binary chunk, 2 MB decimal upload, and 2 MiB binary upload. · {#byte-limits}",
        "",
      ].join("\n"),
    },
    {
      srcRoot: ["src", "oracle"],
      proofs: { parameters: true },
    },
  );

  expect(parameterGovernance(snapshot)).toEqual([]);
});

test("undocumented primitives parameters emit R4:undocumented-parameter and ignore non-topic files and false matches", () => {
  const snapshot = sourceFixture(
    {
      "src/core/primitives/thresholds.ts": [
        "export const SHORT_COUNT = 30;",
        "export const TIMEOUT_MS = 5000;",
        "export const MAX_BYTES = 60_000;",
        "export const SCHEDULE = [12, 34] as const;",
        "export const BUDGET = { soft: 80, hard: 120 } as const;",
        "export const TERMS_ONLY = 888;",
        "export const README_ONLY = 777;",
        "export const LEGACY_ONLY = 666;",
        "",
      ].join("\n"),
      "spec/budget.md": [
        "# Budget",
        "",
        "Prose mentions nearby values without documenting every constant.",
        "",
        "- Uses 300 items, 130 checks, 30.5 ratio, 5 retries, 1 min timeout, schedule first step 12, and soft cap 80. · {#budget-rules}",
        "",
      ].join("\n"),
      "spec/terms.md": "# Terms\n\n- **cap** — mentions 888.\n",
      "spec/README.md": "Overview mentions 777.\n",
      "spec/legacy.md": "Legacy doc mentions 666.\n",
    },
    {
      srcRoot: "src",
      legacyAreas: ["spec/legacy.md"],
      proofs: { parameters: true },
    },
  );

  const findings = parameterGovernance(snapshot);
  expect(findings.map((item) => item.debtKey)).toEqual([
    "R4:undocumented-parameter:src/core/primitives/thresholds.ts:BUDGET.hard",
    "R4:undocumented-parameter:src/core/primitives/thresholds.ts:LEGACY_ONLY",
    "R4:undocumented-parameter:src/core/primitives/thresholds.ts:MAX_BYTES",
    "R4:undocumented-parameter:src/core/primitives/thresholds.ts:README_ONLY",
    "R4:undocumented-parameter:src/core/primitives/thresholds.ts:SCHEDULE[1]",
    "R4:undocumented-parameter:src/core/primitives/thresholds.ts:SHORT_COUNT",
    "R4:undocumented-parameter:src/core/primitives/thresholds.ts:TERMS_ONLY",
    "R4:undocumented-parameter:src/core/primitives/thresholds.ts:TIMEOUT_MS",
  ]);
  for (const item of findings) {
    expect(item.category).toBe("legacy-debt");
    expect(item.status).toBe("violation");
    expect(item.blocking).toBe(true);
    expect(item.limit).toBe("");
  }

  const gated = gate(snapshot, snapshot.config);
  expect(gated.findings.filter((item) => item.debtKey.startsWith("R4:undocumented-parameter:")).length).toBe(
    findings.length,
  );

  const disabledSnapshot = { ...snapshot, config: { ...snapshot.config, proofs: { parameters: false } } };
  expect(parameterGovernance(disabledSnapshot)).toEqual([]);
  expect(
    gate(disabledSnapshot, disabledSnapshot.config).findings.filter((item) =>
      item.debtKey.startsWith("R4:undocumented-parameter:"),
    ),
  ).toEqual([]);
});
