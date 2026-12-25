import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { debtPolicyFindings } from "../../src/core/readings/debt-comparison.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeAdoption, recordedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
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
  expect(scopeOf("R3:retiring-citation:spec/text.md:old-rule:count", DEFAULT_CONFIG)).toBe("retiring-claim:old-rule");
  expect(scopeOf("R3:retiring-proof:oracle/text/old-rule.test.ts:old-rule", DEFAULT_CONFIG)).toBe("retiring-claim:old-rule");
  expect(scopeOf("R1:unreachable-export:src/core/readings/a.ts:unused", DEFAULT_CONFIG)).toBe("unreachable-exports");
  expect(scopeOf("R4:import-groups:src/core/readings/a.ts:first", DEFAULT_CONFIG)).toBe("import-groups");
  expect(scopeOf("R2:composition-edge:src/core/compositions/a.ts:src/core/compositions/b.ts", DEFAULT_CONFIG)).toBe("strict-compositions");
  expect(scopeOf("R1:pure-composition:src/core/compositions/a.ts", DEFAULT_CONFIG)).toBe("strict-compositions");
  expect(scopeOf("R1:shell-producer:src/shell/compositions/a.ts:cell.produce", DEFAULT_CONFIG)).toBe("strict-compositions");
  expect(scopeOf("R1:pure-helper-in-composition:src/shell/compositions/a.ts:helper", DEFAULT_CONFIG)).toBe("pure-composition-helpers");
  expect(scopeOf("R4:internal-islands:src/shell/compositions/a.ts:alpha", DEFAULT_CONFIG)).toBe("internal-islands");
  expect(scopeOf("R4:narrow-cohesion:src/shell/readings/a.ts:alpha", DEFAULT_CONFIG)).toBe("narrow-cohesion");
  expect(scopeOf("R4:topic-spread:src/shell/readings/a.ts", DEFAULT_CONFIG)).toBe("single-topic");
  expect(scopeOf("R4:ungoverned-function:src/core/readings/a.ts:alpha", DEFAULT_CONFIG)).toBe("ungoverned-function");
  expect(scopeOf("R4:excerpt-cohesion:src/core/readings/a.ts:spec%2Fa.md%3Aclaim:alpha", DEFAULT_CONFIG)).toBe("excerpt-cohesion");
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
  const UNREACHABLE = "R1:unreachable-export:src/core/readings/a.ts:unused";
  expect(scopeAdoption([UNREACHABLE], DEFAULT_CONFIG, []).has(UNREACHABLE)).toBe(false);
  expect(scopeAdoption([UNREACHABLE], { ...DEFAULT_CONFIG, entries: ["src/index.ts"] }, []).has(UNREACHABLE)).toBe(true);
  const GROUPS = "R4:import-groups:src/core/readings/a.ts:first";
  expect(scopeAdoption([GROUPS], DEFAULT_CONFIG, []).has(GROUPS)).toBe(false);
  expect(scopeAdoption([GROUPS], { ...DEFAULT_CONFIG, cohesion: { importGroups: true } }, []).has(GROUPS)).toBe(true);
  const ISLANDS = "R4:internal-islands:src/shell/compositions/a.ts:alpha";
  expect(scopeAdoption([ISLANDS], DEFAULT_CONFIG, []).has(ISLANDS)).toBe(false);
  expect(scopeAdoption([ISLANDS], { ...DEFAULT_CONFIG, cohesion: { internalIslands: true } }, []).has(ISLANDS)).toBe(true);
  const NARROW = "R4:narrow-cohesion:src/shell/readings/a.ts:alpha";
  expect(scopeAdoption([NARROW], DEFAULT_CONFIG, []).has(NARROW)).toBe(false);
  expect(scopeAdoption([NARROW], { ...DEFAULT_CONFIG, cohesion: { narrow: true } }, []).has(NARROW)).toBe(true);
  const TOPIC = "R4:topic-spread:src/shell/readings/a.ts";
  expect(scopeAdoption([TOPIC], DEFAULT_CONFIG, []).has(TOPIC)).toBe(false);
  expect(scopeAdoption([TOPIC], { ...DEFAULT_CONFIG, cohesion: { singleTopic: true } }, []).has(TOPIC)).toBe(true);
  const COMP = "R1:pure-composition:src/core/compositions/a.ts";
  expect(scopeAdoption([COMP], DEFAULT_CONFIG, []).has(COMP)).toBe(false);
  expect(scopeAdoption([COMP], { ...DEFAULT_CONFIG, compositions: { mode: "strict" } }, []).has(COMP)).toBe(true);
  const PURE_HELPER = "R1:pure-helper-in-composition:src/shell/compositions/a.ts:helper";
  expect(scopeAdoption([PURE_HELPER], DEFAULT_CONFIG, []).has(PURE_HELPER)).toBe(false);
  expect(scopeAdoption([PURE_HELPER], { ...DEFAULT_CONFIG, compositions: { mode: "strict" } }, []).has(PURE_HELPER)).toBe(true);

  const UNGOVERNED = "R4:ungoverned-function:src/core/readings/a.ts:alpha";
  const EXCERPT = "R4:excerpt-cohesion:src/core/readings/a.ts:spec%2Fa.md%3Aclaim:alpha";
  expect(ADOPTABLE_SCOPES).toContain("ungoverned-function");
  expect(ADOPTABLE_SCOPES).toContain("excerpt-cohesion");
  const bothOff = {
    ...DEFAULT_CONFIG,
    rules: {
      "ungoverned-function": { off: "Browser tests run outside Node coverage." },
      "excerpt-cohesion": { off: "Browser tests run outside Node coverage." },
    },
  };
  const browserOff = {
    ...DEFAULT_CONFIG,
    rules: {
      "ungoverned-function": { browser: "off" as const, reason: "Browser modules use Playwright." },
      "excerpt-cohesion": { browser: "off" as const, reason: "Browser modules use Playwright." },
    },
  };
  expect(enforcedScopes(bothOff)).not.toContain("ungoverned-function");
  expect(enforcedScopes(bothOff)).not.toContain("excerpt-cohesion");
  expect(enforcedScopes(DEFAULT_CONFIG)).toContain("ungoverned-function");
  expect(enforcedScopes(DEFAULT_CONFIG)).toContain("excerpt-cohesion");
  expect(enforcedScopes(browserOff)).toContain("ungoverned-function");
  expect(enforcedScopes(browserOff)).toContain("excerpt-cohesion");

  expect(scopeAdoption([UNGOVERNED, EXCERPT], bothOff, []).size).toBe(0);
  expect(scopeAdoption([UNGOVERNED], DEFAULT_CONFIG, []).has(UNGOVERNED)).toBe(true);
  expect(scopeAdoption([EXCERPT], DEFAULT_CONFIG, []).has(EXCERPT)).toBe(true);
  expect(scopeAdoption([UNGOVERNED], browserOff, []).has(UNGOVERNED)).toBe(true);
  expect(scopeAdoption([EXCERPT], browserOff, []).has(EXCERPT)).toBe(true);
  expect(scopeAdoption([UNGOVERNED], browserOff, ["ungoverned-function"]).has(UNGOVERNED)).toBe(false);
  expect(scopeAdoption([EXCERPT], browserOff, ["excerpt-cohesion"]).has(EXCERPT)).toBe(false);
  expect(debtPolicyFindings([], { [UNGOVERNED]: null }, {}, policy, [], {}, scopeAdoption([UNGOVERNED], browserOff, []))).toEqual([]);
  expect(debtPolicyFindings([], { [EXCERPT]: null }, {}, policy, [], {}, scopeAdoption([EXCERPT], browserOff, []))).toEqual([]);
  expect(debtPolicyFindings([], { [UNGOVERNED]: null }, {}, policy, [], {}, scopeAdoption([UNGOVERNED], browserOff, ["ungoverned-function"]))).toHaveLength(1);
  expect(debtPolicyFindings([], { [EXCERPT]: null }, {}, policy, [], {}, scopeAdoption([EXCERPT], browserOff, ["excerpt-cohesion"]))).toHaveLength(1);
});

