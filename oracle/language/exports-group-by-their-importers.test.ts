import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { exportGroupFindings, exportGroups } from "../../src/core/readings/export-groups.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { temporaryProjects } from "../substrate/adapters/temporary-project.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const MODULE = "src/core/readings/mixed.ts";
const importer = (name: string, names: readonly string[]) => ({
  [`src/core/readings/${name}.ts`]:
    `import { ${names.join(", ")} } from "./mixed.js";\nexport const ${name} = [${names.join(", ")}];\n`,
});
const EXPORTS = ["a", "b", "c", "d", "e", "f", "g"].map((name) => `export const ${name}: number = 1;\n`).join("");

test("exports imported together form groups, and a module with two substantial groups is reported with them", () => {
  const snapshot = sourceFixture({
    [MODULE]: EXPORTS,
    ...importer("x", ["a", "b", "c"]),
    ...importer("y", ["a"]),
    ...importer("z", ["d", "e"]),
    ...importer("w", ["d", "f"]),
  });
  expect(exportGroups(snapshot)).toEqual([{ module: MODULE, groups: [["a", "b", "c"], ["d", "e", "f"]] }]);
});

test("a group of fewer than three exports with one importer is not substantial, and one group is no split", () => {
  expect(exportGroups(sourceFixture({ [MODULE]: EXPORTS, ...importer("x", ["a", "b", "c"]), ...importer("z", ["d", "e"]) }))).toEqual([]);
  expect(exportGroups(sourceFixture({ [MODULE]: EXPORTS, ...importer("x", ["a", "b"]), ...importer("z", ["b", "c"]) }))).toEqual([]);
});

test("an export nobody imports is in no group", () => {
  const [found] = exportGroups(sourceFixture({
    [MODULE]: EXPORTS,
    ...importer("x", ["a", "b", "c"]),
    ...importer("z", ["d", "e", "f"]),
  }));
  expect(found?.groups.flat()).not.toContain("g");
});

test("type-only imports, type exports, re-exports, namespace objects, primitives, and adapters are excluded from import groups", () => {
  const snapshot = sourceFixture({
    "src/core/readings/origin.ts":
      "export const r1: number = 1;\nexport const r2: number = 2;\nexport const r3: number = 3;\n",
    [MODULE]: [
      'export { r1, r2, r3 } from "./origin.js";',
      "export interface T1 { readonly v: number; }",
      "export interface T2 { readonly v: number; }",
      "export interface T3 { readonly v: number; }",
      "export const a: number = 1;",
      "export const b: number = 2;",
      "export const c: number = 3;",
      "export const mixed = { a, b, c } as const;",
      "",
    ].join("\n"),
    "src/core/readings/type-user.ts":
      'import type { T1, T2, T3 } from "./mixed.js";\nexport type Combined = T1 & T2 & T3;\n',
    "src/core/readings/inline-type-user.ts":
      'import { type T1, a, b, c } from "./mixed.js";\nexport const values: readonly number[] = [a, b, c];\nexport type Kept = T1;\n',
    "src/core/readings/reexport-user.ts":
      'import { mixed, r1, r2, r3 } from "./mixed.js";\nexport const forwarded = [mixed.a, r1, r2, r3];\n',
    "src/core/readings/reexport-user-two.ts":
      'import { mixed, r1 } from "./mixed.js";\nexport const forwardedTwo = [mixed.b, r1];\n',
    "src/core/primitives/roster.ts": EXPORTS,
    "src/core/readings/prim-x.ts":
      'import { a, b, c } from "../primitives/roster.js";\nexport const primX = [a, b, c];\n',
    "src/core/readings/prim-z.ts":
      'import { d, e, f } from "../primitives/roster.js";\nexport const primZ = [d, e, f];\n',
    "src/substrate/adapters/store.ts": EXPORTS,
    "src/substrate/compositions/ad-x.ts":
      'import { a, b, c } from "../adapters/store.js";\nexport const adX = [a, b, c];\n',
    "src/substrate/compositions/ad-z.ts":
      'import { d, e, f } from "../adapters/store.js";\nexport const adZ = [d, e, f];\n',
  });
  expect(exportGroups(snapshot)).toEqual([]);
  expect(exportGroupFindings(snapshot)).toEqual([]);
});

