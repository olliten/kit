import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import { entryReach } from "../../src/core/readings/entry-reach.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const baseSpec = {
  "spec/terms.md": [
    "# Terms",
    "- **math** — arithmetic helpers.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: []",
    "- **leaf** — transitive helper module.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: []",
    "- **engine** — namespace object module.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: []",
    "- **barrel** — re-export module.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: []",
    "- **unused** — unreached whole module.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: []",
    "- **planned** — target module.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: []",
    "- **shape** — pure type module.",
    "  - Role: fact",
    "  - Zone: core",
    "  - Of: []",
    "",
  ].join("\n"),
  "spec/app.md": [
    "# App",
    "App promises.",
    "## Core",
    "- Math works. · {#math-works}",
    "  - Implementation: {{math}}",
    "- Leaf works. · {#leaf-works}",
    "  - Implementation: {{leaf}}",
    "- Engine works. · {#engine-works}",
    "  - Implementation: {{engine}}",
    "- Barrel works. · {#barrel-works}",
    "  - Implementation: {{barrel}}",
    "- Unused works. · {#unused-works}",
    "  - Implementation: {{unused}}",
    "- Planned works. · {#planned-works}",
    "  - State: target",
    "  - Implementation: {{planned}}",
    "- Shape exists. · {#shape-exists}",
    "  - Implementation: {{shape}}",
    "",
  ].join("\n"),
};

function findingsOf(files: Readonly<Record<string, string>>, config: Partial<KitConfig> = {}) {
  const snapshot = sourceFixture({ ...baseSpec, ...files }, { entries: ["src/index.ts"], ...config });
  return entryReach(snapshot).map((item) => [item.debtKey, item.category] as const);
}

test("exports called directly or transitively from entries pass while test-only exports fail as legacy-debt", () => {
  const files = {
    "src/index.ts": [
      'import { add } from "./core/readings/math.js";',
      "export const out = add(1, 2);",
      "",
    ].join("\n"),
    "src/core/readings/math.ts": [
      'import { double } from "./leaf.js";',
      "function helper(n: number): number { return double(n); }",
      "export function add(a: number, b: number): number { return helper(a) + b; }",
      "export function testOnly(n: number): number { return n + 1; }",
      "",
    ].join("\n"),
    "src/core/readings/leaf.ts": [
      "export function double(n: number): number { return n * 2; }",
      "export function deadLeaf(): number { return 0; }",
      "",
    ].join("\n"),
    "oracle/code-structure/math.test.ts": [
      'import { testOnly } from "../../src/core/readings/math.js";',
      "export const check = testOnly(1);",
      "",
    ].join("\n"),
  };
  expect(findingsOf(files)).toEqual([
    ["R1:unreachable-export:src/core/readings/leaf.ts:deadLeaf", "legacy-debt"],
    ["R1:unreachable-export:src/core/readings/math.ts:testOnly", "legacy-debt"],
  ]);
});

