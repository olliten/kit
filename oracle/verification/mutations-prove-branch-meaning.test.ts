import { afterAll, expect, test } from "vitest";
import type { TestGroup } from "../../src/core/primitives/default-config.js";
import type { MutationReport } from "../../src/core/primitives/mutation.js";
import {
  applyMutant,
  formatMutationPlan,
  formatMutationReport,
  mutationCommand,
  mutationPlan,
  parseMutateArgs,
  summarizeMutations,
} from "../../src/core/readings/mutation-plan.js";
import { runtimeOf, runtimeUnder, verdictKind } from "../../src/core/readings/verdict-reuse.js";
import { testLine } from "../../src/core/readings/verification-configuration.js";
import { evidenceStore } from "../../src/substrate/adapters/evidence-store.js";
import { textFiles } from "../../src/substrate/adapters/text-files.js";
import { toolchain } from "../../src/substrate/adapters/toolchain.js";
import { extractBranchMutants, mutateRun } from "../../src/substrate/compositions/mutate-run.js";
import { temporaryProjects } from "../substrate/adapters/temporary-project.js";

const workspace = temporaryProjects.open("kit-mutate-");
afterAll(() => workspace.dispose());

test("parseMutateArgs resolves defaults, flags, targets, and rejects invalid arguments", () => {
  const parsed = parseMutateArgs(
    ["--root", "/repo", "--config", "/repo/kit/config.md", "--limit=4", "--max-tests", "3", "--json", "--dry-run", "src/a.ts"],
    "/engine",
    "/repo",
  );
  expect(parsed).toEqual({
    root: "/repo",
    configPath: "/repo/kit/config.md",
    files: ["src/a.ts"],
    limit: 4,
    maxTests: 3,
    json: true,
    dryRun: true,
  });

  expect(parseMutateArgs(["src/b.ts"], "/engine", "/engine")).toEqual({
    root: "/engine",
    configPath: "/engine/self-config.md",
    files: ["src/b.ts"],
    maxTests: 5,
    json: false,
    dryRun: false,
  });

  expect(() => parseMutateArgs([], "/engine", "/engine")).toThrow(/at least one/);
  expect(() => parseMutateArgs(["--root", "/repo", "src/a.ts"], "/engine", "/engine")).toThrow(/--config/);
  expect(() => parseMutateArgs(["--limit", "0", "src/a.ts"], "/engine", "/engine")).toThrow(/--limit/);
  expect(() => parseMutateArgs(["--unknown", "src/a.ts"], "/engine", "/engine")).toThrow(/unknown option/);
  expect(() => parseMutateArgs(["../outside.ts"], "/engine", "/engine")).toThrow(/governed root/);
});

test("extractBranchMutants finds runtime control-flow branches while skipping trivial literals and type conditions", () => {
  const source = [
    "export type Conditional<T> = T extends string ? number : boolean;",
    "export function classify(a: number, b: number | undefined, flag: boolean): number {",
    "  if (true) { void flag; }",
    "  if (a > 0 && flag) return b ?? 1;",
    "  return a < 0 || flag ? 2 : 3;",
    "}",
    "",
  ].join("\n");
  const mutants = extractBranchMutants("src/core/readings/classify.ts", source);
  expect(mutants.map((m) => [m.line, m.kind, m.original, m.replacement])).toEqual([
    [4, "if-condition", "a > 0 && flag", "!(a > 0 && flag)"],
    [4, "logical-op", "&&", "||"],
    [4, "nullish-coalesce", "b ?? 1", "(1)"],
    [5, "ternary-condition", "a < 0 || flag", "!(a < 0 || flag)"],
    [5, "logical-op", "||", "&&"],
  ]);
  const first = mutants[0];
  expect(first).toBeDefined();
  if (first !== undefined) {
    expect(applyMutant(source, first)).toContain("if (!(a > 0 && flag))");
  }
});

