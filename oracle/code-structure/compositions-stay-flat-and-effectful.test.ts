import { expect, test } from "vitest";
import { capabilityCheck } from "../../src/core/compositions/capability-check.js";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import { compositionDiscipline } from "../../src/core/readings/composition-discipline.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const BASE_CONFIG: Partial<KitConfig> = {
  adapters: [
    {
      module: "substrate/adapters/clock-port",
      export: "readClock",
      capability: "host.clock",
      kind: "external",
      zones: ["substrate"],
    },
    {
      module: "shell/adapters/dom-port",
      export: "renderView",
      capability: "ui.dom",
      kind: "external",
      zones: ["shell"],
    },
    {
      module: "core/compositions/write-producer",
      export: "produceWrite",
      capability: "cell.produce",
      kind: "produce",
      zones: ["core"],
    },
  ],
};

const SHARED_FILES: Readonly<Record<string, string>> = {
  "src/core/primitives/write-description.ts":
    "export interface WriteDescription { readonly key: string; readonly value: number; }\n",
  "src/core/readings/format-label.ts":
    "export function formatLabel(name: string): string { return name.trim(); }\n",
  "src/substrate/adapters/clock-port.ts":
    "export function readClock(): number { return 1; }\n",
  "src/shell/adapters/dom-port.ts":
    "export function renderView(text: string): string { return text; }\n",
  "src/core/compositions/write-producer.ts":
    'import type { WriteDescription } from "../primitives/write-description.js";\nexport function produceWrite(key: string, value: number): WriteDescription { return { key, value }; }\n',
};

function disciplineKeys(
  files: Readonly<Record<string, string>>,
  config: Partial<KitConfig> = BASE_CONFIG,
) {
  const snapshot = sourceFixture({ ...SHARED_FILES, ...files }, config);
  const { requirements } = capabilityCheck(snapshot);
  return compositionDiscipline(snapshot, requirements);
}

test("same-zone composition-to-composition edges trigger R2:composition-edge while composition-to-reading and cross-zone edges pass", () => {
  const found = disciplineKeys({
    "src/substrate/compositions/leaf.ts":
      'import { readClock } from "../adapters/clock-port.js";\nexport function leaf(): number { return readClock(); }\n',
    "src/substrate/compositions/parent.ts":
      'import { leaf } from "./leaf.js";\nexport function parent(): number { return leaf() + 1; }\n',
    "src/shell/compositions/ok-shell.ts":
      'import { formatLabel } from "../../core/readings/format-label.js";\nimport { renderView } from "../adapters/dom-port.js";\nexport function okShell(name: string): string { return renderView(formatLabel(name)); }\n',
  });
  expect(found.map((item) => item.debtKey)).toEqual([
    "R2:composition-edge:src/substrate/compositions/parent.ts:src/substrate/compositions/leaf.ts",
  ]);
  expect(found[0]?.category).toBe("legacy-debt");
  expect(found[0]?.status).toBe("violation");
  expect(found[0]?.blocking).toBe(true);
});

test("pure compositions holding no authority trigger R1:pure-composition while adapter-backed and registered produce compositions pass", () => {
  const found = disciplineKeys({
    "src/core/compositions/pure-only.ts":
      'import { formatLabel } from "../readings/format-label.js";\nexport function pureOnly(name: string): string { return formatLabel(name); }\n',
    "src/substrate/compositions/adapter-backed.ts":
      'import { readClock } from "../adapters/clock-port.js";\nexport function adapterBacked(): number { return readClock(); }\n',
  });
  expect(found.map((item) => item.debtKey)).toEqual([
    "R1:pure-composition:src/core/compositions/pure-only.ts",
  ]);
  expect(found[0]?.category).toBe("legacy-debt");
});

test("shell modules invoking a registered produce adapter trigger R1:shell-producer while core and substrate callers pass", () => {
  const found = disciplineKeys(
    {
      "src/shell/compositions/shell-caller.ts":
        'import { produceWrite } from "../../core/compositions/write-producer.js";\nexport const shellCall = () => produceWrite("a", 1);\n',
      "src/legacy-ui/legacy-caller.ts":
        'import { produceWrite } from "../core/compositions/write-producer.js";\nexport const legacyCall = () => produceWrite("b", 2);\n',
      "src/core/compositions/core-caller.ts":
        'import { produceWrite } from "./write-producer.js";\nexport const coreCall = () => produceWrite("c", 3);\n',
      "src/substrate/compositions/substrate-caller.ts":
        'import { produceWrite } from "../../core/compositions/write-producer.js";\nexport const substrateCall = () => produceWrite("d", 4);\n',
    },
    {
      ...BASE_CONFIG,
      legacyZones: [{ root: "src/legacy-ui", zone: "shell" }],
    },
  );
  expect(found.map((item) => item.debtKey)).toEqual([
    "R1:shell-producer:src/legacy-ui/legacy-caller.ts:cell.produce",
    "R1:shell-producer:src/shell/compositions/shell-caller.ts:cell.produce",
  ]);
  expect(found.every((item) => item.category === "legacy-debt")).toBe(true);
});