test("namespace object property access and destructuring reach only used members while opaque use reaches all", () => {
  const engineFile = [
    'import { double } from "./leaf.js";',
    "function used(n: number): number { return double(n); }",
    "function unused(): number { return 0; }",
    "export const engine = { used, unused };",
    "",
  ].join("\n");
  const leafFile = [
    "export function double(n: number): number { return n * 2; }",
    "",
  ].join("\n");

  expect(
    findingsOf({
      "src/index.ts": 'import { engine } from "./core/readings/engine.js";\nexport const out = engine.used(2);\n',
      "src/core/readings/engine.ts": engineFile,
      "src/core/readings/leaf.ts": leafFile,
    }),
  ).toEqual([["R1:unreachable-export:src/core/readings/engine.ts:engine.unused", "legacy-debt"]]);

  expect(
    findingsOf({
      "src/index.ts": [
        'import { engine } from "./core/readings/engine.js";',
        "export function run(): number {",
        "  const { used } = engine;",
        "  return used(2);",
        "}",
        "",
      ].join("\n"),
      "src/core/readings/engine.ts": engineFile,
      "src/core/readings/leaf.ts": leafFile,
    }),
  ).toEqual([["R1:unreachable-export:src/core/readings/engine.ts:engine.unused", "legacy-debt"]]);

  expect(
    findingsOf({
      "src/index.ts": [
        'import { engine } from "./core/readings/engine.js";',
        "const { used } = engine;",
        "export const out = used(2);",
        "",
      ].join("\n"),
      "src/core/readings/engine.ts": engineFile,
      "src/core/readings/leaf.ts": leafFile,
    }),
  ).toEqual([["R1:unreachable-export:src/core/readings/engine.ts:engine.unused", "legacy-debt"]]);

  expect(
    findingsOf({
      "src/index.ts": [
        'import { engine } from "./core/readings/engine.js";',
        "function inspect(target: unknown): unknown { return target; }",
        "export const out = inspect(engine);",
        "",
      ].join("\n"),
      "src/core/readings/engine.ts": engineFile,
      "src/core/readings/leaf.ts": leafFile,
    }),
  ).toEqual([]);

  expect(
    findingsOf({
      "src/index.ts": [
        'import { engine } from "./core/readings/engine.js";',
        'export const key: "used" | "unused" = "used";',
        "export const out = engine[key](2);",
        "",
      ].join("\n"),
      "src/core/readings/engine.ts": engineFile,
      "src/core/readings/leaf.ts": leafFile,
    }),
  ).toEqual([]);

  expect(
    findingsOf({
      "src/index.ts": [
        'import { engine } from "./core/readings/engine.js";',
        "export const out = { ...engine };",
        "",
      ].join("\n"),
      "src/core/readings/engine.ts": engineFile,
      "src/core/readings/leaf.ts": leafFile,
    }),
  ).toEqual([]);
});

test("type-only exports, re-exports, entry files, and target or pending modules are exempt", () => {
  const files = {
    "src/core/readings/math.ts": [
      'import { used } from "./barrel.js";',
      'import type { Shape } from "../primitives/shape.js";',
      "export const entryOut = used();",
      "export function entryOnly(): number { return 1; }",
      "export type LocalShape = Shape;",
      "",
    ].join("\n"),
    "src/core/readings/barrel.ts": [
      'export { used, dead } from "./leaf.js";',
      "",
    ].join("\n"),
    "src/core/readings/leaf.ts": [
      "export interface LeafType { readonly id: string; }",
      "export type LeafAlias = number;",
      "export function used(): number { return 1; }",
      "export function dead(): number { return 2; }",
      "",
    ].join("\n"),
    "src/core/primitives/shape.ts": "export interface Shape { readonly id: string; }\n",
    "src/core/readings/planned.ts": "export function planned(): number { return 3; }\n",
    "src/core/readings/unused.ts": "export function pendingFn(): number { return 4; }\n",
  };
  expect(
    findingsOf(files, {
      entries: ["src/core/readings/math.ts"],
      pending: [{ claim: "spec/app.md:unused-works", reason: "awaiting wiring" }],
    }),
  ).toEqual([["R1:unreachable-export:src/core/readings/leaf.ts:dead", "legacy-debt"]]);
});

test("unreachable whole modules emit only unreachable-module and not duplicate per-export findings", () => {
  const files = {
    "src/index.ts": 'import { double } from "./core/readings/leaf.js";\nexport const out = double(1);\n',
    "src/core/readings/leaf.ts": "export function double(n: number): number { return n * 2; }\n",
    "src/core/readings/unused.ts": [
      "export function alpha(): number { return 1; }",
      "export function beta(): number { return 2; }",
      "",
    ].join("\n"),
  };
  expect(findingsOf(files)).toEqual([
    ["R1:unreachable-module:src/core/readings/unused.ts", "placed-violation"],
  ]);
});

