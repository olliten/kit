import ts from "typescript";
import { configuredKit, kitConfig } from "../../core/compositions/kit-configuration.js";
import type { CommandRequest, CommandResponse } from "../../core/primitives/command.js";
import { DEFAULT_CONFIG, type TestGroup } from "../../core/primitives/default-config.js";
import type { BranchMutant, MutationOutcome } from "../../core/primitives/mutation.js";
import { digest } from "../../core/readings/fact-keys.js";
import {
  type IndexedVerdict,
  applyMutant,
  formatMutationPlan,
  formatMutationReport,
  mutationCommand,
  mutationPlan,
  parseMutateArgs,
  summarizeMutations,
} from "../../core/readings/mutation-plan.js";
import { runtimeOf, runtimeUnder, verdictKind, verdictOf } from "../../core/readings/verdict-reuse.js";
import { testLine } from "../../core/readings/verification-configuration.js";
import { coverageProvider } from "../adapters/coverage-provider.mjs";
import { evidenceStore } from "../adapters/evidence-store.js";
import { processes } from "../adapters/processes.js";
import { stopwatch } from "../adapters/stopwatch.js";
import { textFiles } from "../adapters/text-files.js";
import { toolchain } from "../adapters/toolchain.js";

const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

export function extractBranchMutants(file: string, text: string): BranchMutant[] {
  const kind = file.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : file.endsWith(".jsx")
      ? ts.ScriptKind.JSX
      : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const mutants: BranchMutant[] = [];
  let seq = 0;
  const add = (
    node: ts.Node,
    mutantKind: BranchMutant["kind"],
    original: string,
    replacement: string,
  ): void => {
    const start = node.getStart(sf);
    const end = node.getEnd();
    const pos = sf.getLineAndCharacterOfPosition(start);
    seq += 1;
    mutants.push({
      id: `${file}:${pos.line + 1}:${pos.character + 1}:${seq}`,
      file,
      line: pos.line + 1,
      column: pos.character + 1,
      start,
      end,
      kind: mutantKind,
      original,
      replacement,
    });
  };
  const isBoolLiteral = (expr: ts.Expression): boolean =>
    expr.kind === ts.SyntaxKind.TrueKeyword || expr.kind === ts.SyntaxKind.FalseKeyword;
  const visit = (node: ts.Node): void => {
    if (ts.isTypeNode(node)) return;
    if (ts.isIfStatement(node) && !isBoolLiteral(node.expression)) {
      const original = node.expression.getText(sf);
      add(node.expression, "if-condition", original, `!(${original})`);
    } else if (ts.isConditionalExpression(node) && !isBoolLiteral(node.condition)) {
      const original = node.condition.getText(sf);
      add(node.condition, "ternary-condition", original, `!(${original})`);
    } else if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken)
        add(node.operatorToken, "logical-op", "&&", "||");
      else if (op === ts.SyntaxKind.BarBarToken)
        add(node.operatorToken, "logical-op", "||", "&&");
      else if (op === ts.SyntaxKind.QuestionQuestionToken)
        add(node, "nullish-coalesce", node.getText(sf), `(${node.right.getText(sf)})`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return mutants;
}

function discoverTests(root: string, under: readonly string[]): string[] {
  const found = new Set<string>();
  const walk = (folder: string): void => {
    const abs = `${root}/${folder}`;
    if (!textFiles.exists(abs)) return;
    for (const entry of textFiles.entries(abs)) {
      const rel = `${folder}/${entry.name}`;
      if (entry.directory) walk(rel);
      else if (entry.file && TEST_FILE.test(entry.name)) found.add(rel);
    }
  };
  for (const dir of under) walk(dir.replace(/\/+$/, ""));
  return [...found].sort();
}

function loadIndexedVerdicts(
  root: string,
  store: string,
  groups: readonly TestGroup[],
  envNames: readonly string[],
): IndexedVerdict[] {
  const runtime = runtimeUnder(
    toolchain.runtime(root),
    Object.fromEntries(envNames.map((name) => [name, processes.environment(name)])),
  );
  const scripts = toolchain.scripts(root);
  const tests = discoverTests(
    root,
    groups.flatMap((group) => group.under),
  );
  const indexed: IndexedVerdict[] = [];
  for (const test of tests) {
    for (const group of groups) {
      if (!group.under.some((dir) => test.startsWith(`${dir.replace(/\/+$/, "")}/`))) continue;
      const line = testLine(group.command, test, group.contexts);
      const effectiveRuntime = runtimeOf(line, runtime, scripts);
      const kind = verdictKind(`test:${test}`, line, effectiveRuntime);
      let matched = false;
      for (const entry of evidenceStore.newest(store, kind)) {
        const text = entry.text();
        if (text === undefined) continue;
        const verdict = verdictOf(text);
        if (verdict === null) continue;
        if (verdict.execution !== undefined && verdict.execution.runtime !== effectiveRuntime) continue;
        indexed.push({ test, verdict, group });
        matched = true;
        break;
      }
      if (matched) break;
    }
  }
  return indexed;
}

export async function mutateRun({ engineRoot, args, cwd }: CommandRequest): Promise<CommandResponse> {
  let parsed;
  try {
    parsed = parseMutateArgs(args, engineRoot, cwd);
  } catch (error) {
    return { stdout: "", stderr: `${error instanceof Error ? error.message : String(error)}\n`, exitCode: 2 };
  }
  if (!textFiles.exists(parsed.configPath))
    return { stdout: "", stderr: `Kit config ${parsed.configPath}: file not found.\n`, exitCode: 2 };
  let config;
  try {
    config = configuredKit(DEFAULT_CONFIG, kitConfig(textFiles.read(parsed.configPath)));
  } catch (error) {
    return {
      stdout: "",
      stderr: `Kit config ${parsed.configPath}: ${error instanceof Error ? error.message : String(error)}\n`,
      exitCode: 1,
    };
  }
  const groups = config.verify?.tests ?? [];
  if (groups.length === 0)
    return {
      stdout: "",
      stderr: `Kit config ${parsed.configPath}: declare verify.tests to run kit mutate.\n`,
      exitCode: 2,
    };

  const originals = new Map<string, string>();
  const allMutants: BranchMutant[] = [];
  for (const file of parsed.files) {
    const abs = `${parsed.root}/${file}`;
    if (!textFiles.exists(abs))
      return { stdout: "", stderr: `mutate: target file ${file} does not exist.\n`, exitCode: 2 };
    const text = textFiles.read(abs);
    originals.set(file, text);
    allMutants.push(...extractBranchMutants(file, text));
  }
  const selected = parsed.limit === undefined ? allMutants : allMutants.slice(0, parsed.limit);
  const store = evidenceStore.directory(parsed.root);
  const indexed = loadIndexedVerdicts(parsed.root, store, groups, config.verify?.env ?? []);
  const groupByTest = new Map(indexed.map((entry) => [entry.test, entry.group]));
  const targets = mutationPlan(selected, indexed, parsed.maxTests);

  if (parsed.dryRun) {
    const stdout = parsed.json
      ? `${JSON.stringify({ files: parsed.files, dryRun: true, targets }, null, 2)}\n`
      : formatMutationPlan(parsed.files, targets);
    return { stdout, stderr: "", exitCode: 0 };
  }

  const started = stopwatch.now();
  const scratchDir = `${store}/scratch/mutate-${digest(`${parsed.root}\u0000${started}`)}`;
  textFiles.directory(scratchDir);
  const outcomes: MutationOutcome[] = [];
  try {
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (target === undefined) continue;
      const { mutant, tests } = target;
      if (tests.length === 0) {
        outcomes.push({ mutant, status: "uncovered", testedCount: 0, seconds: 0 });
        continue;
      }
      const abs = `${parsed.root}/${mutant.file}`;
      const original = originals.get(mutant.file) ?? "";
      const mutantStarted = stopwatch.now();
      let killedBy: string | undefined;
      let testedCount = 0;
      processes.progress(`mutate: [${i + 1}/${targets.length}] ${mutant.file}:${mutant.line} (${mutant.kind})`);
      try {
        textFiles.write(abs, applyMutant(original, mutant));
        for (let at = 0; at < tests.length; ) {
          const first = tests[at];
          const group = first === undefined ? undefined : groupByTest.get(first.test);
          if (first === undefined || group === undefined) {
            at += 1;
            continue;
          }
          const batch: string[] = [first.test];
          at += 1;
          if (group.command.includes("{tests}")) {
            while (at < tests.length && groupByTest.get(tests[at]?.test ?? "") === group) {
              const next = tests[at];
              if (next !== undefined) batch.push(next.test);
              at += 1;
            }
          }
          testedCount += batch.length;
          const cmd = mutationCommand(group, batch, scratchDir, coverageProvider.location);
          const [result] = await processes.shells([{ line: cmd, env: {} }], parsed.root);
          if (result !== undefined && result.status !== 0) {
            const output = `${result.stdout}\n${result.stderr}`;
            killedBy = batch.find((test) => output.includes(test)) ?? batch[0];
            break;
          }
        }
      } finally {
        textFiles.write(abs, original);
      }
      const elapsed = (stopwatch.now() - mutantStarted) / 1000;
      outcomes.push(
        killedBy === undefined
          ? { mutant, status: "survived", testedCount, seconds: elapsed }
          : { mutant, status: "killed", killedBy, testedCount, seconds: elapsed },
      );
    }
  } finally {
    textFiles.remove(scratchDir);
  }

  const report = summarizeMutations(parsed.files, outcomes, (stopwatch.now() - started) / 1000);
  const stdout = parsed.json ? `${JSON.stringify(report, null, 2)}\n` : formatMutationReport(report);
  return { stdout, stderr: "", exitCode: report.survived > 0 || report.uncovered > 0 ? 1 : 0 };
}
