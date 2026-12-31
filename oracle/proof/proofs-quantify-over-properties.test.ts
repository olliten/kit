import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import { propertyProofs } from "../../src/core/readings/property-proofs.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const fcStub = {
  "node_modules/fast-check/index.d.ts": [
    "export declare function assert(prop: unknown, params?: { numRuns?: number }): void;",
    "export declare function property(...args: unknown[]): unknown;",
    "export declare function integer(): unknown;",
    "export declare function constant<T>(v: T): unknown;",
    "export declare function constantFrom<T>(...values: T[]): unknown;",
    "declare const fc: { assert: typeof assert; property: typeof property; integer: typeof integer; constant: typeof constant; constantFrom: typeof constantFrom };",
    "export default fc;",
    "",
  ].join("\n"),
  "node_modules/vitest/index.d.ts": [
    "export declare function it(title: string, fn: () => void): void;",
    "export declare function test(title: string, fn: () => void): void;",
    "",
  ].join("\n"),
};

function exampleKeys(files: Readonly<Record<string, string>>, config: Partial<KitConfig> = {}): string[] {
  const snapshot = sourceFixture({ ...fcStub, ...files }, { srcRoot: ["oracle", "src"], ...config });
  return gate(snapshot, snapshot.config)
    .findings.filter((item) => item.debtKey.startsWith("R4:example-test:"))
    .map((item) => item.debtKey);
}

test("config parses proofs.mode as property and rejects unsupported values", () => {
  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots:\n  src: src/\n  spec: spec/\n  oracle: oracle/\nproofs:\n  mode: property\n```\n"),
  );
  expect(parsed.proofs).toEqual({ mode: "property" });
  expect(enforcedScopes(parsed)).toContain("property-proofs");
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("property-proofs");
  expect(ADOPTABLE_SCOPES).toContain("property-proofs");
  expect(scopeOf("R4:example-test:oracle/app/foo.test.ts:bar", parsed)).toBe("property-proofs");
  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots:\n  src: src/\n  spec: spec/\n  oracle: oracle/\nproofs:\n  mode: example\n```\n"),
    ),
  ).toThrow(/proofs\.mode/);
});

test("flags example-only, constant-only, unused-arbitrary, and single-run tests while accepting real properties", () => {
  const path = "oracle/app/works.test.ts";
  const files = {
    [path]: [
      'import fc from "fast-check";',
      'import { it } from "vitest";',
      "const ROSTER = [1, 2] as const;",
      "const checkValue = (x: unknown): boolean => x !== undefined;",
      'it("example only", () => { const x = 1; void x; });',
      'it("constant gaming", () => { fc.assert(fc.property(fc.constant(1), (x) => x === 1)); });',
      'it("single constantFrom", () => { fc.assert(fc.property(fc.constantFrom(1), (x) => x === 1)); });',
      'it("single run", () => { fc.assert(fc.property(fc.integer(), (x) => x === x), { numRuns: 1 }); });',
      'it("omitted param", () => { fc.assert(fc.property(fc.integer(), () => true)); });',
      'it("unused second param", () => { fc.assert(fc.property(fc.integer(), fc.integer(), (a, _b) => a === a)); });',
      'it("void discard", () => { fc.assert(fc.property(fc.integer(), (x) => { void x; return true; })); });',
      'it("shadowed param", () => { fc.assert(fc.property(fc.integer(), (x) => { const inner = (x: number) => x + 1; return inner(1) === 2; })); });',
      'it("real property", () => { fc.assert(fc.property(fc.integer(), (x) => x === x)); });',
      'it("table property", () => { fc.assert(fc.property(fc.constantFrom(...ROSTER), (x) => ({ x }).x === x)); });',
      'it("rest property", () => { fc.assert(fc.property(fc.integer(), fc.integer(), (...args) => args.length === 2)); });',
      'it("fn ref property", () => { fc.assert(fc.property(fc.integer(), checkValue)); });',
      "",
    ].join("\n"),
  };
  expect(exampleKeys(files)).toEqual([]);
  expect(exampleKeys(files, { proofs: { mode: "property" } })).toEqual([
    `R4:example-test:${path}:constant%20gaming`,
    `R4:example-test:${path}:example%20only`,
    `R4:example-test:${path}:omitted%20param`,
    `R4:example-test:${path}:shadowed%20param`,
    `R4:example-test:${path}:single%20constantFrom`,
    `R4:example-test:${path}:single%20run`,
    `R4:example-test:${path}:unused%20second%20param`,
    `R4:example-test:${path}:void%20discard`,
  ]);
});

test("exempts tests that reach a browser-driving adapter", () => {
  const browserTest = "oracle/app/journey.test.ts";
  const snapshot = sourceFixture(
    {
      ...fcStub,
      "src/substrate/adapters/browser.ts": "export const browser = { open(): void {} };\n",
      [browserTest]: [
        'import { it } from "vitest";',
        'import { browser } from "../../src/substrate/adapters/browser.js";',
        'it("opens page", () => { browser.open(); });',
        "",
      ].join("\n"),
    },
    {
      srcRoot: ["oracle", "src"],
      proofs: { mode: "property" },
      adapters: [
        {
          module: "src/substrate/adapters/browser",
          export: "browser",
          capability: "browser-driving",
          kind: "external",
          zones: ["substrate"],
        },
      ],
    },
  );
  expect(propertyProofs(snapshot)).toEqual([]);
});
