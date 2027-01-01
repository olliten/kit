import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { parseAtBoundary } from "../../src/core/readings/parse-at-boundary.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const FIXTURE: Readonly<Record<string, string>> = {
  "src/core/primitives/domain.ts": [
    "export interface Item { readonly id: string; }",
    "export function primHelper(raw: Readonly<Record<string, unknown>>): unknown { return raw['id']; }",
    "",
  ].join("\n"),
  "src/core/readings/decoder.ts": [
    'import type { Item } from "../primitives/domain.js";',
    "export function decodeItem(raw: unknown): Item | null {",
    '  return typeof raw === "object" && raw !== null && "id" in raw && typeof raw.id === "string" ? { id: raw.id } : null;',
    "}",
    "export function serialize(payload: unknown): string { return JSON.stringify(payload); }",
    "export function lookup<T>(table: Readonly<Record<string, T>>, key: string): T | undefined { return table[key]; }",
    "export function isItem(raw: unknown): raw is Item {",
    '  return typeof raw === "object" && raw !== null && "id" in raw && typeof raw.id === "string";',
    "}",
    "export function parseJsonRaw(raw: string): unknown { return JSON.parse(raw); }",
    "export function parseJsonObj(raw: string): Readonly<Record<string, unknown>> | null { return raw ? {} : null; }",
    "export function readField(row: Readonly<Record<string, unknown>>, key: string): string { return String(row[key]); }",
    "export function isBag(value: unknown): value is Readonly<Record<string, unknown>> {",
    '  return typeof value === "object" && value !== null && !Array.isArray(value);',
    "}",
    "",
  ].join("\n"),
  "src/shell/readings/shell-json.ts": [
    "export function shellBag(raw: Readonly<Record<string, unknown>>): unknown { return raw['x']; }",
    "",
  ].join("\n"),
};

test("parseAtBoundary flags exported core readings returning unknown/Record<string, unknown> or taking Record<string, unknown> while allowing decoders, serializers, generics, primitives, and shell", () => {
  const snap = sourceFixture(FIXTURE, { cohesion: { parseAtBoundary: true } });
  const findings = parseAtBoundary(snap);
  expect(findings.map((item) => item.debtKey)).toEqual([
    "R1:unparsed-core-edge:src/core/readings/decoder.ts:isBag",
    "R1:unparsed-core-edge:src/core/readings/decoder.ts:parseJsonObj",
    "R1:unparsed-core-edge:src/core/readings/decoder.ts:parseJsonRaw",
    "R1:unparsed-core-edge:src/core/readings/decoder.ts:readField",
  ]);
  expect(findings[1]?.fix).toContain("returns Record<string, unknown>");
  expect(findings[2]?.fix).toContain("returns unknown");
  expect(findings[3]?.fix).toContain("accepts Record<string, unknown>");
});

test("gate enforces parse-at-boundary only when cohesion.parseAtBoundary is true, validates config, and registers scope", () => {
  const offSnap = sourceFixture(FIXTURE);
  expect(
    gate(offSnap, offSnap.config).findings.filter((f) => f.debtKey.startsWith("R1:unparsed-core-edge:")),
  ).toEqual([]);

  const onSnap = sourceFixture(FIXTURE, { cohesion: { parseAtBoundary: true } });
  expect(
    gate(onSnap, onSnap.config).findings
      .filter((f) => f.debtKey.startsWith("R1:unparsed-core-edge:"))
      .map((f) => f.debtKey),
  ).toEqual([
    "R1:unparsed-core-edge:src/core/readings/decoder.ts:isBag",
    "R1:unparsed-core-edge:src/core/readings/decoder.ts:parseJsonObj",
    "R1:unparsed-core-edge:src/core/readings/decoder.ts:parseJsonRaw",
    "R1:unparsed-core-edge:src/core/readings/decoder.ts:readField",
  ]);

  expect(ADOPTABLE_SCOPES).toContain("parse-at-boundary");
  expect(scopeOf("R1:unparsed-core-edge:src/core/readings/decoder.ts:parseJsonRaw", DEFAULT_CONFIG)).toBe(
    "parse-at-boundary",
  );
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("parse-at-boundary");
  expect(enforcedScopes({ ...DEFAULT_CONFIG, cohesion: { parseAtBoundary: true } })).toContain(
    "parse-at-boundary",
  );

  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { parseAtBoundary: true }\n```"),
  );
  expect(parsed.cohesion?.parseAtBoundary).toBe(true);

  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { parseAtBoundary: 1 }\n```"),
    ),
  ).toThrow(/cohesion\.parseAtBoundary/);
});
