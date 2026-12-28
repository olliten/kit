import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import { internalIslands } from "../../src/core/readings/internal-islands.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const BASE_FILES: Readonly<Record<string, string>> = {
  "src/core/primitives/shared-id.ts": "export type SharedId = string;\nexport const DEFAULT_ID: SharedId = 'x';\n",
  "src/core/readings/auth-domain.ts": "export function checkAuth(user: string): boolean { return user.length > 0; }\n",
  "src/core/readings/sync-domain.ts": "export function foldSync(n: number): number { return n + 1; }\n",
};

function islandKeys(files: Readonly<Record<string, string>>, config?: Partial<KitConfig>): string[] {
  const snapshot = sourceFixture({ ...BASE_FILES, ...files }, config);
  return internalIslands(snapshot).map((item) => item.debtKey);
}

test("two disconnected private domain islands behind one exported dispatcher trigger R4:internal-islands", () => {
  const file = "src/shell/readings/router.ts";
  const found = islandKeys({
    [file]: [
      'import { checkAuth } from "../../core/readings/auth-domain.js";',
      'import { foldSync } from "../../core/readings/sync-domain.js";',
      "function handleAuth(u: string): boolean { return checkAuth(u); }",
      "function handleSync(n: number): number { return foldSync(n); }",
      'export function dispatch(kind: "auth" | "sync", v: string): boolean | number {',
      '  return kind === "auth" ? handleAuth(v) : handleSync(v.length);',
      "}",
      "",
    ].join("\n"),
  });
  expect(found).toEqual([
    `R4:internal-islands:${file}:handleAuth`,
    `R4:internal-islands:${file}:handleSync`,
  ]);

  const nestedFile = "src/shell/readings/nested-router.ts";
  expect(
    islandKeys({
      [nestedFile]: [
        'import { checkAuth } from "../../core/readings/auth-domain.js";',
        'import { foldSync } from "../../core/readings/sync-domain.js";',
        'export function dispatch(kind: "auth" | "sync", v: string): boolean | number {',
        "  const handleAuth = (u: string): boolean => checkAuth(u);",
        "  const handleSync = (n: number): number => foldSync(n);",
        '  return kind === "auth" ? handleAuth(v) : handleSync(v.length);',
        "}",
        "",
      ].join("\n"),
    }),
  ).toEqual([
    `R4:internal-islands:${nestedFile}:dispatch.handleAuth`,
    `R4:internal-islands:${nestedFile}:dispatch.handleSync`,
  ]);
});