test("exportGroupFindings emits legacy-debt R4:import-groups per group on split modules and nothing on cohesive modules", () => {
  const split = sourceFixture({
    [MODULE]: EXPORTS,
    ...importer("x", ["a", "b", "c"]),
    ...importer("z", ["d", "e", "f"]),
  });
  const findings = exportGroupFindings(split);
  expect(findings.map((item) => item.debtKey)).toEqual([
    `R4:import-groups:${MODULE}:a`,
    `R4:import-groups:${MODULE}:d`,
  ]);
  expect(findings.every((item) => item.category === "legacy-debt" && item.status === "violation" && item.blocking)).toBe(true);
  expect(findings[0]?.fix).toContain("a, b, c");
  expect(findings[1]?.fix).toContain("d, e, f");

  const cohesive = sourceFixture({
    [MODULE]: EXPORTS,
    ...importer("x", ["a", "b", "c"]),
    ...importer("z", ["c", "d", "e"]),
  });
  expect(exportGroupFindings(cohesive)).toEqual([]);
});

test("cohesion: {importGroups: true} parses, gates R4:import-groups in gate, and adopts once under import-groups", () => {
  const enabled = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\ncohesion: {importGroups: true}\n```\n"),
  );
  expect(enabled.cohesion).toEqual({ importGroups: true });
  const disabled = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\ncohesion: {importGroups: false}\n```\n"),
  );
  expect(disabled.cohesion).toEqual({ importGroups: false });
  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\ncohesion: {importGroups: yes}\n```\n"),
    ),
  ).toThrow(/cohesion\.importGroups/);
  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\ncohesion: {groups: true}\n```\n"),
    ),
  ).toThrow(/cohesion\.groups is not a key Kit reads\./);

  const files = {
    [MODULE]: EXPORTS,
    ...importer("x", ["a", "b", "c"]),
    ...importer("z", ["d", "e", "f"]),
  };
  const offSnap = sourceFixture(files);
  expect(gate(offSnap, offSnap.config).findings.filter((item) => item.debtKey.startsWith("R4:import-groups:"))).toEqual([]);
  const onSnap = sourceFixture(files, { cohesion: { importGroups: true } });
  expect(
    gate(onSnap, onSnap.config)
      .findings.filter((item) => item.debtKey.startsWith("R4:import-groups:"))
      .map((item) => item.debtKey),
  ).toEqual([`R4:import-groups:${MODULE}:a`, `R4:import-groups:${MODULE}:d`]);

  expect(ADOPTABLE_SCOPES).toContain("import-groups");
  expect(scopeOf(`R4:import-groups:${MODULE}:a`, enabled)).toBe("import-groups");
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("import-groups");
  expect(enforcedScopes(disabled)).not.toContain("import-groups");
  expect(enforcedScopes(enabled)).toContain("import-groups");
});

test("kit check names how many modules could split, and its report lists their groups, never failing on them", async () => {
  const project = temporaryProjects.open("kit-groups-");
  try {
    project.write({
      ".git/HEAD": "ref: refs/heads/main\n",
      "package.json": JSON.stringify({ type: "module" }),
      "tsconfig.json": JSON.stringify({ compilerOptions: {
        target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, skipLibCheck: true, types: [],
      }, include: ["src/**/*.ts"] }),
      "kit/config.md": "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nterms: spec/terms.md\n```\n",
      "spec/terms.md": "# Terms\n",
      [MODULE]: EXPORTS,
      ...importer("x", ["a", "b", "c"]),
      ...importer("z", ["d", "e", "f"]),
      "baseline.json": "{}",
    });
    const args = ["--root", project.root, "--config", `${project.root}/kit/config.md`, "--baseline", `${project.root}/baseline.json`];
    const checked = await runCheck({ engineRoot: project.root, cwd: project.root, args });
    expect(checked.stdout).toContain("Kit groups: 1 placed modules");
    expect(checked.stderr).not.toContain("groups");
    const report = JSON.parse((await runCheck({ engineRoot: project.root, cwd: project.root, args: [...args, "--report"] })).stdout);
    expect(report.exportGroups).toEqual([{ module: MODULE, groups: [["a", "b", "c"], ["d", "e", "f"]] }]);
  } finally {
    project.dispose();
  }
});

