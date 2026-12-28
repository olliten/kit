import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import { narrowCohesion } from "../../src/core/readings/narrow-cohesion.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const GOD_STRUCT_FILES: Readonly<Record<string, string>> = {
  "src/core/primitives/app-state.ts": [
    "export interface AppState {",
    "  readonly reader: { readonly page: number };",
    "  readonly onboarding: { readonly step: number };",
    "  readonly sharedCount: number;",
    "}",
    "export type OpaqueToken = string & { readonly __brand: 'tok' };",
    "",
  ].join("\n"),
};

function narrowKeys(files: Readonly<Record<string, string>>, config?: Partial<KitConfig>): string[] {
  const snapshot = sourceFixture({ ...GOD_STRUCT_FILES, ...files }, config);
  return narrowCohesion(snapshot).map((item) => item.debtKey);
}

test("disjoint field accesses on a shared god-struct separate under narrow cohesion while overlapping fields stay connected", () => {
  const splitFile = "src/shell/readings/disjoint-fields.ts";
  const overlapFile = "src/shell/readings/overlap-fields.ts";
  const opaqueFile = "src/shell/readings/opaque-type.ts";
  const returnEnvelopeFile = "src/shell/readings/return-envelope.ts";
  const found = narrowKeys({
    [splitFile]: [
      'import type { AppState } from "../../core/primitives/app-state.js";',
      "export function readPage(state: AppState): number { return state.reader.page; }",
      "export function readStep(state: AppState): number { return state.onboarding.step; }",
      "",
    ].join("\n"),
    [overlapFile]: [
      'import type { AppState } from "../../core/primitives/app-state.js";',
      "export function readCount(state: AppState): number { return state.sharedCount; }",
      "export function doubleCount(state: AppState): number { return state.sharedCount * 2; }",
      "",
    ].join("\n"),
    [opaqueFile]: [
      'import type { OpaqueToken } from "../../core/primitives/app-state.js";',
      "export function wrap(t: OpaqueToken): string { return String(t); }",
      "export function same(a: OpaqueToken, b: OpaqueToken): boolean { return a === b; }",
      "",
    ].join("\n"),
    [returnEnvelopeFile]: [
      'import type { OpaqueToken } from "../../core/primitives/app-state.js";',
      "export function makeAlpha(): OpaqueToken { return 'a' as OpaqueToken; }",
      "export function makeBeta(): OpaqueToken { return 'b' as OpaqueToken; }",
      "",
    ].join("\n"),
  });
  expect(found).toEqual([
    `R4:narrow-cohesion:${splitFile}:readPage`,
    `R4:narrow-cohesion:${splitFile}:readStep`,
    `R4:narrow-cohesion:${returnEnvelopeFile}:makeAlpha`,
    `R4:narrow-cohesion:${returnEnvelopeFile}:makeBeta`,
  ]);
});

test("bootstrap, entry, and test co-imports do not glue unrelated exports while ordinary module co-imports still connect", () => {
  const bootOnly = "src/shell/readings/boot-glued.ts";
  const testOnly = "src/shell/readings/test-glued.ts";
  const normalCo = "src/shell/readings/normal-glued.ts";
  const nsBoot = "src/shell/readings/ns-boot.ts";
  const nsNormal = "src/shell/readings/ns-normal.ts";
  const found = narrowKeys(
    {
      [bootOnly]: [
        "export function alpha(): number { return 1; }",
        "export function beta(): number { return 2; }",
        "",
      ].join("\n"),
      [testOnly]: [
        "export function first(): number { return 1; }",
        "export function second(): number { return 2; }",
        "",
      ].join("\n"),
      [normalCo]: [
        "export function gamma(): number { return 3; }",
        "export function delta(): number { return 4; }",
        "",
      ].join("\n"),
      [nsBoot]: [
        "export function one(): number { return 1; }",
        "export function two(): number { return 2; }",
        "export const nsBoot = { one, two } as const;",
        "",
      ].join("\n"),
      [nsNormal]: [
        "export function three(): number { return 3; }",
        "export function four(): number { return 4; }",
        "export const nsNormal = { three, four } as const;",
        "",
      ].join("\n"),
      "src/index.ts": [
        'import { alpha, beta } from "./shell/readings/boot-glued.js";',
        'import { nsBoot } from "./shell/readings/ns-boot.js";',
        "export const total = alpha() + beta() + nsBoot.one() + nsBoot.two();",
        "",
      ].join("\n"),
      "oracle/feature/test-glued.test.ts": [
        'import { first, second } from "../../src/shell/readings/test-glued.js";',
        "export const check = (): number => first() + second();",
        "",
      ].join("\n"),
      "src/shell/readings/consumer.ts": [
        'import { gamma, delta } from "./normal-glued.js";',
        'import { nsNormal } from "./ns-normal.js";',
        "export const sum = (): number => gamma() + delta() + nsNormal.three() + nsNormal.four();",
        "",
      ].join("\n"),
    },
    { srcRoot: ["src", "oracle"], bootstraps: ["src/index.ts"], entries: ["src/index.ts"] },
  );
  expect(found).toEqual([
    `R4:narrow-cohesion:${bootOnly}:alpha`,
    `R4:narrow-cohesion:${bootOnly}:beta`,
    `R4:narrow-cohesion:${nsBoot}:one`,
    `R4:narrow-cohesion:${nsBoot}:two`,
    `R4:narrow-cohesion:${testOnly}:first`,
    `R4:narrow-cohesion:${testOnly}:second`,
  ]);
});

test("narrow-cohesion skips parts already reported by disconnected-exports and gates on cohesion.narrow", () => {
  const alreadyDisconnected = "src/core/readings/already.ts";
  const godFile = "src/shell/readings/god.ts";
  const files = {
    ...GOD_STRUCT_FILES,
    [alreadyDisconnected]: "export function a(): number { return 1; }\nexport function b(): number { return 2; }\n",
    [godFile]: [
      'import type { AppState } from "../../core/primitives/app-state.js";',
      "export function readPage(state: AppState): number { return state.reader.page; }",
      "export function readStep(state: AppState): number { return state.onboarding.step; }",
      "",
    ].join("\n"),
  };
  const offSnap = sourceFixture(files);
  expect(
    gate(offSnap, offSnap.config).findings.filter((f) => f.debtKey.startsWith("R4:narrow-cohesion:")),
  ).toEqual([]);
  const onSnap = sourceFixture(files, { cohesion: { narrow: true } });
  expect(
    gate(onSnap, onSnap.config).findings
      .filter((f) => f.debtKey.startsWith("R4:narrow-cohesion:"))
      .map((f) => f.debtKey),
  ).toEqual([
    `R4:narrow-cohesion:${godFile}:readPage`,
    `R4:narrow-cohesion:${godFile}:readStep`,
  ]);

  expect(ADOPTABLE_SCOPES).toContain("narrow-cohesion");
  expect(scopeOf(`R4:narrow-cohesion:${godFile}:readPage`, DEFAULT_CONFIG)).toBe("narrow-cohesion");
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("narrow-cohesion");
  expect(enforcedScopes({ ...DEFAULT_CONFIG, cohesion: { narrow: true } })).toContain("narrow-cohesion");

  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { narrow: true }\n```"),
  );
  expect(parsed.cohesion?.narrow).toBe(true);
  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig('```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { narrow: 1 }\n```'),
    ),
  ).toThrow(/cohesion\.narrow/);
});
