import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { discriminatedStates } from "../../src/core/readings/discriminated-states.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const FIXTURE: Readonly<Record<string, string>> = {
  "src/core/primitives/state.ts": [
    "export interface DragBag {",
    '  readonly phase: "idle" | "dragging" | "edge-back";',
    "  readonly lastX?: number;",
    "  readonly targetId: string | null;",
    "  readonly sharedNote?: string;",
    "}",
    "export type CleanDrag =",
    '  | { readonly phase: "idle" }',
    '  | { readonly phase: "dragging"; readonly targetId: string }',
    '  | { readonly phase: "edge-back"; readonly lastX: number };',
    "",
  ].join("\n"),
  "src/core/readings/consumer.ts": [
    'import type { CleanDrag, DragBag } from "../primitives/state.js";',
    "export function readBag(bag: DragBag): string {",
    '  const note = bag.sharedNote ?? "";',
    '  if (bag.phase === "edge-back") return `${note}:${bag.lastX ?? 0}`;',
    '  switch (bag.phase) {',
    '    case "dragging": return `${note}:${bag.targetId ?? ""}`;',
    "    default: return note;",
    "  }",
    "}",
    "export function readClean(drag: CleanDrag): string {",
    '  if (drag.phase === "edge-back") return String(drag.lastX);',
    '  if (drag.phase === "dragging") return drag.targetId;',
    '  return "";',
    "}",
    "",
  ].join("\n"),
};

test("discriminatedStates flags variant-only optional/nullable fields on flat tagged bags while ignoring shared optional fields and real unions", () => {
  const snap = sourceFixture(FIXTURE, { cohesion: { discriminatedStates: true } });
  const findings = discriminatedStates(snap);
  expect(findings.map((item) => item.debtKey)).toEqual([
    "R4:flat-tagged-bag:src/core/primitives/state.ts:DragBag.lastX",
    "R4:flat-tagged-bag:src/core/primitives/state.ts:DragBag.targetId",
  ]);
  expect(findings[0]?.fix).toContain('"edge-back"');
  expect(findings[1]?.fix).toContain('"dragging"');
});

test("gate enforces flat-tagged-bag only when cohesion.discriminatedStates is true, validates config, and registers scope", () => {
  const offSnap = sourceFixture(FIXTURE);
  expect(
    gate(offSnap, offSnap.config).findings.filter((f) => f.debtKey.startsWith("R4:flat-tagged-bag:")),
  ).toEqual([]);

  const onSnap = sourceFixture(FIXTURE, { cohesion: { discriminatedStates: true } });
  expect(
    gate(onSnap, onSnap.config).findings
      .filter((f) => f.debtKey.startsWith("R4:flat-tagged-bag:"))
      .map((f) => f.debtKey),
  ).toEqual([
    "R4:flat-tagged-bag:src/core/primitives/state.ts:DragBag.lastX",
    "R4:flat-tagged-bag:src/core/primitives/state.ts:DragBag.targetId",
  ]);

  expect(ADOPTABLE_SCOPES).toContain("discriminated-states");
  expect(scopeOf("R4:flat-tagged-bag:src/core/primitives/state.ts:DragBag.lastX", DEFAULT_CONFIG)).toBe(
    "discriminated-states",
  );
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("discriminated-states");
  expect(enforcedScopes({ ...DEFAULT_CONFIG, cohesion: { discriminatedStates: true } })).toContain(
    "discriminated-states",
  );

  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { discriminatedStates: true }\n```"),
  );
  expect(parsed.cohesion?.discriminatedStates).toBe(true);

  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { discriminatedStates: 0 }\n```"),
    ),
  ).toThrow(/cohesion\.discriminatedStates/);
});