test("import groups look through namespace-object exports and import * as member uses, keeping opaque namespace uses connected", () => {
  const nsModule = [
    "const a: number = 1;",
    "const b: number = 2;",
    "const c: number = 3;",
    "const d: number = 4;",
    "const e: number = 5;",
    "const f: number = 6;",
    "export const mixed = { a, b, c, d, e, f } as const;",
    "",
  ].join("\n");
  const splitNs = sourceFixture({
    [MODULE]: nsModule,
    "src/core/readings/x.ts":
      'import { mixed } from "./mixed.js";\nexport const x = [mixed.a, mixed.b, mixed.c];\n',
    "src/core/readings/z.ts":
      'import { mixed } from "./mixed.js";\nconst { d, e, f } = mixed;\nexport const z = [d, e, f];\n',
  });
  expect(exportGroups(splitNs)).toEqual([{ module: MODULE, groups: [["a", "b", "c"], ["d", "e", "f"]] }]);

  const opaqueNs = sourceFixture({
    [MODULE]: nsModule,
    "src/core/readings/x.ts":
      'import { mixed } from "./mixed.js";\nexport const x = [mixed.a, mixed.b, mixed.c];\n',
    "src/core/readings/z.ts":
      'import { mixed } from "./mixed.js";\nexport const z = Object.values(mixed);\n',
  });
  expect(exportGroups(opaqueNs)).toEqual([]);

  const splitStar = sourceFixture({
    [MODULE]: EXPORTS,
    "src/core/readings/x.ts":
      'import * as m from "./mixed.js";\nexport const x = [m.a, m.b, m.c];\n',
    "src/core/readings/z.ts":
      'import * as m from "./mixed.js";\nexport const z = [m.d, m.e, m.f];\n',
  });
  expect(exportGroups(splitStar)).toEqual([{ module: MODULE, groups: [["a", "b", "c"], ["d", "e", "f"]] }]);

  const opaqueStar = sourceFixture({
    [MODULE]: EXPORTS,
    "src/core/readings/x.ts":
      'import * as m from "./mixed.js";\nexport const x = [m.a, m.b, m.c];\n',
    "src/core/readings/z.ts":
      'import * as m from "./mixed.js";\nexport const z = Object.keys(m);\n',
  });
  expect(exportGroups(opaqueStar)).toEqual([]);
});

test("exports operating on a module-owned type or overlapping fields of a shared type stay one group while disjoint fields of a god-struct still split", () => {
  const cqrs = sourceFixture({
    "src/core/readings/row-fold.ts": [
      "export interface FoldState { readonly choices: Readonly<Record<string, boolean>>; }",
      "function init(): FoldState { return { choices: {} }; }",
      "function setFold(s: FoldState, id: string, v: boolean): FoldState { return { choices: { ...s.choices, [id]: v } }; }",
      "function foldAll(ids: readonly string[]): FoldState { return { choices: Object.fromEntries(ids.map((id) => [id, false])) }; }",
      "function fromLists(ids: readonly string[]): FoldState { return { choices: Object.fromEntries(ids.map((id) => [id, true])) }; }",
      "function isExpanded(s: FoldState, id: string): boolean { return s.choices[id] === true; }",
      "export const rowFold = { init, setFold, foldAll, fromLists, isExpanded } as const;",
      "",
    ].join("\n"),
    "src/core/readings/writer.ts":
      'import { rowFold } from "./row-fold.js";\nexport const w = rowFold.setFold(rowFold.init(), "a", true);\nexport const w2 = rowFold.foldAll(["a"]);\n',
    "src/core/readings/reader-one.ts":
      'import { rowFold } from "./row-fold.js";\nexport const r1 = rowFold.isExpanded(rowFold.fromLists(["a"]), "a");\n',
    "src/core/readings/reader-two.ts":
      'import { rowFold } from "./row-fold.js";\nexport const r2 = rowFold.fromLists(["b"]);\n',
  });
  expect(exportGroups(cqrs)).toEqual([]);

  const godStruct = sourceFixture({
    "src/core/primitives/god.ts":
      "export interface GodState { readonly alpha: number; readonly beta: number; }\n",
    "src/core/readings/mixed-god.ts": [
      'import type { GodState } from "../primitives/god.js";',
      "export function a1(s: GodState): number { return s.alpha + 1; }",
      "export function a2(s: GodState): number { return s.alpha + 2; }",
      "export function a3(s: GodState): number { return s.alpha + 3; }",
      "export function b1(s: GodState): number { return s.beta + 1; }",
      "export function b2(s: GodState): number { return s.beta + 2; }",
      "export function b3(s: GodState): number { return s.beta + 3; }",
      "",
    ].join("\n"),
    "src/core/readings/user-a.ts":
      'import { a1, a2, a3 } from "./mixed-god.js";\nexport const ua = [a1, a2, a3];\n',
    "src/core/readings/user-b.ts":
      'import { b1, b2, b3 } from "./mixed-god.js";\nexport const ub = [b1, b2, b3];\n',
  });
  expect(exportGroups(godStruct)).toEqual([
    { module: "src/core/readings/mixed-god.ts", groups: [["a1", "a2", "a3"], ["b1", "b2", "b3"]] },
  ]);
});

