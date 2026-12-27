import { gate } from "../../core/compositions/gate.js";
import type { CommandRequest, CommandResponse } from "../../core/primitives/command.js";
import type { DebtPolicy } from "../../core/primitives/debt-policy.js";
import type { Verdict } from "../../core/primitives/verdict.js";
import { baselineFiles, mergedBaseline } from "../../core/readings/baseline-files.js";
import { kitCheckPaths } from "../../core/readings/check-paths.js";
import { debtPolicyFindings, debtPolicyOf } from "../../core/readings/debt-comparison.js";
import { debtSummary } from "../../core/readings/debt-summary.js";
import { invocationPasses } from "../../core/readings/invocation-passes.js";
import { independentRuns } from "../../core/readings/independent-runs.js";
import { claimRuns } from "../../core/readings/claim-runs.js";
import { exportGroups } from "../../core/readings/export-groups.js";
import { engineLine, engineMap } from "../../core/readings/engine-map.js";
import { claimReach } from "../../core/readings/proof-reach.js";
import { proofOf } from "../../core/readings/placement-of.js";
import { paidDebt, ratchetFindings, reasonOf, startupCheckRoots, tightenedBaseline } from "../../core/readings/ratchet.js";
import { scopeAdoption, enforcedScopes, recordedScopes, scopesFileOf } from "../../core/readings/scope-adoption.js";
import { engagedRules } from "../../core/readings/rule-switch.js";
import { capabilityModules, testGroups } from "../../core/readings/test-groups.js";
import { measureFindings, measureKeyPrefix } from "../../core/readings/test-measures.js";
import { holding, keptRuns, runtimeOf, runtimeUnder, verdictKind, verdictOf } from "../../core/readings/verdict-reuse.js";
import { testLine } from "../../core/readings/verification-configuration.js";
import { evidenceStore } from "../adapters/evidence-store.js";
import { processes } from "../adapters/processes.js";
import { stopwatch } from "../adapters/stopwatch.js";
import { textFiles } from "../adapters/text-files.js";
import { toolchain } from "../adapters/toolchain.js";
import { heldStates } from "./held-state.js";
import { readConfig } from "./read-config.js";
import { readStoredSnapshot } from "./read-snapshot.js";

function baselineTexts(path: string, optional: boolean): { path: string; text: string }[] {
  if (!textFiles.exists(path)) {
    if (optional) return [];
    throw new Error(`The baseline ${path} does not exist.`);
  }
  return path.endsWith(".json") ? [{ path, text: textFiles.read(path) }] : textFiles.entries(path)
    .filter((entry) => entry.file && entry.name.endsWith(".json"))
    .map((entry) => ({ path: `${path}/${entry.name}`, text: textFiles.read(`${path}/${entry.name}`) }));
}