test("an adopted key's grown measure stays growth", () => {
  const reference = { [COMMENT]: { measures: { "comment-lines": 3 } } };
  expect(debtPolicyFindings([], { [COMMENT]: { measures: { "comment-lines": 4 } } }, reference, policy, [], {}, scopeAdoption([COMMENT], DEFAULT_CONFIG, []))).toHaveLength(1);
});

test("a scopes file holds only known scopes", () => {
  expect(recordedScopes(undefined, "x")).toEqual([]);
  expect(recordedScopes('["comment-shape"]', "x")).toEqual(["comment-shape"]);
  expect(recordedScopes('["ungoverned-function","excerpt-cohesion"]', "x")).toEqual(["ungoverned-function", "excerpt-cohesion"]);
  expect(recordedScopes('["retiring-claim:old-rule"]', "x")).toEqual(["retiring-claim:old-rule"]);
  expect(() => recordedScopes('["everything"]', "kit/debt/.scopes")).toThrow(/kit\/debt\/\.scopes/);
  expect(() => recordedScopes('["retiring-claim:"]', "kit/debt/.scopes")).toThrow(/kit\/debt\/\.scopes/);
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

test("tightening adopts a retiring claim's citations and proofs once, then blocks new ones", async () => {
  const project = temporaryProjects.open("kit-adopt-retiring-");
  projects.push(project);
  project.write({
    ".git/HEAD": "ref: refs/heads/main\n",
    "package.json": JSON.stringify({ type: "module" }),
    "tsconfig.json": JSON.stringify({ compilerOptions: {
      target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, skipLibCheck: true, types: [], noEmit: true, allowImportingTsExtensions: true,
    }, include: ["src/**/*.ts", "oracle/**/*.ts"] }),
    "kit/config.md":
      "```yaml\nroots: {src: [src/, oracle/], spec: spec/, oracle: oracle/}\nterms: spec/terms.md\n" +
      "rules:\n  ungoverned-function: {off: \"Scope adoption fixture.\"}\n  excerpt-cohesion: {off: \"Scope adoption fixture.\"}\n```\n",
    "spec/terms.md":
      "# Terms\n\n" +
      "- **count** — counts characters.\n  - Role: derived\n  - Zone: core\n  - From: []\n" +
      "- **extra** — extra counter.\n  - Role: derived\n  - Zone: core\n  - From: []\n",
    "spec/text.md":
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}, {{extra}}\n" +
      "- A text's words are counted. · {#planned}\n  - State: target\n" +
      "- Old character count. · {#old}\n  - State: retiring -> {#planned}\n  - Implementation: {{count}}\n",
    "src/core/readings/count.ts": "export const count = 1;\n",
    "src/core/readings/extra.ts": "export const extra = 2;\n",
    "oracle/text/sums.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\n' +
      'import { extra } from "../../src/core/readings/extra.ts";\n' +
      "if (count + extra !== 3) throw new Error('counted');\n",
    "oracle/text/old.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\n' +
      "if (count !== 1) throw new Error('counted');\n",
  });
  const debt = join(project.root, "debt");
  const reference = join(project.root, "approved");
  textFiles.directory(debt);
  textFiles.directory(reference);
  textFiles.write(join(reference, ".scopes"), '["comment-shape","export-name","proof-scope-per-test"]\n');
  const check = (...flags: string[]) => runCheck({ engineRoot: project.root, cwd: project.root,
    args: ["--root", project.root, "--config", join(project.root, "kit/config.md"), "--baseline", debt, ...flags] });

  const adopting = await check("--tighten", "--baseline-reference", reference);
  expect(adopting.stderr).toBe("");
  expect(adopting.exitCode).toBe(0);
  expect(JSON.parse(textFiles.read(join(debt, ".scopes")))).toContain("retiring-claim:old");
  expect(textFiles.read(join(debt, "spec+text.md.json"))).toContain("R3:retiring-citation:spec/text.md:old:count");
  expect(textFiles.read(join(debt, "oracle+text+old.test.ts.json"))).toContain("R3:retiring-proof:oracle/text/old.test.ts:old");

  for (const name of ["spec+text.md.json", "oracle+text+old.test.ts.json", ".scopes"])
    textFiles.write(join(reference, name), textFiles.read(join(debt, name)));

  project.write({
    "spec/text.md":
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}, {{extra}}\n" +
      "- A text's words are counted. · {#planned}\n  - State: target\n" +
      "- Old character count. · {#old}\n  - State: retiring -> {#planned}\n  - Implementation: {{count}}, {{extra}}\n",
    "oracle/text/old.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\n' +
      'import { extra } from "../../src/core/readings/extra.ts";\n' +
      "if (count + extra !== 3) throw new Error('counted');\n",
  });
  const newCitation = await check("--tighten", "--baseline-reference", reference);
  expect(newCitation.exitCode).not.toBe(0);
  expect(newCitation.stderr).toContain("R3:retiring-citation:spec/text.md:old:extra");

  project.write({
    "spec/text.md":
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}, {{extra}}\n" +
      "- A text's words are counted. · {#planned}\n  - State: target\n" +
      "- Old character count. · {#old}\n  - State: retiring -> {#planned}\n  - Implementation: {{count}}\n",
    "oracle/text/old.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\n' +
      "if (count !== 1) throw new Error('counted');\n",
    "oracle/text/old.more.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\n' +
      "if (count !== 1) throw new Error('counted');\n",
  });
  for (const name of ["spec+text.md.json", "oracle+text+old.test.ts.json", ".scopes"])
    textFiles.write(join(debt, name), textFiles.read(join(reference, name)));
  const newProof = await check("--tighten", "--baseline-reference", reference);
  expect(newProof.exitCode).not.toBe(0);
  expect(newProof.stderr).toContain("R3:retiring-proof:oracle/text/old.more.test.ts:old");
}, 60_000);