test("return-only output envelopes and shared hub utilities do not glue disjoint exclusive importer domains", () => {
  const returnEnvelope = sourceFixture({
    "src/core/primitives/http.ts":
      "export interface HttpResponse { readonly status: number; readonly body: string; }\n",
    "src/core/readings/mixed-codec.ts": [
      'import type { HttpResponse } from "../primitives/http.js";',
      "export function authOne(): HttpResponse { return { status: 200, body: 'a1' }; }",
      "export function authTwo(): HttpResponse { return { status: 200, body: 'a2' }; }",
      "export function authThree(): HttpResponse { return { status: 200, body: 'a3' }; }",
      "export function calOne(): HttpResponse { return { status: 200, body: 'c1' }; }",
      "export function calTwo(): HttpResponse { return { status: 200, body: 'c2' }; }",
      "export function calThree(): HttpResponse { return { status: 200, body: 'c3' }; }",
      "",
    ].join("\n"),
    "src/core/readings/auth-user.ts":
      'import { authOne, authTwo, authThree } from "./mixed-codec.js";\nexport const au = [authOne, authTwo, authThree];\n',
    "src/core/readings/cal-user.ts":
      'import { calOne, calTwo, calThree } from "./mixed-codec.js";\nexport const cu = [calOne, calTwo, calThree];\n',
  });
  expect(exportGroups(returnEnvelope)).toEqual([
    {
      module: "src/core/readings/mixed-codec.ts",
      groups: [["authOne", "authThree", "authTwo"], ["calOne", "calThree", "calTwo"]],
    },
  ]);

  const hubAndSpoke = sourceFixture({
    [MODULE]: [
      "export const sharedHelper: number = 0;",
      "export const a1: number = 1;",
      "export const a2: number = 2;",
      "export const a3: number = 3;",
      "export const b1: number = 4;",
      "export const b2: number = 5;",
      "export const b3: number = 6;",
      "",
    ].join("\n"),
    ...importer("auth", ["sharedHelper", "a1", "a2", "a3"]),
    ...importer("cal", ["sharedHelper", "b1", "b2", "b3"]),
  });
  expect(exportGroups(hubAndSpoke)).toEqual([
    {
      module: MODULE,
      groups: [["a1", "a2", "a3"], ["b1", "b2", "b3"], ["sharedHelper"]],
    },
  ]);

  const singleSpoke = sourceFixture({
    [MODULE]: [
      "export const sharedHelper: number = 0;",
      "export const a1: number = 1;",
      "export const a2: number = 2;",
      "export const a3: number = 3;",
      "",
    ].join("\n"),
    ...importer("main", ["sharedHelper", "a1", "a2", "a3"]),
    ...importer("other", ["sharedHelper"]),
  });
  expect(exportGroups(singleSpoke)).toEqual([]);
});

