import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { shellStringProtocols } from "../../src/core/readings/shell-string-protocols.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const FIXTURE: Readonly<Record<string, string>> = {
  "src/shell/readings/view.ts": [
    "export function actionAttr(id: string): string { return `run-menu:${id}`; }",
    "export function makeSingleCodec(id: string): string { return `local-only:${id}`; }",
    'export function parseSingleCodec(v: string): boolean { return v.startsWith("local-only:"); }',
    "",
  ].join("\n"),
  "src/shell/readings/input.ts": [
    "export function parseAction(raw: string): string {",
    '  if (raw.startsWith("run-menu:")) return raw.slice("run-menu:".length);',
    '  if (raw.startsWith("core-tag:")) return raw.slice("core-tag:".length);',
    '  if (raw.startsWith("https:")) return raw;',
    "  return raw;",
    "}",
    "",
  ].join("\n"),
  "src/core/readings/core-builder.ts": [
    "export function makeCoreTag(id: string): string { return `core-tag:${id}`; }",
    "export function makeCoreOnly(id: string): string { return `core-only:${id}`; }",
    "",
  ].join("\n"),
  "src/core/readings/core-parser.ts": [
    'export function parseCoreOnly(raw: string): boolean { return raw.startsWith("core-only:"); }',
    "",
  ].join("\n"),
};

test("shell-string-protocol flags leaked shell/core protocols involving shell while ignoring single-file codecs and core-only protocols", () => {
  const snap = sourceFixture(FIXTURE, { cohesion: { shellStringProtocols: true } });
  const findings = shellStringProtocols(snap);
  expect(findings.map((item) => item.debtKey)).toEqual([
    "R4:shell-string-protocol:src/shell/readings/input.ts:core-tag:",
    "R4:shell-string-protocol:src/shell/readings/input.ts:run-menu:",
  ]);
  expect(findings[0]?.fix).toContain("src/core/readings/core-builder.ts");
});

test("gate enforces shell-string-protocol only when cohesion.shellStringProtocols is true, validates boolean config, and registers scope", () => {
  const offSnap = sourceFixture(FIXTURE);
  expect(
    gate(offSnap, offSnap.config).findings.filter((f) => f.debtKey.startsWith("R4:shell-string-protocol:")),
  ).toEqual([]);

  const onSnap = sourceFixture(FIXTURE, { cohesion: { shellStringProtocols: true } });
  expect(
    gate(onSnap, onSnap.config).findings
      .filter((f) => f.debtKey.startsWith("R4:shell-string-protocol:"))
      .map((f) => f.debtKey),
  ).toEqual([
    "R4:shell-string-protocol:src/shell/readings/input.ts:core-tag:",
    "R4:shell-string-protocol:src/shell/readings/input.ts:run-menu:",
  ]);

  expect(ADOPTABLE_SCOPES).toContain("shell-string-protocols");
  expect(scopeOf("R4:shell-string-protocol:src/shell/readings/input.ts:run-menu:", DEFAULT_CONFIG)).toBe(
    "shell-string-protocols",
  );
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("shell-string-protocols");
  expect(enforcedScopes({ ...DEFAULT_CONFIG, cohesion: { shellStringProtocols: true } })).toContain(
    "shell-string-protocols",
  );

  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { shellStringProtocols: true }\n```"),
  );
  expect(parsed.cohesion?.shellStringProtocols).toBe(true);

  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig('```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { shellStringProtocols: "yes" }\n```'),
    ),
  ).toThrow(/cohesion\.shellStringProtocols/);
});