test("oracle compositions under oracleRoot are exempt from all composition discipline checks", () => {
  const found = disciplineKeys(
    {
      "oracle/shell/compositions/helper-a.ts":
        'import { produceWrite } from "../../../src/core/compositions/write-producer.js";\nexport const helperA = () => produceWrite("x", 1);\n',
      "oracle/shell/compositions/helper-b.ts":
        'import { helperA } from "./helper-a.js";\nexport const helperB = () => helperA();\n',
      "oracle/core/compositions/pure-helper.ts":
        "export const pureHelper = (n: number): number => n + 1;\n",
    },
    {
      ...BASE_CONFIG,
      srcRoot: ["src", "oracle"],
      adapters: [
        {
          module: "src/substrate/adapters/clock-port",
          export: "readClock",
          capability: "host.clock",
          kind: "external",
          zones: ["substrate"],
        },
        {
          module: "src/shell/adapters/dom-port",
          export: "renderView",
          capability: "ui.dom",
          kind: "external",
          zones: ["shell"],
        },
        {
          module: "src/core/compositions/write-producer",
          export: "produceWrite",
          capability: "cell.produce",
          kind: "produce",
          zones: ["core"],
        },
      ],
    },
  );
  expect(found).toEqual([]);
});

test("compositions: {mode: strict} parses, gates composition discipline in gate, and adopts once under strict-compositions", () => {
  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\ncompositions: {mode: strict}\n```\n"),
  );
  expect(parsed.compositions).toEqual({ mode: "strict" });
  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\ncompositions: {mode: loose}\n```\n"),
    ),
  ).toThrow(/compositions\.mode/);
  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\ncompositions: {modes: strict}\n```\n"),
    ),
  ).toThrow(/compositions\.modes is not a key Kit reads\./);

  const files = {
    ...SHARED_FILES,
    "src/core/compositions/pure-only.ts":
      'import { formatLabel } from "../readings/format-label.js";\nexport function pureOnly(name: string): string { return formatLabel(name); }\n',
  };
  const offSnap = sourceFixture(files, BASE_CONFIG);
  expect(gate(offSnap, offSnap.config).findings.filter((item) => item.debtKey.startsWith("R1:pure-composition:"))).toEqual([]);
  const onSnap = sourceFixture(files, { ...BASE_CONFIG, compositions: { mode: "strict" } });
  expect(
    gate(onSnap, onSnap.config)
      .findings.filter((item) => item.debtKey.startsWith("R1:pure-composition:"))
      .map((item) => item.debtKey),
  ).toEqual(["R1:pure-composition:src/core/compositions/pure-only.ts"]);

  expect(ADOPTABLE_SCOPES).toContain("strict-compositions");
  expect(ADOPTABLE_SCOPES).toContain("pure-composition-helpers");
  expect(scopeOf("R2:composition-edge:a:b", parsed)).toBe("strict-compositions");
  expect(scopeOf("R1:pure-composition:a", parsed)).toBe("strict-compositions");
  expect(scopeOf("R1:shell-producer:a:cap", parsed)).toBe("strict-compositions");
  expect(scopeOf("R1:pure-helper-in-composition:a:helper", parsed)).toBe("pure-composition-helpers");
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("strict-compositions");
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("pure-composition-helpers");
  expect(enforcedScopes(parsed)).toContain("strict-compositions");
  expect(enforcedScopes(parsed)).toContain("pure-composition-helpers");
});

test("private pure functions inside an effectful composition trigger R1:pure-helper-in-composition while effectful and state-mutating helpers pass", () => {
  const file = "src/substrate/compositions/mixed-comp.ts";
  const found = disciplineKeys({
    [file]: [
      'import { formatLabel } from "../../core/readings/format-label.js";',
      'import { readClock } from "../adapters/clock-port.js";',
      "const seen = new Set<number>();",
      "function pureHelper(name: string): string { return formatLabel(name); }",
      "function effectHelper(): number { return readClock(); }",
      "function transitiveEffect(): number { return effectHelper() + 1; }",
      "function recordSeen(n: number): void { seen.add(n); }",
      "export function run(name: string): string {",
      "  const t = transitiveEffect();",
      "  recordSeen(t);",
      "  return `${pureHelper(name)}:${t}`;",
      "}",
      "",
    ].join("\n"),
  });
  expect(found.map((item) => item.debtKey)).toEqual([
    `R1:pure-helper-in-composition:${file}:pureHelper`,
  ]);
  expect(found[0]?.category).toBe("legacy-debt");
});
