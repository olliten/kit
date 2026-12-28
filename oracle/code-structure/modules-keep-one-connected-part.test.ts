import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { moduleCohesion } from "../../src/core/readings/module-cohesion.js";
import { ADOPTABLE_SCOPES, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const twoClaimSpec = {
  "spec/terms.md": [
    "# Terms",
    "- **shared-type** — shared domain type.",
    "  - Role: fact",
    "  - Zone: core",
    "  - Of: []",
    "- **mixed** — multi-claim reading.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: {{shared-type}}",
    "- **single** — single-claim reading.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: []",
    "- **roster** — primitive roster.",
    "  - Role: fact",
    "  - Zone: core",
    "  - Of: []",
    "",
  ].join("\n"),
  "spec/app.md": [
    "# App",
    "App promises.",
    "## Core",
    "- Claim one. · {#claim-one}",
    "  - Implementation: {{mixed}}, {{single}}, {{roster}}, {{shared-type}}",
    "- Claim two. · {#claim-two}",
    "  - Implementation: {{mixed}}, {{roster}}",
    "",
  ].join("\n"),
};

function cohesionKeys(files: Readonly<Record<string, string>>): string[] {
  const snapshot = sourceFixture({ ...twoClaimSpec, ...files });
  return gate(snapshot, snapshot.config)
    .findings.filter((item) => item.debtKey.startsWith("R4:disconnected-exports:"))
    .map((item) => item.debtKey);
}

test("multi-claim reading with disconnected exports reports each part and ignores namespace facade objects", () => {
  const path = "src/core/readings/mixed.ts";
  const found = cohesionKeys({
    [path]: [
      "export function alpha(): number { return 1; }",
      "export function beta(): number { return 2; }",
      "export const mixed = { alpha, beta } as const;",
      "",
    ].join("\n"),
  });
  expect(found).toEqual([
    `R4:disconnected-exports:${path}:alpha`,
    `R4:disconnected-exports:${path}:beta`,
  ]);
});

test("exports connected by internal helpers, shared project types, or a co-importer stay one part", () => {
  const path = "src/core/readings/mixed.ts";
  expect(
    cohesionKeys({
      [path]: [
        "const base = 10;",
        "export function alpha(): number { return base + 1; }",
        "export function beta(): number { return base + 2; }",
        "",
      ].join("\n"),
    }),
  ).toEqual([]);
  expect(
    cohesionKeys({
      "src/core/primitives/shared-type.ts": "export interface SharedType { readonly n: number; }\n",
      [path]: [
        'import type { SharedType } from "../primitives/shared-type.js";',
        "export function make(): SharedType { return { n: 1 }; }",
        "export function read(value: SharedType): number { return value.n; }",
        "",
      ].join("\n"),
    }),
  ).toEqual([]);
  expect(
    cohesionKeys({
      [path]: [
        "export function alpha(): number { return 1; }",
        "export function beta(): number { return 2; }",
        "",
      ].join("\n"),
      "src/core/compositions/caller.ts": 'import { alpha, beta } from "../readings/mixed.js";\nexport const sum = alpha() + beta();\n',
    }),
  ).toEqual([]);
});

test("single-claim readings report disconnected parts while primitives stay exempt, and adoptable scope classifies them", () => {
  const snapshot = sourceFixture({
    ...twoClaimSpec,
    "src/core/readings/single.ts": "export function a(): number { return 1; }\nexport function b(): number { return 2; }\n",
    "src/core/primitives/roster.ts": "export const A = 1;\nexport const B = 2;\n",
  });
  expect(moduleCohesion(snapshot).map((item) => item.debtKey)).toEqual([
    "R4:disconnected-exports:src/core/readings/single.ts:a",
    "R4:disconnected-exports:src/core/readings/single.ts:b",
  ]);
  expect(ADOPTABLE_SCOPES).toContain("disconnected-exports");
  expect(scopeOf("R4:disconnected-exports:src/core/readings/mixed.ts:alpha", DEFAULT_CONFIG)).toBe(
    "disconnected-exports",
  );
});

test("cohesion looks through pure namespace objects and import * as member uses", () => {
  const path = "src/core/readings/mixed.ts";
  expect(
    cohesionKeys({
      [path]: [
        "function alpha(): number { return 1; }",
        "function beta(): number { return 2; }",
        "export const mixed = { alpha, beta } as const;",
        "",
      ].join("\n"),
    }),
  ).toEqual([
    `R4:disconnected-exports:${path}:alpha`,
    `R4:disconnected-exports:${path}:beta`,
  ]);

  expect(
    cohesionKeys({
      [path]: [
        "function alpha(): number { return 1; }",
        "function beta(): number { return 2; }",
        "export const mixed = { alpha, beta } as const;",
        "",
      ].join("\n"),
      "src/core/compositions/caller.ts":
        'import { mixed } from "../readings/mixed.js";\nexport const sum = mixed.alpha() + mixed.beta();\n',
    }),
  ).toEqual([]);

  expect(
    cohesionKeys({
      [path]: [
        "export function alpha(): number { return 1; }",
        "export function beta(): number { return 2; }",
        "",
      ].join("\n"),
      "src/core/compositions/caller.ts":
        'import * as mixed from "../readings/mixed.js";\nexport const sum = mixed.alpha() + mixed.beta();\n',
    }),
  ).toEqual([]);
});