export async function runCheck({ engineRoot, args, cwd }: CommandRequest): Promise<CommandResponse> {
  let stdout = "";
  let stderr = "";
  const { root, configPath, baselinePath, evidencePath, referencePath, footprintPath } = kitCheckPaths(args, engineRoot, cwd);
  let policy: DebtPolicy;
  try {
    policy = debtPolicyOf(args, footprintPath === undefined ? [] : JSON.parse(textFiles.read(footprintPath)));
    if (policy.mode === "paydown" && referencePath === undefined)
      throw new Error("Paydown requires --baseline-reference with the approved baseline.");
  } catch (error) {
    return { stdout, stderr: `Kit debt: ${error instanceof Error ? error.message : String(error)}\n`, exitCode: 2 };
  }
  const loaded = readConfig(configPath);
  if ("failure" in loaded) return loaded.failure;
  const { config } = loaded;
  const store = evidenceStore.directory(root);
  const started = stopwatch.now();
  const { snapshot, receipt: extraction } = readStoredSnapshot(
    root,
    config,
    args.includes("--fresh")
      ? undefined
      : {
          reuse: evidenceStore.at(store),
          engine: toolchain.extraction(engineRoot),
        },
  );
  if (!args.includes("--fresh")) evidenceStore.prune(store);
  const groups = config.verify?.tests ?? [];
  const records = groups.length > 0 && groups.every((group) => group.command.includes("{dir}"));
  const runtime = runtimeUnder(toolchain.runtime(root), Object.fromEntries((config.verify?.env ?? []).map((name) => [name, processes.environment(name)])));
  const scripts = toolchain.scripts(root);
  const kit = toolchain.kit(engineRoot, root);
  const states = new Map<string, string>();
  const held = heldStates(root, kit, config.proofs?.branches === true);
  held.mark(`${store}/scratch/check-${Math.trunc(stopwatch.now() * 1000)}`);
  const tests = snapshot.files.filter((file) => file.type === "test").map((file) => file.path);
  const chosen = testGroups(tests, groups, groups.some((group) => group.reaching !== undefined || group.capabilities !== undefined) ? snapshot.imports : [], capabilityModules(config));
  const commands = new Map(tests.flatMap((test): [string, string][] => {
    const group = chosen.get(test);
    const command = group === undefined ? undefined : groups[group]?.command;
    return command === undefined ? [] : [[test, testLine(command, test, group === undefined ? [] : groups[group]?.contexts)]];
  }));
  let invocation: ReadonlyMap<string, Verdict> | undefined;
  try {
    invocation = evidencePath === undefined ? undefined : invocationPasses(textFiles.readChunks(evidencePath), root, runtime, scripts, commands);
  } catch (error) {
    return { stdout, stderr: `Kit evidence: ${error instanceof Error ? error.message : String(error)}\n`, exitCode: 2 };
  }
  const passes = new Map(tests.map((test) => {
    const command = commands.get(test);
    const supplied = invocation?.get(test);
    const verdicts = invocation !== undefined ? supplied === undefined ? [] : [supplied] : command === undefined ? [] :
      evidenceStore.entries(store, verdictKind(`test:${test}`, command, runtimeOf(command, runtime, scripts)))
        .flatMap((text) => verdictOf(text) ?? [])
        .filter((verdict) => verdict.execution === undefined || verdict.execution.runtime === runtimeOf(command, runtime, scripts));
    for (const verdict of verdicts)
      for (const path of Object.keys(verdict.states))
        if (!states.has(path)) states.set(path, held.state(path));
    return [test, holding(verdicts, states)] as const;
  }));
  if (invocation !== undefined)
    for (const test of invocation.keys())
      if (passes.get(test) === undefined)
        return { stdout, stderr: `Kit evidence: ${test}'s inputs changed since this invocation ran.\n`, exitCode: 2 };
  const { runs, waiting } = keptRuns(passes);
  const independent = independentRuns(snapshot, runs);
  const uncaptured = tests.filter((test) => !Object.hasOwn(independent.tests, test));
  const uncertain = new Set(uncaptured.flatMap((test) => {
    const proof = proofOf(test, config.oracleRoot);
    return proof === null ? [] : [`${config.specRoot}/${proof.topic}.md:${proof.anchor}`];
  }));
  const read = stopwatch.now();
  const result = gate({ ...snapshot, runs }, config);
  const receipt = { ...extraction, seconds: (read - started) / 1000, checkSeconds: (stopwatch.now() - read) / 1000 };
  const checked = { result, receipt };
  const liveSnapshot = {
    ...snapshot,
    claims: (snapshot.claims ?? []).filter((claim) => claim.state?.kind !== "target"),
  };
  const reached = claimReach(liveSnapshot);
  const resting = [
    ...claimRuns(liveSnapshot, runs).filter(({ module, naming }) =>
      [...uncertain].some((claim) => naming.has(claim) || reached.get(claim)?.files.has(module)),
    ).map(({ module }) => `R4:excerpt-cohesion:${module}:`),
    ...(["ungoverned-function", "ungoverned-branch", "excerpt-cohesion"] as const).flatMap((rule) => {
      const setting = config.rules?.[rule];
      if (setting === undefined) return [];
      return "off" in setting
        ? [`R4:${rule}:`]
        : result.browserModules.map((module) => `R4:${rule}:${module}:`);
    }),
    ...tests.filter((test) => passes.get(test) === undefined).map(measureKeyPrefix),
  ];
  const { placedPaths, imports, requiredLimits } = checked.result;
  const findings = [...checked.result.findings, ...measureFindings(passes)];
  const single = baselinePath.endsWith(".json");
  const report = args.includes("--report");
  const summary = args.includes("--summary");
  const kept = baselineTexts(baselinePath, report || summary || !single);
  const recorded = mergedBaseline(kept);
  const ceilings = config.measures ?? {};
  const retired = snapshot.terms.flatMap((term) => term.retired);
  const retiring = (snapshot.claims ?? [])
    .filter((claim) => claim.state?.kind === "retiring")
    .map((claim) => claim.anchor);
  const scopesOf = (path: string): string[] => {
    const file = scopesFileOf(path);
    return recordedScopes(textFiles.exists(file) ? textFiles.read(file) : undefined, file);
  };
  let tightened: Record<string, unknown> = recorded;
  let compared: ReturnType<typeof debtPolicyFindings> = [];
  try {
    tightened = tightenedBaseline(recorded, findings, resting, ceilings, scopeAdoption(findings.map((item) => item.debtKey), config, scopesOf(baselinePath), retired, retiring));
  } catch (error) {
    return { stdout, stderr: `Kit debt: ${error instanceof Error ? error.message : String(error)}\n`, exitCode: 2 };
  }
  const left = !report && !summary && args.includes("--tighten") ? tightened : recorded;
  try {
    if (referencePath !== undefined)
      compared = debtPolicyFindings(
        findings, left, mergedBaseline(baselineTexts(referencePath, false)), policy, resting, ceilings,
        scopeAdoption(Object.keys(left), config, scopesOf(referencePath), retired, retiring),
      );
  } catch (error) {
    return { stdout, stderr: `Kit debt: ${error instanceof Error ? error.message : String(error)}\n`, exitCode: 2 };
  }
  if (summary) {
    return {
      stdout:
        stdout +
        debtSummary(findings, config.app, {
          waitingTests: waiting.length,
          unrecorded: !records && engagedRules(config).length > 0,
        }),
      stderr,
      exitCode: 0,
    };
  }
  if (report) {
    const reasoned = findings.map((item) => {
      const reason = reasonOf(recorded, item.debtKey);
      return reason === undefined ? item : { ...item, reason };
    });
    const stale = paidDebt(recorded, findings, resting);
    return { stdout: stdout + JSON.stringify({ findings: reasoned, stale, exportGroups: exportGroups(snapshot), ...(referencePath === undefined ? {} : { policyFailures: compared }), receipt: checked.receipt }, null, 2) + "\n", stderr, exitCode: 0 };
  }
  const ratcheted = ratchetFindings(findings, left, placedPaths, imports, startupCheckRoots(config), ceilings);
  const failures = [...new Map([...ratcheted, ...requiredLimits, ...compared].map((item) => [item.debtKey, item])).values()];
  if (args.includes("--tighten")) {
    if (single) {
      const text = JSON.stringify(tightened, null, 2) + "\n";
      if (text !== JSON.stringify(recorded, null, 2) + "\n") textFiles.write(baselinePath, text);
    } else {
      const files = baselineFiles(baselinePath, tightened);
      for (const { path } of kept) if (!files.has(path)) textFiles.remove(path);
      for (const [path, text] of files) if (kept.find((file) => file.path === path)?.text !== text) textFiles.write(path, text);
    }
    const scopes = `${JSON.stringify(enforcedScopes(config, retired, retiring))}\n`;
    const marker = scopesFileOf(baselinePath);
    if (textFiles.exists(baselinePath) && (!textFiles.exists(marker) || textFiles.read(marker) !== scopes))
      textFiles.write(marker, scopes);
  }
  const failing = new Set(failures.map((item) => item.debtKey));
  const paid = paidDebt(left, findings, resting).filter((item) => !failing.has(item.debtKey));
  const counts: Record<string, number> = {};
  for (const item of findings) {
    const key = `${item.category}:${item.debtKey.split(":")[1]}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  stdout += "Kit check " + JSON.stringify({ ...(config.app === undefined ? {} : { app: config.app }), debtMode: policy.mode, counts, receipt: checked.receipt }) + "\n";
  for (const rule of ["ungoverned-function", "excerpt-cohesion"] as const) {
    const setting = config.rules?.[rule];
    if (setting === undefined) continue;
    stdout += "off" in setting
      ? `Kit runs: ${rule} is switched off: ${setting.off}\n`
      : `Kit runs: ${rule} is switched off on browser modules: ${setting.reason}\n`;
  }
  const splits = exportGroups(snapshot);
  if (splits.length > 0)
    stdout += `Kit groups: ${splits.length} placed modules hold two or more groups of exports imported apart; \`kit check --report\` lists them.\n`;
  const engines = engineMap(liveSnapshot);
  if (engines !== undefined) stdout += engineLine(engines);
  if (!records && engagedRules(config).length > 0)
    stdout += "Kit runs: execution obligations are not established; configure a recording test command with {dir} and run `kit verify`.\n";
  if (waiting.length > 0)
    stdout += `Kit runs: ${waiting.length} tests have no current execution evidence; unproved functions remain obligations. Run \`kit verify\`.\n`;
  for (const item of findings.filter((item) => item.category === "pending"))
    stdout += "Kit pending " + item.debtKey + ": " + (item.reason ?? "") + "\n";
  for (const item of findings.filter((item) => item.category === "checker-limit"))
    stdout += "Kit limit " + item.debtKey + ": " + item.limit + "\n";
  for (const item of [...failures, ...paid]) stderr += item.debtKey + ": " + item.fix + "\n";
  return { stdout, stderr, exitCode: failures.length + paid.length > 0 ? 1 : 0 };
}
