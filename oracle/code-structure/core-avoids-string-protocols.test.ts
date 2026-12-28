import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { isProtocolPrefix, stringProtocols } from "../../src/core/readings/string-protocols.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const FIXTURE: Readonly<Record<string, string>> = {
  "src/core/readings/builder.ts": [
    'const CMD_PREFIX = "cmd:";',
    "export function makeEdit(id: string): string { return `edit-prop:${id}`; }",
    "export function makeCmd(id: string): string { return `${CMD_PREFIX}${id}`; }",
    'export function makeConcat(id: string): string { return "ws:switch:" + id; }',
    "export function makeBuildOnly(id: string): string { return `only-built:${id}`; }",
    "export function makeUrl(host: string): string { return `https://${host}`; }",
    "export function makeMail(addr: string): string { return `mailto:${addr}`; }",
    "",
  ].join("\n"),
  "src/core/readings/parser.ts": [
    'const CMD_TAG = "cmd:";',
    "export function parseCore(value: string): string {",
    '  if (value.startsWith("edit-prop:")) return value.slice("edit-prop:".length);',
    "  if (value.startsWith(CMD_TAG)) return value.slice(CMD_TAG.length);",
    '  if (value.startsWith("ws:switch:")) return value.slice("ws:switch:".length);',
    '  if (value.startsWith("SF:")) return value.slice(3);',
    '  if (value.startsWith("mailto:")) return value.slice(7);',
    '  if (value.startsWith("https:")) return value.slice(6);',
    "  return value;",
    "}",
    "",
  ].join("\n"),
  "src/core/readings/repeat-codec.ts": [
    "export function encodeWeekly(days: readonly string[]): string { return `weekly:${days.join(',')}`; }",
    'export function decodeWeekly(raw: string): readonly string[] { return raw.startsWith("weekly:") ? raw.slice(7).split(",") : []; }',
    "",
  ].join("\n"),
  "src/shell/readings/shell-codec.ts": [
    "export function makeShell(id: string): string { return `shell-only:${id}`; }",
    'export function isShell(v: string): boolean { return v.startsWith("shell-only:"); }',
    "",
  ].join("\n"),
};

test("leaked core string protocols trigger R4:string-protocol while single-file codecs, external parsers, external URI schemes, one-sided prefixes, and shell modules pass", () => {
  expect(isProtocolPrefix("edit-prop:")).toBe(true);
  expect(isProtocolPrefix("ws:switch:")).toBe(true);
  expect(isProtocolPrefix("__add__:")).toBe(true);
  expect(isProtocolPrefix("https:")).toBe(false);
  expect(isProtocolPrefix("mailto:")).toBe(false);
  expect(isProtocolPrefix("plain")).toBe(false);

  const snap = sourceFixture(FIXTURE, { cohesion: { stringProtocols: true } });
  const findings = stringProtocols(snap);
  expect(findings.map((item) => item.debtKey)).toEqual([
    "R4:string-protocol:src/core/readings/parser.ts:cmd:",
    "R4:string-protocol:src/core/readings/parser.ts:edit-prop:",
    "R4:string-protocol:src/core/readings/parser.ts:ws:switch:",
  ]);
  expect(findings[0]?.fix).toContain("src/core/readings/builder.ts");
  expect(findings[0]?.fix).toContain("discriminated union");

  const leakedWeekly = sourceFixture(
    {
      ...FIXTURE,
      "src/core/readings/weekly-consumer.ts":
        'export function hasWeekly(raw: string): boolean { return raw.startsWith("weekly:"); }\n',
    },
    { cohesion: { stringProtocols: true } },
  );
  expect(
    stringProtocols(leakedWeekly)
      .filter((item) => item.debtKey.endsWith(":weekly:"))
      .map((item) => item.debtKey),
  ).toEqual([
    "R4:string-protocol:src/core/readings/repeat-codec.ts:weekly:",
    "R4:string-protocol:src/core/readings/weekly-consumer.ts:weekly:",
  ]);
});

test("gate enforces string-protocol only when cohesion.stringProtocols is true, validates boolean config, and registers string-protocols scope", () => {
  const offSnap = sourceFixture(FIXTURE);
  expect(
    gate(offSnap, offSnap.config).findings.filter((f) => f.debtKey.startsWith("R4:string-protocol:")),
  ).toEqual([]);

  const onSnap = sourceFixture(FIXTURE, { cohesion: { stringProtocols: true } });
  expect(
    gate(onSnap, onSnap.config).findings
      .filter((f) => f.debtKey.startsWith("R4:string-protocol:"))
      .map((f) => f.debtKey),
  ).toEqual([
    "R4:string-protocol:src/core/readings/parser.ts:cmd:",
    "R4:string-protocol:src/core/readings/parser.ts:edit-prop:",
    "R4:string-protocol:src/core/readings/parser.ts:ws:switch:",
  ]);

  expect(ADOPTABLE_SCOPES).toContain("string-protocols");
  expect(scopeOf("R4:string-protocol:src/core/readings/parser.ts:edit-prop:", DEFAULT_CONFIG)).toBe(
    "string-protocols",
  );
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("string-protocols");
  expect(enforcedScopes({ ...DEFAULT_CONFIG, cohesion: { stringProtocols: true } })).toContain(
    "string-protocols",
  );

  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { stringProtocols: true }\n```"),
  );
  expect(parsed.cohesion?.stringProtocols).toBe(true);

  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig('```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { stringProtocols: 1 }\n```'),
    ),
  ).toThrow(/cohesion\.stringProtocols/);
});