test("tightening adopts ungoverned-function and excerpt-cohesion once when switched from off to browser: off, then blocks growth", async () => {
  const project = temporaryProjects.open("kit-adopt-run-rules-");
  projects.push(project);
  const configWith = (rules: string) =>
    "```yaml\nroots: {src: [src/, oracle/], spec: spec/, oracle: oracle/}\nterms: spec/terms.md\n" +
    `rules:\n${rules}` +
    "```\n";
  project.write({
    ".git/HEAD": "ref: refs/heads/main\n",
    "package.json": JSON.stringify({ type: "module" }),
    "tsconfig.json": JSON.stringify({ compilerOptions: {
      target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, skipLibCheck: true, types: [], noEmit: true, allowImportingTsExtensions: true,
    }, include: ["src/**/*.ts", "oracle/**/*.ts"] }),
    "kit/config.md": configWith(
      '  ungoverned-function: {off: "Switched off before adoption."}\n' +
      '  excerpt-cohesion: {off: "Switched off before adoption."}\n',
    ),
    "spec/terms.md":
      "# Terms\n\n" +
      "- **sum** — sums numbers.\n  - Role: derived\n  - Zone: core\n  - From: []\n",
    "spec/math.md":
      "# Math\n\nNumeric helpers.\n\n## Arithmetic\n\n" +
      "- Numbers are summed. · {#sums}\n  - Implementation: {{sum}}\n",
    "src/core/readings/sum.ts": "export function sum(a: number, b: number): number { return a + b; }\n",
    "oracle/math/sums.test.ts":
      'import { sum } from "../../src/core/readings/sum.ts";\n' +
      "if (sum(1, 2) !== 3) throw new Error('sum');\n",
  });
  const debt = join(project.root, "debt");
  const reference = join(project.root, "approved");
  textFiles.directory(debt);
  textFiles.directory(reference);
  const check = (...flags: string[]) => runCheck({ engineRoot: project.root, cwd: project.root,
    args: ["--root", project.root, "--config", join(project.root, "kit/config.md"), "--baseline", debt, ...flags] });

  const before = await check("--tighten");
  expect(before.stderr).toBe("");
  expect(before.exitCode).toBe(0);
  const beforeScopes: string[] = JSON.parse(textFiles.read(join(debt, ".scopes")));
  expect(beforeScopes).not.toContain("ungoverned-function");
  expect(beforeScopes).not.toContain("excerpt-cohesion");
  textFiles.write(join(reference, ".scopes"), textFiles.read(join(debt, ".scopes")));

  project.write({
    "kit/config.md": configWith(
      '  ungoverned-function: {browser: "off", reason: "Browser coverage runs under Playwright."}\n' +
      '  excerpt-cohesion: {browser: "off", reason: "Browser coverage runs under Playwright."}\n',
    ),
  });
  const adopting = await check("--tighten", "--baseline-reference", reference);
  expect(adopting.stderr).toBe("");
  expect(adopting.exitCode).toBe(0);
  const adoptedScopes: string[] = JSON.parse(textFiles.read(join(debt, ".scopes")));
  expect(adoptedScopes).toContain("ungoverned-function");
  expect(adoptedScopes).toContain("excerpt-cohesion");
  expect(textFiles.read(join(debt, "src+core+readings+sum.ts.json"))).toContain("R4:ungoverned-function:src/core/readings/sum.ts:sum");

  for (const name of ["src+core+readings+sum.ts.json", ".scopes"])
    textFiles.write(join(reference, name), textFiles.read(join(debt, name)));

  project.write({
    "src/core/readings/sum.ts":
      "export function sum(a: number, b: number): number { return a + b; }\n" +
      "export function extra(a: number): number { return a + 1; }\n",
  });
  const growing = await check("--tighten", "--baseline-reference", reference);
  expect(growing.exitCode).not.toBe(0);
  expect(growing.stderr).toContain("R4:ungoverned-function:src/core/readings/sum.ts:extra");
}, 60_000);

