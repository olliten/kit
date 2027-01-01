import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { duplicateHelpers } from "../../src/core/readings/duplicate-helpers.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const FIXTURE: Readonly<Record<string, string>> = {
  "src/core/readings/alpha.ts": [
    "function isObj(v: unknown): v is Readonly<Record<string, unknown>> {",
    '  return typeof v === "object" && v !== null && !Array.isArray(v);',
    "}",
    "const trivialGet = (x: { readonly id: string }): string => x.id;",
    "export function readA(input: unknown): boolean { return isObj(input) && trivialGet({ id: 'a' }).length > 0; }",
    "",
  ].join("\n"),
  "src/core/readings/beta.ts": [
    "function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {",
    '  return typeof value === "object" && value !== null && !Array.isArray(value);',
    "}",
    "const otherGet = (row: { readonly id: string }): string => row.id;",
    "export function readB(raw: unknown): boolean { return isRecord(raw) && otherGet({ id: 'b' }).length > 0; }",
    "",
  ].join("\n"),
};

test("duplicateHelpers flags alpha-normalized structured duplicate helpers across files while exempting trivial accessors", () => {
  const snap = sourceFixture(FIXTURE, { cohesion: { duplicateHelpers: true } });
  const findings = duplicateHelpers(snap);
  expect(findings.map((item) => item.debtKey)).toEqual([
    "R4:duplicate-helper:src/core/readings/alpha.ts:isObj",
    "R4:duplicate-helper:src/core/readings/beta.ts:isRecord",
  ]);
  expect(findings[0]?.fix).toContain("src/core/readings/beta.ts (isRecord)");
  expect(findings[1]?.fix).toContain("src/core/readings/alpha.ts (isObj)");
});

test("gate enforces duplicate-helper only when cohesion.duplicateHelpers is true, validates config, and registers scope", () => {
  const offSnap = sourceFixture(FIXTURE);
  expect(
    gate(offSnap, offSnap.config).findings.filter((f) => f.debtKey.startsWith("R4:duplicate-helper:")),
  ).toEqual([]);

  const onSnap = sourceFixture(FIXTURE, { cohesion: { duplicateHelpers: true } });
  expect(
    gate(onSnap, onSnap.config).findings
      .filter((f) => f.debtKey.startsWith("R4:duplicate-helper:"))
      .map((f) => f.debtKey),
  ).toEqual([
    "R4:duplicate-helper:src/core/readings/alpha.ts:isObj",
    "R4:duplicate-helper:src/core/readings/beta.ts:isRecord",
  ]);

  expect(ADOPTABLE_SCOPES).toContain("duplicate-helpers");
  expect(scopeOf("R4:duplicate-helper:src/core/readings/alpha.ts:isObj", DEFAULT_CONFIG)).toBe(
    "duplicate-helpers",
  );
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("duplicate-helpers");
  expect(enforcedScopes({ ...DEFAULT_CONFIG, cohesion: { duplicateHelpers: true } })).toContain(
    "duplicate-helpers",
  );

  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { duplicateHelpers: true }\n```"),
  );
  expect(parsed.cohesion?.duplicateHelpers).toBe(true);

  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig('```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { duplicateHelpers: "no" }\n```'),
    ),
  ).toThrow(/cohesion\.duplicateHelpers/);
});
