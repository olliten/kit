import type { TestGroup } from "../primitives/default-config.js";
import type {
  BranchMutant,
  MutantCandidateTest,
  MutationOutcome,
  MutationReport,
  MutationTarget,
} from "../primitives/mutation.js";
import type { Verdict } from "../primitives/verdict.js";
import { normalizedPath } from "./config-values.js";
import { testLine } from "./verification-configuration.js";

export interface MutateArgs {
  readonly root: string;
  readonly configPath: string;
  readonly files: readonly string[];
  readonly limit?: number;
  readonly maxTests: number;
  readonly json: boolean;
  readonly dryRun: boolean;
}

export interface IndexedVerdict {
  readonly test: string;
  readonly verdict: Verdict;
  readonly group: TestGroup;
}

const DEFAULT_MAX_TESTS = 5;

function parsePositiveInt(raw: string | undefined, flag: string): number {
  if (raw === undefined || !/^[1-9]\d*$/.test(raw))
    throw new Error(`mutate: ${flag} requires a positive whole number.`);
  return Number(raw);
}

export function parseMutateArgs(args: readonly string[], engineRoot: string, cwd: string): MutateArgs {
  let rootArg: string | undefined;
  let configArg: string | undefined;
  let limit: number | undefined;
  let maxTests = DEFAULT_MAX_TESTS;
  let json = false;
  let dryRun = false;
  const rawFiles: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === undefined) continue;
    if (arg === "--root") rootArg = args[++i];
    else if (arg.startsWith("--root=")) rootArg = arg.slice("--root=".length);
    else if (arg === "--config") configArg = args[++i];
    else if (arg.startsWith("--config=")) configArg = arg.slice("--config=".length);
    else if (arg === "--limit") limit = parsePositiveInt(args[++i], "--limit");
    else if (arg.startsWith("--limit=")) limit = parsePositiveInt(arg.slice("--limit=".length), "--limit");
    else if (arg === "--max-tests") maxTests = parsePositiveInt(args[++i], "--max-tests");
    else if (arg.startsWith("--max-tests=")) maxTests = parsePositiveInt(arg.slice("--max-tests=".length), "--max-tests");
    else if (arg === "--json") json = true;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg.startsWith("-")) throw new Error(`mutate: unknown option ${arg}.`);
    else rawFiles.push(arg);
  }

  if (rootArg !== undefined && configArg === undefined)
    throw new Error("mutate: a different governed root requires its --config path.");
  if (rawFiles.length === 0)
    throw new Error("mutate: name at least one TypeScript source file to mutate.");

  const resolveAt = (path: string): string => normalizedPath(path.startsWith("/") ? path : `${cwd}/${path}`);
  const root = rootArg === undefined ? engineRoot : resolveAt(rootArg);
  const configPath = configArg === undefined ? `${engineRoot}/self-config.md` : resolveAt(configArg);
  const rootPrefix = `${root}/`;
  const files = [
    ...new Set(
      rawFiles.map((file) => {
        const abs = resolveAt(file);
        if (abs.startsWith(rootPrefix)) return abs.slice(rootPrefix.length);
        const rel = normalizedPath(file);
        if (rel.startsWith("/") || rel.split("/").includes(".."))
          throw new Error(`mutate: target ${file} must lie inside the governed root ${root}.`);
        return rel;
      }),
    ),
  ];

  return {
    root,
    configPath,
    files,
    ...(limit === undefined ? {} : { limit }),
    maxTests,
    json,
    dryRun,
  };
}

function byPriority(a: MutantCandidateTest, b: MutantCandidateTest): number {
  return (
    b.lineArms - a.lineArms ||
    a.seconds - b.seconds ||
    a.fileBranches - b.fileBranches ||
    (a.test < b.test ? -1 : a.test > b.test ? 1 : 0)
  );
}

