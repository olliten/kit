import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { readingForwarders } from "../../src/core/readings/reading-forwarders.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const FIXTURE: Readonly<Record<string, string>> = {
  "src/core/primitives/types.ts": "export interface Tag { readonly id: string; }\nexport const UNIT = 1;\n",
  "src/core/readings/origin.ts": [
    "export function compute(x: number, y: number): number { return x + y; }",
    "export function format(label: string, ...parts: readonly string[]): string { return `${label}:${parts.join(',')}`; }",
    "export function notify(msg: string): void { void msg; }",
    "export const origin = { compute, format } as const;",
    "",
  ].join("\n"),
  "src/core/readings/hub.ts": [
    'import type { Tag } from "../primitives/types.js";',
    'import { UNIT } from "../primitives/types.js";',
    'import { compute, format, notify, origin } from "./origin.js";',
    'import * as originStar from "./origin.js";',
    'export type { Tag } from "../primitives/types.js";',
    'export { UNIT } from "../primitives/types.js";',
    'export { compute as reexportedCompute } from "./origin.js";',
    "export const aliased = compute;",
    "export const nsAliased = origin.compute;",
    "export const starAliased = originStar.compute;",
    "export function wrappedBlock(a: number, b: number): number { return compute(a, b); }",
    "export const wrappedArrow = (label: string, ...parts: readonly string[]): string => format(label, ...parts);",
    "export function wrappedVoid(msg: string): void { notify(msg); }",
    "export const hub = { format } as const;",
    "export function partialApplied(a: number): number { return compute(a, UNIT); }",
    "export function withDefault(a: number, b = 0): number { return compute(a, b); }",
    "export function projected(tag: Tag): number { return compute(tag.id.length, UNIT); }",
    "export function ownWork(a: number): number { return compute(a, a) + 1; }",
    "",
  ].join("\n"),
  "src/core/compositions/wire.ts": [
    'export { compute } from "../readings/origin.js";',
    'import { compute as c } from "../readings/origin.js";',
    "export function forwardInComposition(a: number, b: number): number { return c(a, b); }",
    "",
  ].join("\n"),
};

test("placed readings forwarding non-primitive runtime values trigger R4:reading-forwarder while types, primitives, real logic, and compositions pass", () => {
  const snap = sourceFixture(FIXTURE, { cohesion: { readingForwarders: true } });
  const findings = readingForwarders(snap);
  expect(findings.map((item) => item.debtKey)).toEqual([
    "R4:reading-forwarder:src/core/readings/hub.ts:aliased",
    "R4:reading-forwarder:src/core/readings/hub.ts:hub.format",
    "R4:reading-forwarder:src/core/readings/hub.ts:nsAliased",
    "R4:reading-forwarder:src/core/readings/hub.ts:reexportedCompute",
    "R4:reading-forwarder:src/core/readings/hub.ts:starAliased",
    "R4:reading-forwarder:src/core/readings/hub.ts:wrappedArrow",
    "R4:reading-forwarder:src/core/readings/hub.ts:wrappedBlock",
    "R4:reading-forwarder:src/core/readings/hub.ts:wrappedVoid",
  ]);
  expect(findings.find((item) => item.debtKey.endsWith(":wrappedBlock"))?.fix).toContain(
    "single-call pass-through wrapper",
  );
  expect(findings.find((item) => item.debtKey.endsWith(":reexportedCompute"))?.fix).toContain(
    "only re-exports",
  );
});

test("gate enforces reading-forwarder only when cohesion.readingForwarders is true, validates boolean config, and registers reading-forwarders scope", () => {
  const offSnap = sourceFixture(FIXTURE);
  expect(
    gate(offSnap, offSnap.config).findings.filter((f) => f.debtKey.startsWith("R4:reading-forwarder:")),
  ).toEqual([]);

  const onSnap = sourceFixture(FIXTURE, { cohesion: { readingForwarders: true } });
  expect(
    gate(onSnap, onSnap.config).findings
      .filter((f) => f.debtKey.startsWith("R4:reading-forwarder:"))
      .map((f) => f.debtKey),
  ).toContain("R4:reading-forwarder:src/core/readings/hub.ts:reexportedCompute");

  expect(ADOPTABLE_SCOPES).toContain("reading-forwarders");
  expect(scopeOf("R4:reading-forwarder:src/core/readings/hub.ts:aliased", DEFAULT_CONFIG)).toBe(
    "reading-forwarders",
  );
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("reading-forwarders");
  expect(enforcedScopes({ ...DEFAULT_CONFIG, cohesion: { readingForwarders: true } })).toContain(
    "reading-forwarders",
  );

  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { readingForwarders: true }\n```"),
  );
  expect(parsed.cohesion?.readingForwarders).toBe(true);

  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig('```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { readingForwarders: "yes" }\n```'),
    ),
  ).toThrow(/cohesion\.readingForwarders/);
});