test("mutationPlan prioritizes exact branch-line hits fastest-first, falls back to file-ran, and formats plan and report", () => {
  const group: TestGroup = { command: "node {test} --dir={dir} --prov={provider}", under: ["oracle"] };
  const file = "src/core/readings/classify.ts";
  const otherFile = "src/core/readings/fallback.ts";
  const mutants = [
    ...extractBranchMutants(file, "export const f = (x: boolean): number => (x ? 1 : 0);\n"),
    ...extractBranchMutants(otherFile, "export const g = (x: boolean): number => (x ? 1 : 0);\n"),
  ];
  const verdicts = [
    {
      test: "oracle/app/slow.test.ts",
      group,
      verdict: {
        check: "test:oracle/app/slow.test.ts",
        seconds: 4.0,
        states: {},
        ran: { [file]: ["f@1"], [otherFile]: ["g@1"] },
        branches: { [file]: { hit: ["1:0:0", "1:0:1"], missed: [] } },
      },
    },
    {
      test: "oracle/app/fast.test.ts",
      group,
      verdict: {
        check: "test:oracle/app/fast.test.ts",
        seconds: 0.5,
        states: {},
        ran: { [file]: ["f@1"] },
        branches: { [file]: { hit: ["1:0:1"], missed: [] } },
      },
    },
    {
      test: "oracle/app/fast-focused.test.ts",
      group,
      verdict: {
        check: "test:oracle/app/fast-focused.test.ts",
        seconds: 0.8,
        states: {},
        ran: { [file]: ["f@1"] },
        branches: { [file]: { hit: ["1:0:0", "1:0:1"], missed: [] } },
      },
    },
    {
      test: "oracle/app/miss-line.test.ts",
      group,
      verdict: {
        check: "test:oracle/app/miss-line.test.ts",
        seconds: 0.1,
        states: {},
        ran: { [file]: ["f@1"] },
        branches: { [file]: { hit: ["9:0:0"], missed: [] } },
      },
    },
  ];

  const planned = mutationPlan(mutants, verdicts, 2);
  expect(planned[0]?.tests).toEqual([
    { test: "oracle/app/fast-focused.test.ts", seconds: 0.8, matchedBy: "branch-line", lineArms: 2, fileBranches: 2 },
    { test: "oracle/app/slow.test.ts", seconds: 4.0, matchedBy: "branch-line", lineArms: 2, fileBranches: 2 },
  ]);
  expect(planned[1]?.tests).toEqual([
    { test: "oracle/app/slow.test.ts", seconds: 4.0, matchedBy: "file-ran", lineArms: 0, fileBranches: 1 },
  ]);
  expect(mutationCommand(group, "oracle/app/fast.test.ts", "/tmp/dir", "/tmp/prov.mjs")).toBe(
    "node oracle/app/fast.test.ts --dir=/tmp/dir --prov=/tmp/prov.mjs",
  );
  const vitestGroup: TestGroup = {
    command:
      "vitest run {tests} --coverage.enabled --coverage.all=false --coverage.provider=custom --coverage.customProviderModule={provider} --coverage.reporter=lcovonly --coverage.reportsDirectory={dir}",
    under: ["oracle"],
  };
  expect(mutationCommand(vitestGroup, "oracle/app/a.test.ts", "/tmp/dir", "/tmp/prov.mjs")).toBe(
    "vitest run oracle/app/a.test.ts",
  );
  expect(
    mutationCommand(vitestGroup, ["oracle/app/a.test.ts", "oracle/app/b.test.ts"], "/tmp/dir", "/tmp/prov.mjs"),
  ).toBe("vitest run oracle/app/a.test.ts oracle/app/b.test.ts --bail=1");
  expect(formatMutationPlan([file, otherFile], planned)).toContain("Kit mutate (dry-run): 2 branch mutants");

  const firstMutant = mutants[0];
  const secondMutant = mutants[1];
  expect(firstMutant).toBeDefined();
  expect(secondMutant).toBeDefined();
  if (firstMutant !== undefined && secondMutant !== undefined) {
    const report = summarizeMutations(
      [file, otherFile],
      [
        { mutant: firstMutant, status: "killed", killedBy: "oracle/app/fast.test.ts", testedCount: 1, seconds: 0.4 },
        { mutant: secondMutant, status: "survived", testedCount: 1, seconds: 0.5 },
      ],
      0.9,
    );
    expect(report.score).toBe(50);
    const formatted = formatMutationReport(report);
    expect(formatted).toContain("Kit mutate: 1/2 killed (50.0%), 1 survived, 0 uncovered");
    expect(formatted).toContain("Surviving mutants");
  }
});