export function mutationPlan(
  mutants: readonly BranchMutant[],
  verdicts: readonly IndexedVerdict[],
  maxTests: number,
): MutationTarget[] {
  const byFileLine = new Map<string, Map<number, MutantCandidateTest[]>>();
  const byFileRan = new Map<string, MutantCandidateTest[]>();

  for (const { test, verdict } of verdicts) {
    for (const [file, hits] of Object.entries(verdict.branches ?? {})) {
      const fileBranches = hits.hit.length;
      const armsByLine = new Map<number, Set<string>>();
      for (const raw of hits.hit) {
        const sep = raw.indexOf(":");
        if (sep <= 0) continue;
        const line = Number(raw.slice(0, sep));
        if (!Number.isFinite(line)) continue;
        const arms = armsByLine.get(line) ?? new Set<string>();
        arms.add(raw);
        armsByLine.set(line, arms);
      }
      for (const [line, arms] of armsByLine) {
        const lines = byFileLine.get(file) ?? new Map<number, MutantCandidateTest[]>();
        const list = lines.get(line) ?? [];
        list.push({
          test,
          seconds: verdict.seconds,
          matchedBy: "branch-line",
          lineArms: arms.size,
          fileBranches,
        });
        lines.set(line, list);
        byFileLine.set(file, lines);
      }
    }
    for (const [file, fns] of Object.entries(verdict.ran ?? {})) {
      if (fns.length === 0) continue;
      const list = byFileRan.get(file) ?? [];
      list.push({
        test,
        seconds: verdict.seconds,
        matchedBy: "file-ran",
        lineArms: 0,
        fileBranches: fns.length,
      });
      byFileRan.set(file, list);
    }
  }

  for (const lines of byFileLine.values()) for (const list of lines.values()) list.sort(byPriority);
  for (const list of byFileRan.values()) list.sort(byPriority);

  return mutants.map((mutant) => {
    const exact = byFileLine.get(mutant.file)?.get(mutant.line) ?? [];
    const candidates = exact.length > 0 ? exact : (byFileRan.get(mutant.file) ?? []);
    return { mutant, tests: candidates.slice(0, maxTests) };
  });
}

export function applyMutant(source: string, mutant: BranchMutant): string {
  return source.slice(0, mutant.start) + mutant.replacement + source.slice(mutant.end);
}

const COVERAGE_FLAG = /\s+--coverage(?:\.[\w-]+)?(?:=\S+)?/g;

export function mutationCommand(
  group: TestGroup,
  tests: string | readonly string[],
  scratchDir: string,
  providerPath: string,
): string {
  const list = typeof tests === "string" ? [tests] : tests;
  const raw = testLine(group.command, list.join(" "), group.contexts)
    .replaceAll("{dir}", scratchDir)
    .replaceAll("{provider}", providerPath);
  const stripped = raw.replace(COVERAGE_FLAG, "");
  return stripped !== raw && list.length > 1 ? `${stripped} --bail=1` : stripped;
}

export function summarizeMutations(
  files: readonly string[],
  outcomes: readonly MutationOutcome[],
  seconds: number,
): MutationReport {
  const mutants = outcomes.length;
  let killed = 0;
  let survived = 0;
  let uncovered = 0;
  for (const outcome of outcomes) {
    if (outcome.status === "killed") killed += 1;
    else if (outcome.status === "survived") survived += 1;
    else uncovered += 1;
  }
  const score = mutants === 0 ? 100 : Math.round((killed / mutants) * 1000) / 10;
  return { files, mutants, killed, survived, uncovered, score, outcomes, seconds };
}

function compactSnippet(text: string): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length <= 60 ? single : `${single.slice(0, 57)}...`;
}

export function formatMutationPlan(files: readonly string[], targets: readonly MutationTarget[]): string {
  const covered = targets.filter((t) => t.tests.length > 0).length;
  const uncovered = targets.length - covered;
  const lines = [
    `Kit mutate (dry-run): ${targets.length} branch mutants across ${files.length} file(s) (${covered} covered, ${uncovered} uncovered)`,
  ];
  for (const { mutant, tests } of targets) {
    const picked =
      tests.length === 0
        ? "no covering verdict"
        : tests.map((t) => `${t.test} (${t.seconds.toFixed(1)}s, ${t.matchedBy})`).join(", ");
    lines.push(
      `  ${mutant.file}:${mutant.line}:${mutant.column} [${mutant.kind}] ${compactSnippet(mutant.original)} -> ${compactSnippet(mutant.replacement)} | ${picked}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

export function formatMutationReport(report: MutationReport): string {
  const lines = [
    `Kit mutate: ${report.killed}/${report.mutants} killed (${report.score.toFixed(1)}%), ${report.survived} survived, ${report.uncovered} uncovered in ${report.seconds.toFixed(1)}s`,
  ];
  const surviving = report.outcomes.filter((o) => o.status === "survived");
  if (surviving.length > 0) {
    lines.push("", "Surviving mutants (branch had no observable effect on covering proofs):");
    for (const { mutant, testedCount } of surviving)
      lines.push(
        `  ${mutant.file}:${mutant.line}:${mutant.column} [${mutant.kind}] ${compactSnippet(mutant.original)} -> ${compactSnippet(mutant.replacement)} (${testedCount} test(s) passed)`,
      );
  }
  const missing = report.outcomes.filter((o) => o.status === "uncovered");
  if (missing.length > 0) {
    lines.push("", "Uncovered mutants (no held verdict executed this branch):");
    for (const { mutant } of missing)
      lines.push(
        `  ${mutant.file}:${mutant.line}:${mutant.column} [${mutant.kind}] ${compactSnippet(mutant.original)} -> ${compactSnippet(mutant.replacement)}`,
      );
  }
  return `${lines.join("\n")}\n`;
}