test("namespace imports, default exports, star re-exports, side-effect imports, and dynamic imports propagate reach", () => {
  expect(
    findingsOf({
      "src/index.ts": [
        'import * as math from "./core/readings/math.js";',
        'import defFn from "./core/readings/leaf.js";',
        'import "./core/readings/engine.js";',
        'export async function load() { return import("./core/readings/barrel.js"); }',
        "export const out = math.used() + defFn();",
        "",
      ].join("\n"),
      "src/core/readings/math.ts": [
        "export function used(): number { return 1; }",
        "export function unused(): number { return 2; }",
        "",
      ].join("\n"),
      "src/core/readings/leaf.ts": [
        "export default function main(): number { return 3; }",
        "",
      ].join("\n"),
      "src/core/readings/engine.ts": [
        "export function sideA(): number { return 4; }",
        "export function sideB(): number { return 5; }",
        "",
      ].join("\n"),
      "src/core/readings/barrel.ts": [
        "export function dyn(): number { return 6; }",
        "",
      ].join("\n"),
    }),
  ).toEqual([["R1:unreachable-export:src/core/readings/math.ts:unused", "legacy-debt"]]);

  expect(
    findingsOf({
      "src/index.ts": [
        'import * as math from "./core/readings/math.js";',
        'import { fromStar } from "./core/readings/barrel.js";',
        'import { engine } from "./core/readings/engine.js";',
        "function keep(value: unknown): unknown { return value; }",
        "const { run: exec } = engine;",
        "export const out = [keep(math), fromStar(), exec(3)];",
        "",
      ].join("\n"),
      "src/core/readings/math.ts": [
        "export function alpha(): number { return 1; }",
        "export function beta(): number { return 2; }",
        "",
      ].join("\n"),
      "src/core/readings/barrel.ts": 'export * from "./leaf.js";\n',
      "src/core/readings/leaf.ts": [
        "export function fromStar(): number { return 3; }",
        "export function viaStar(): number { return 4; }",
        "export function impl(n: number): number { return n + 1; }",
        "",
      ].join("\n"),
      "src/core/readings/engine.ts": [
        'import { impl } from "./leaf.js";',
        "function stop(): number { return 0; }",
        "export const engine = { run: impl, stop: stop };",
        "",
      ].join("\n"),
    }),
  ).toEqual([["R1:unreachable-export:src/core/readings/engine.ts:engine.stop", "legacy-debt"]]);
});

test("gate preserves legacy-debt on unreachable exports and placed-violation on unreachable modules, and scope-adoption gates unreachable-exports on entries", () => {
  const snapshot = sourceFixture(
    {
      ...baseSpec,
      "src/index.ts": 'import { double } from "./core/readings/leaf.js";\nexport const out = double(1);\n',
      "src/core/readings/leaf.ts":
        "export function double(n: number): number { return n * 2; }\nexport function dead(): number { return 0; }\n",
      "src/core/readings/unused.ts": "export function idle(): number { return 1; }\n",
    },
    { entries: ["src/index.ts"] },
  );
  const gated = gate(snapshot, snapshot.config)
    .findings.filter(
      (item) =>
        item.debtKey.startsWith("R1:unreachable-export:") ||
        item.debtKey.startsWith("R1:unreachable-module:"),
    )
    .map((item) => [item.debtKey, item.category] as const);
  expect(gated).toEqual([
    ["R1:unreachable-export:src/core/readings/leaf.ts:dead", "legacy-debt"],
    ["R1:unreachable-module:src/core/readings/unused.ts", "placed-violation"],
  ]);
  expect(ADOPTABLE_SCOPES).toContain("unreachable-exports");
  expect(scopeOf("R1:unreachable-export:src/core/readings/leaf.ts:dead", DEFAULT_CONFIG)).toBe(
    "unreachable-exports",
  );
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("unreachable-exports");
  expect(enforcedScopes({ ...DEFAULT_CONFIG, entries: ["src/index.ts"] })).toContain(
    "unreachable-exports",
  );
});
