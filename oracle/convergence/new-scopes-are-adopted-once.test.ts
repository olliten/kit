import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { debtPolicyFindings } from "../../src/core/readings/debt-comparison.js";
import { scopeAdoption, recordedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { textFiles } from "../../src/substrate/adapters/text-files.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const policy = { mode: "ratchet", footprint: [] } as const;
const COMMENT = "R3:comment-shape:src/legacy/kept.ts";
const ESCAPE = "R1:type-escape:src/legacy/kept.test.ts:assertion:x";
const SIZE = "R1:legacy-size:src/legacy/kept.ts";

test("a key's scope is read from the key and the config", () => {
  expect(scopeOf(COMMENT, DEFAULT_CONFIG)).toBe("comment-shape");
  expect(scopeOf("R4:proof-scope:spec/a.md:claim:src/b.ts", DEFAULT_CONFIG)).toBe("proof-scope-per-test");
  expect(scopeOf(ESCAPE, DEFAULT_CONFIG)).toBe("escapes-in-tests");
  expect(scopeOf("R1:type-escape:oracle/topic/claim.test.ts:assertion:x", DEFAULT_CONFIG)).toBeUndefined();
  expect(scopeOf("R1:type-escape:src/legacy/kept.ts:assertion:x", DEFAULT_CONFIG)).toBeUndefined();
  expect(scopeOf(SIZE, DEFAULT_CONFIG)).toBeUndefined();
});

test("a new key is not growth when the head enforces its scope and the reference records none of it", () => {
  const adopted = scopeAdoption([COMMENT, SIZE], DEFAULT_CONFIG, []);
  expect(debtPolicyFindings([], { [COMMENT]: { measures: { "comment-lines": 3 } } }, {}, policy, [], {}, adopted)).toEqual([]);
  expect(debtPolicyFindings([], { [SIZE]: { statements: 3, calls: 0 } }, {}, policy, [], {}, adopted)).toHaveLength(1);
});

test("a scope the reference records stays growth, and so does a scope the head does not enforce", () => {
  const recorded = scopeAdoption([COMMENT], DEFAULT_CONFIG, ["comment-shape"]);
  expect(debtPolicyFindings([], { [COMMENT]: null }, {}, policy, [], {}, recorded)).toHaveLength(1);
  expect(debtPolicyFindings([], { [ESCAPE]: null }, {}, policy, [], {}, scopeAdoption([ESCAPE], DEFAULT_CONFIG, []))).toHaveLength(1);
  expect(debtPolicyFindings([], { [ESCAPE]: null }, {}, policy, [], {}, scopeAdoption([ESCAPE], { ...DEFAULT_CONFIG, escapes: { scope: "all" } }, []))).toEqual([]);
});

test("an adopted key's grown measure stays growth", () => {
  const reference = { [COMMENT]: { measures: { "comment-lines": 3 } } };
  expect(debtPolicyFindings([], { [COMMENT]: { measures: { "comment-lines": 4 } } }, reference, policy, [], {}, scopeAdoption([COMMENT], DEFAULT_CONFIG, []))).toHaveLength(1);
});

test("a scopes file holds only known scopes", () => {
  expect(recordedScopes(undefined, "x")).toEqual([]);
  expect(recordedScopes('["comment-shape"]', "x")).toEqual(["comment-shape"]);
  expect(() => recordedScopes('["everything"]', "kit/debt/.scopes")).toThrow(/kit\/debt\/\.scopes/);
});

const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

test("tightening adopts a new scope once and records it, so a later key in it is growth", async () => {
  const project = temporaryProjects.open("kit-adopt-");
  projects.push(project);
  project.write({
    ".git/HEAD": "ref: refs/heads/main\n",
    "package.json": JSON.stringify({ type: "module" }),
    "tsconfig.json": JSON.stringify({ compilerOptions: {
      target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, skipLibCheck: true, types: [],
    }, include: ["src/**/*.ts"] }),
    "kit/config.md": "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nterms: spec/terms.md\n```\n",
    "spec/terms.md": "# Terms\n",
    "src/legacy/kept.ts": "// Keeps one.\nexport const kept = 1;\n",
    "debt/legacy-size.json": "{}",
  });
  const debt = join(project.root, "debt");
  const reference = join(project.root, "approved");
  const check = (...flags: string[]) => runCheck({ engineRoot: project.root, cwd: project.root,
    args: ["--root", project.root, "--config", join(project.root, "kit/config.md"), "--baseline", debt, ...flags] });
  const owed = JSON.parse((await check("--report")).stdout).findings.filter((item: { category: string }) => item.category === "legacy-debt");
  textFiles.write(join(debt, "src+legacy+kept.ts.json"), `${JSON.stringify({ [SIZE]: owed.find((item: { debtKey: string }) => item.debtKey === SIZE) ? { statements: 1, calls: 0 } : null }, null, 2)}\n`);
  textFiles.directory(reference);
  textFiles.write(join(reference, "src+legacy+kept.ts.json"), textFiles.read(join(debt, "src+legacy+kept.ts.json")));

  const adopting = await check("--tighten", "--baseline-reference", reference);
  expect(adopting.stderr).toBe("");
  expect(adopting.exitCode).toBe(0);
  expect(textFiles.read(join(debt, "src+legacy+kept.ts.json"))).toContain(COMMENT);
  expect(JSON.parse(textFiles.read(join(debt, ".scopes")))).toContain("comment-shape");

  for (const name of ["src+legacy+kept.ts.json", ".scopes"]) textFiles.write(join(reference, name), textFiles.read(join(debt, name)));
  project.write({ "src/legacy/more.ts": "// Adds one.\nexport const more = 1;\n" });
  const growing = await check("--tighten", "--baseline-reference", reference);
  expect(growing.exitCode).not.toBe(0);
  expect(growing.stderr).toContain("R3:comment-shape:src/legacy/more.ts");
});