test("mutateRun kills asserted branches, reports surviving unasserted branches, and always restores the file", async () => {
  const root = `${workspace.root}/app`;
  const targetRel = "src/core/readings/score.mjs";
  const testRel = "oracle/app/score.test.mjs";
  const originalSource = [
    "export function score(n) {",
    "  if (n > 10) return 10;",
    "  if (n < 0) return n;",
    "  return n;",
    "}",
    "",
  ].join("\n");
  const testSource = [
    'import assert from "node:assert/strict";',
    'import { score } from "../../src/core/readings/score.mjs";',
    "assert.equal(score(15), 10);",
    "assert.equal(score(5), 5);",
    "assert.equal(score(-2), -2);",
    "",
  ].join("\n");
  const configSource = [
    "# Config",
    "```yaml",
    "app: sample",
    "roots:",
    "  src: src",
    "  spec: spec",
    "  oracle: oracle",
    "verify:",
    "  checks: []",
    "  tests:",
    "    command: node {test}",
    "    under: oracle/",
    "```",
    "",
  ].join("\n");

  workspace.write({
    "app/package.json": JSON.stringify({ name: "sample", type: "module" }),
    "app/kit/config.md": configSource,
    [`app/${targetRel}`]: originalSource,
    [`app/${testRel}`]: testSource,
  });

  const store = evidenceStore.directory(root);
  const runtime = runtimeUnder(toolchain.runtime(root), {});
  const scripts = toolchain.scripts(root);
  const line = testLine("node {test}", testRel, []);
  const effectiveRuntime = runtimeOf(line, runtime, scripts);
  const kind = verdictKind(`test:${testRel}`, line, effectiveRuntime);
  evidenceStore.write(
    store,
    kind,
    "seed-verdict",
    JSON.stringify({
      check: `test:${testRel}`,
      seconds: 0.1,
      states: {},
      ran: { [targetRel]: ["score@1"] },
      branches: { [targetRel]: { hit: ["2:0:0", "2:0:1", "3:0:0", "3:0:1"], missed: [] } },
      execution: { complete: true, runtime: effectiveRuntime, loaded: [testRel, targetRel] },
    }),
  );

  const dry = await mutateRun({
    engineRoot: root,
    cwd: root,
    args: ["--root", root, "--config", `${root}/kit/config.md`, "--dry-run", targetRel],
  });
  expect(dry.exitCode).toBe(0);
  expect(dry.stdout).toContain("2 branch mutants across 1 file(s) (2 covered, 0 uncovered)");

  const live = await mutateRun({
    engineRoot: root,
    cwd: root,
    args: ["--root", root, "--config", `${root}/kit/config.md`, "--json", targetRel],
  });
  expect(live.exitCode).toBe(1);
  const report: MutationReport = JSON.parse(live.stdout);
  expect(report.killed).toBe(1);
  expect(report.survived).toBe(1);
  expect(report.uncovered).toBe(0);
  expect(report.outcomes[0]?.status).toBe("killed");
  expect(report.outcomes[0]?.killedBy).toBe(testRel);
  expect(report.outcomes[1]?.status).toBe("survived");
  expect(textFiles.read(`${root}/${targetRel}`)).toBe(originalSource);

  const tighterSource = [
    "export function score(n) {",
    "  if (n > 10) return 10;",
    "  return n;",
    "}",
    "",
  ].join("\n");
  textFiles.write(`${root}/${targetRel}`, tighterSource);
  const clean = await mutateRun({
    engineRoot: root,
    cwd: root,
    args: ["--root", root, "--config", `${root}/kit/config.md`, targetRel],
  });
  expect(clean.exitCode).toBe(0);
  expect(clean.stdout).toContain("Kit mutate: 1/1 killed (100.0%), 0 survived, 0 uncovered");
  expect(textFiles.read(`${root}/${targetRel}`)).toBe(tighterSource);

  const missingFile = await mutateRun({
    engineRoot: root,
    cwd: root,
    args: ["--root", root, "--config", `${root}/kit/config.md`, "src/nope.ts"],
  });
  expect(missingFile.exitCode).toBe(2);
  expect(missingFile.stderr).toContain("does not exist");
});