test("pure domain-free private helpers do not bridge disjoint domain islands while domain-bearing helpers, nested closure wiring, or pure helper pairs stay one island", () => {
  const leafBridged = "src/shell/readings/leaf-bridged.ts";
  expect(
    islandKeys({
      [leafBridged]: [
        'import { checkAuth } from "../../core/readings/auth-domain.js";',
        'import { foldSync } from "../../core/readings/sync-domain.js";',
        "function trimClean(s: string): string { return s.trim(); }",
        "function shared(s: string): string { return trimClean(s); }",
        "function a(s: string): boolean { return checkAuth(shared(s)); }",
        "function b(s: string): number { return foldSync(shared(s).length); }",
        "export function run(s: string): number { return a(s) ? b(s) : 0; }",
        "",
      ].join("\n"),
    }),
  ).toEqual([
    `R4:internal-islands:${leafBridged}:a`,
    `R4:internal-islands:${leafBridged}:b`,
  ]);

  const sharedDomainHelper = "src/shell/readings/connected-helper.ts";
  const sameDomain = "src/shell/readings/same-domain.ts";
  const pureLocal = "src/core/readings/pure-local.ts";
  const purePairs = "src/core/readings/multi-engine.ts";
  const primitiveOnly = "src/shell/readings/primitive-only.ts";
  const closureArg = "src/shell/readings/closure-arg.ts";
  const closureState = "src/shell/readings/closure-state.ts";
  expect(
    islandKeys({
      [sharedDomainHelper]: [
        'import { checkAuth } from "../../core/readings/auth-domain.js";',
        'import { foldSync } from "../../core/readings/sync-domain.js";',
        "function shared(s: string): string { return checkAuth(s) ? s.trim() : ''; }",
        "function a(s: string): boolean { return checkAuth(shared(s)); }",
        "function b(s: string): number { return foldSync(shared(s).length); }",
        "export function run(s: string): number { return a(s) ? b(s) : 0; }",
        "",
      ].join("\n"),
      [sameDomain]: [
        'import { checkAuth } from "../../core/readings/auth-domain.js";',
        "function a(s: string): boolean { return checkAuth(s); }",
        "function b(s: string): boolean { return !checkAuth(s); }",
        "export function run(s: string): boolean { return a(s) || b(s); }",
        "",
      ].join("\n"),
      [pureLocal]: [
        "function pad(n: number): string { return String(n).padStart(2, '0'); }",
        "function clamp(n: number): number { return Math.max(0, n); }",
        "export function format(n: number): string { return pad(clamp(n)); }",
        "",
      ].join("\n"),
      [purePairs]: [
        "function dist(a: string, b: string): number { return Math.abs(a.length - b.length); }",
        "function closest(t: string, xs: readonly string[]): string { return xs.reduce((a, b) => (dist(t, a) <= dist(t, b) ? a : b)); }",
        "function score(x: number): number { return x * 2; }",
        "function rank(xs: readonly number[]): number { return xs.reduce((a, b) => a + score(b), 0); }",
        "export function run(t: string, xs: readonly string[], ns: readonly number[]): string {",
        "  return `${closest(t, xs)}:${rank(ns)}`;",
        "}",
        "",
      ].join("\n"),
      [primitiveOnly]: [
        'import { DEFAULT_ID } from "../../core/primitives/shared-id.js";',
        'import { checkAuth } from "../../core/readings/auth-domain.js";',
        "function a(): string { return DEFAULT_ID; }",
        "function b(u: string): boolean { return checkAuth(u); }",
        "export function run(u: string): string { return b(u) ? a() : ''; }",
        "",
      ].join("\n"),
      [closureArg]: [
        'import { checkAuth } from "../../core/readings/auth-domain.js";',
        'import { foldSync } from "../../core/readings/sync-domain.js";',
        "function buildOps(authCheck: (s: string) => boolean): number { return authCheck('x') ? foldSync(1) : 0; }",
        "export function open(override?: boolean): number {",
        "  const auth = (s: string): boolean => override ?? checkAuth(s);",
        "  return buildOps(auth);",
        "}",
        "",
      ].join("\n"),
      [closureState]: [
        'import { checkAuth } from "../../core/readings/auth-domain.js";',
        'import { foldSync } from "../../core/readings/sync-domain.js";',
        "export function open(initial: number): number {",
        "  let current = initial;",
        "  const stepA = (s: string): boolean => { if (checkAuth(s)) current += 1; return current > 0; };",
        "  const stepB = (): number => foldSync(current);",
        "  return stepA('ok') ? stepB() : 0;",
        "}",
        "",
      ].join("\n"),
      "src/shell/readings/pipeline-var.ts": [
        'import { checkAuth } from "../../core/readings/auth-domain.js";',
        'import { foldSync } from "../../core/readings/sync-domain.js";',
        "function openSession(user: string): { readonly score: number } { return { score: checkAuth(user) ? 1 : 0 }; }",
        "function advance(score: number): number { return foldSync(score); }",
        "export function run(user: string): number {",
        "  const { score } = openSession(user);",
        "  return advance(score);",
        "}",
        "",
      ].join("\n"),
      "src/shell/readings/private-type-link.ts": [
        'import { checkAuth } from "../../core/readings/auth-domain.js";',
        'import { foldSync } from "../../core/readings/sync-domain.js";',
        "interface MenuCtx { readonly allowed: boolean; }",
        "function buildCtx(u: string): MenuCtx { return { allowed: checkAuth(u) }; }",
        "function renderCtx(ctx: MenuCtx): number { return ctx.allowed ? foldSync(1) : 0; }",
        "export function make(u: string): { readonly allowed: boolean } { return buildCtx(u); }",
        "export function show(c: { readonly allowed: boolean }): number { return renderCtx(c); }",
        "",
      ].join("\n"),
      "src/shell/readings/direct-compose.ts": [
        'import { checkAuth } from "../../core/readings/auth-domain.js";',
        'import { foldSync } from "../../core/readings/sync-domain.js";',
        "function score(u: string): number { return checkAuth(u) ? 1 : 0; }",
        "function finish(n: number): number { return foldSync(n); }",
        "export function run(u: string): number { return finish(score(u)); }",
        "",
      ].join("\n"),
    }),
  ).toEqual([]);

  const exportedTypeOnly = "src/shell/readings/exported-type-only.ts";
  expect(
    islandKeys({
      [exportedTypeOnly]: [
        'import { checkAuth } from "../../core/readings/auth-domain.js";',
        'import { foldSync } from "../../core/readings/sync-domain.js";',
        "export interface PublicInput { readonly user: string; readonly count: number; }",
        "function a(input: PublicInput): boolean { return checkAuth(input.user); }",
        "function b(input: PublicInput): number { return foldSync(input.count); }",
        "export function run(input: PublicInput): number { return a(input) ? b(input) : 0; }",
        "",
      ].join("\n"),
    }),
  ).toEqual([
    `R4:internal-islands:${exportedTypeOnly}:a`,
    `R4:internal-islands:${exportedTypeOnly}:b`,
  ]);
});

test("gate enforces internal-islands only when cohesion.internalIslands is true and scope-adoption registers it", () => {
  const file = "src/shell/readings/router.ts";
  const files = {
    ...BASE_FILES,
    [file]: [
      'import { checkAuth } from "../../core/readings/auth-domain.js";',
      'import { foldSync } from "../../core/readings/sync-domain.js";',
      "function handleAuth(u: string): boolean { return checkAuth(u); }",
      "function handleSync(n: number): number { return foldSync(n); }",
      'export function dispatch(kind: "auth" | "sync", v: string): boolean | number {',
      '  return kind === "auth" ? handleAuth(v) : handleSync(v.length);',
      "}",
      "",
    ].join("\n"),
  };
  const offSnap = sourceFixture(files);
  expect(
    gate(offSnap, offSnap.config).findings.filter((f) => f.debtKey.startsWith("R4:internal-islands:")),
  ).toEqual([]);
  const onSnap = sourceFixture(files, { cohesion: { internalIslands: true } });
  expect(
    gate(onSnap, onSnap.config).findings
      .filter((f) => f.debtKey.startsWith("R4:internal-islands:"))
      .map((f) => f.debtKey),
  ).toEqual([`R4:internal-islands:${file}:handleAuth`, `R4:internal-islands:${file}:handleSync`]);

  expect(ADOPTABLE_SCOPES).toContain("internal-islands");
  expect(scopeOf(`R4:internal-islands:${file}:handleAuth`, DEFAULT_CONFIG)).toBe("internal-islands");
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("internal-islands");
  expect(enforcedScopes({ ...DEFAULT_CONFIG, cohesion: { internalIslands: true } })).toContain("internal-islands");

  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { internalIslands: true }\n```"),
  );
  expect(parsed.cohesion?.internalIslands).toBe(true);
  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig('```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { internalIslands: "yes" }\n```'),
    ),
  ).toThrow(/cohesion\.internalIslands/);
});