test("mutateRun batches consecutive {tests} group candidates in one invocation and attributes the failing test", async () => {
  const root = `${workspace.root}/batched`;
  const targetRel = "src/core/readings/check.mjs";
  const passRel = "oracle/app/pass.test.mjs";
  const failRel = "oracle/app/fail.test.mjs";
  const runnerRel = "runner.mjs";
  const runnerSource = [
    "import { pathToFileURL } from 'node:url';",
    "for (const file of process.argv.slice(2)) {",
    "  try {",
    "    await import(pathToFileURL(file).href);",
    "  } catch (err) {",
    "    console.error(`FAIL ${file}: ${err.message}`);",
    "    process.exit(1);",
    "  }",
    "}",
    "",
  ].join("\n");
  const configSource = [
    "# Config",
    "```yaml",
    "app: batched",
    "roots: { src: src, spec: spec, oracle: oracle }",
    "verify:",
    "  checks: []",
    "  tests:",
    "    command: node runner.mjs {tests} --dir={dir} --prov={provider}",
    "    under: oracle/",
    "```",
    "",
  ].join("\n");
  workspace.write({
    "batched/package.json": JSON.stringify({ name: "batched", type: "module" }),
    "batched/kit/config.md": configSource,
    [`batched/${runnerRel}`]: runnerSource,
    [`batched/${targetRel}`]: "export const check = (x) => (x > 0 ? 1 : 0);\n",
    [`batched/${passRel}`]: "import { check } from '../../src/core/readings/check.mjs';\nvoid check(1); void check(-1);\n",
    [`batched/${failRel}`]:
      "import { check } from '../../src/core/readings/check.mjs';\nif (check(5) !== 1) throw new Error('bad');\n",
  });

  const store = evidenceStore.directory(root);
  const runtime = runtimeUnder(toolchain.runtime(root), {});
  const scripts = toolchain.scripts(root);
  const cmd = "node runner.mjs {tests} --dir={dir} --prov={provider}";
  for (const [rel, sec] of [
    [passRel, 0.1],
    [failRel, 0.2],
  ] as const) {
    const line = testLine(cmd, rel, []);
    const eff = runtimeOf(line, runtime, scripts);
    evidenceStore.write(
      store,
      verdictKind(`test:${rel}`, line, eff),
      `seed-${rel}`,
      JSON.stringify({
        check: `test:${rel}`,
        seconds: sec,
        states: {},
        ran: { [targetRel]: ["check@1"] },
        branches: { [targetRel]: { hit: ["1:0:0", "1:0:1"], missed: [] } },
        execution: { complete: true, runtime: eff, loaded: [rel, targetRel] },
      }),
    );
  }

  const res = await mutateRun({
    engineRoot: root,
    cwd: root,
    args: ["--root", root, "--config", `${root}/kit/config.md`, "--json", targetRel],
  });
  expect(res.exitCode).toBe(0);
  const report: MutationReport = JSON.parse(res.stdout);
  expect(report.killed).toBe(1);
  expect(report.outcomes[0]?.killedBy).toBe(failRel);
  expect(report.outcomes[0]?.testedCount).toBe(2);
});

