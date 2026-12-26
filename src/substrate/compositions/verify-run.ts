import type { CommandRequest, CommandResponse } from "../../core/primitives/command.js";
import type { TestMeasures, Verdict } from "../../core/primitives/verdict.js";
import type { InvocationEvidence } from "../../core/primitives/invocation-evidence.js";
import type { ShardEntry, ShardRecord } from "../../core/primitives/shard-record.js";
import type { ExecutionContext } from "../../core/primitives/runs.js";
import { deferredGroupSelection, discoveryIdentity, verificationSelection } from "../../core/readings/verification-selection.js";
import { runEnv, runEnvKeys, shardMerge, shardRecordOf } from "../../core/readings/shard-merge.js";
import { type ShardWeights, shardOf, shardSplit, shardWeights, splitIdentity } from "../../core/readings/shard-split.js";
import { executionContext, executionContextOf } from "../../core/readings/execution-context.js";
import { invocationChunks, invocationIdentity } from "../../core/readings/invocation-passes.js";
import { batchAttribution } from "../../core/readings/batch-attribution.js";
import { normalizedPath } from "../../core/readings/config-values.js";
import { digest } from "../../core/readings/fact-keys.js";
import { chunkWeight, chunksOf, heaviestFirst, schedule } from "../../core/readings/command-schedule.js";
import { capabilityModules, testGroups } from "../../core/readings/test-groups.js";
import { testMeasures } from "../../core/readings/test-measures.js";
import { testRuns } from "../../core/readings/test-runs.js";
import { ranLines } from "../../core/readings/coverage-report.js";
import { functionsRun } from "../../core/readings/ran-code.js";
import { sharedPath, sharedRefs } from "../../core/readings/shared-passes.js";
import { appPath, heldKey, runtimeUnder, heldKeys, heldPath, holding, loadedBeside, pathUses, runtimeOf, verdictKind, verdictOf } from "../../core/readings/verdict-reuse.js";
import { testLine } from "../../core/readings/verification-configuration.js";
import { calendar } from "../adapters/calendar.js";
import { coverageProvider } from "../adapters/coverage-provider.mjs";
import { evidenceStore } from "../adapters/evidence-store.js";
import { filesystem } from "../adapters/filesystem.js";
import { gitHead } from "../adapters/git-head.js";
import { processes } from "../adapters/processes.js";
import { readRecorder } from "../adapters/read-recorder.mjs";
import { stopwatch } from "../adapters/stopwatch.js";
import { textFiles } from "../adapters/text-files.js";
import { toolchain } from "../adapters/toolchain.js";
import { heldStates } from "./held-state.js";
import { fetchSharedPasses, publishPasses, readSharedPasses } from "./pass-sharing.js";
import { readConfig } from "./read-config.js";
import { testDiscovery } from "./test-discovery.js";
import { readStoredSnapshot } from "./read-snapshot.js";


export async function runVerify({ engineRoot, args, cwd }: CommandRequest): Promise<CommandResponse> {
  const option = (name: string): string | undefined => {
    const index = args.indexOf(`--${name}`);
    const inline = args.find((argument) => argument.startsWith(`--${name}=`));
    return inline !== undefined ? inline.slice(name.length + 3) : index >= 0 ? args[index + 1] : undefined;
  };
  const at = (path: string): string => normalizedPath(path.startsWith("/") ? path : `${cwd}/${path}`);
  const given = option("root");
  const root = given === undefined ? engineRoot : at(given);
  const configPath = option("config") === undefined ? `${engineRoot}/self-config.md` : at(option("config") ?? "");
  const loaded = readConfig(configPath);
  if ("failure" in loaded) return loaded.failure;
  const policy = loaded.config.verify;
  if (policy === undefined)
    return { stdout: "", stderr: `Kit config ${configPath}: declare verify, the gate's checks and tests.\n`, exitCode: 2 };
  const fresh = args.includes("--fresh");
  const started = stopwatch.now();

  const groups = policy.tests ?? [];
  const tests = testDiscovery(root, groups.flatMap((group) => group.under));
  const store = evidenceStore.directory(root);
  let read: ReturnType<typeof readStoredSnapshot>["snapshot"] | undefined;
  const snapshot = () =>
    (read ??= readStoredSnapshot(root, loaded.config, { reuse: evidenceStore.at(store), engine: toolchain.extraction(engineRoot) }).snapshot);
  const found = [...new Set(tests)].sort();
  let selection: ReturnType<typeof verificationSelection>;
  let deferredGroup: string | undefined;
  let shard: ReturnType<typeof shardOf> | undefined;
  let weights: ShardWeights | undefined;
  let head: { readonly commit: string; readonly tree: string } | undefined;
  let env: ReturnType<typeof runEnv> | undefined;
  const merging = args.includes("--merge");
  const mergeAt = args.indexOf("--merge");
  const recordPaths = merging ? args.slice(mergeAt + 1, ((at) => (at < 0 ? args.length : mergeAt + 1 + at))(args.slice(mergeAt + 1).findIndex((argument) => argument.startsWith("--")))) : [];
  try {
    const sharding = args.some((argument) => argument === "--shard" || argument.startsWith("--shard="));
    if (sharding || merging) {
      if (sharding && merging) throw new Error("shard: a run is a shard or a merge, not both.");
      if (args.some((argument) => /^--(?:selection|defer-group|fresh)(?:=|$)/.test(argument)))
        throw new Error(`${merging ? "merge" : "shard"}: cannot combine with a selection, a deferred group or --fresh.`);
      if (sharding && (option("record") === undefined || option("record")?.startsWith("--"))) throw new Error("shard: supply --record <file> for the shard's record.");
      if (merging && recordPaths.length === 0) throw new Error("merge: supply the shard records after --merge.");
      if (merging && args.includes("--plan")) throw new Error("merge: runs no plan; it runs no test.");
      const at = gitHead.of(root);
      if ("failure" in at) throw new Error(`${merging ? "merge" : "shard"}: no commit to hold the run to: ${at.failure}`);
      if (!at.clean) throw new Error(`${merging ? "merge" : "shard"}: the worktree has changes, so no commit and tree name what runs.`);
      head = { commit: at.commit, tree: at.tree };
      const envKeys = runEnvKeys(option("env-keys"));
      env = runEnv(envKeys, Object.fromEntries(envKeys.map((key) => [key, processes.environment(key)])));
    }
    if (sharding) {
      shard = shardOf(option("shard"));
      const weightsPath = option("weights");
      weights = weightsPath === undefined ? undefined : shardWeights(JSON.parse(textFiles.read(at(weightsPath))));
    }
    const path = option("selection");
    const groupOptions = args.flatMap((argument, index) => argument === "--defer-group"
      ? [args[index + 1]]
      : argument.startsWith("--defer-group=") ? [argument.slice("--defer-group=".length)] : []);
    const [id] = groupOptions;
    if (groupOptions.length > 1 || (groupOptions.length === 1 && (id === undefined || !id.trim())))
      throw new Error("defer-group: supply one declared group id, once.");
    deferredGroup = id;
    if (deferredGroup !== undefined && args.some((argument) => argument === "--selection" || argument.startsWith("--selection=")))
      throw new Error("defer-group: cannot combine group deferral with an explicit selection.");
    if (deferredGroup !== undefined && !groups.some((group) => group.id === deferredGroup))
      throw new Error(`defer-group: no declared group has id ${deferredGroup}.`);
    if (args.includes("--selection") && (path === undefined || path.startsWith("--"))) throw new Error("selection: supply its JSON file.");
    selection = verificationSelection(path === undefined ? undefined : JSON.parse(textFiles.read(at(path))), found);
  } catch (error) {
    return { stdout: "", stderr: `${String(error)}\n`, exitCode: 2 };
  }
  const chosen = testGroups(found, groups, groups.some((group) => group.reaching !== undefined || group.capabilities !== undefined) ? snapshot().imports : [], capabilityModules(loaded.config));
  if (deferredGroup !== undefined) selection = deferredGroupSelection(deferredGroup, found, groups, chosen);
  const discovery = discoveryIdentity(found);
  const split = shard === undefined ? undefined : splitIdentity(discovery, shard.count, weights);
  if (shard !== undefined)
    selection = verificationSelection({ version: 1, discovery, policy: `shard/${shard.index}/${shard.count}/1`, tests: shardSplit(found, shard.count, weights)[shard.index - 1] ?? [] }, found);
  const unassigned = found.filter((test) => !chosen.has(test));
  type Check = {
    readonly id: string;
    readonly line: string;
    readonly test?: string;
    readonly records?: boolean;
    readonly group?: number;
    readonly batch?: boolean;
    readonly afterTests?: true;
  };
  const first: Check[] = [
    ...policy.checks.filter((check) => check.after === undefined && (shard === undefined || shard.index === 1)).map((check) => ({ id: check.id, line: check.command })),
    ...selection.selected.flatMap((test) => {
      const group = chosen.get(test);
      const command = group === undefined ? undefined : groups[group]?.command;
      return group === undefined || command === undefined
        ? []
        : [{ id: `test:${test}`, line: testLine(command, test, groups[group]?.contexts), test, records: command.includes("{dir}"), group, batch: command.includes("{tests}") }];
    }),
  ];
  const last: Check[] = policy.checks.filter((check) => check.after === "tests" && shard === undefined).map((check) => ({ id: check.id, line: check.command, afterTests: true }));
  if (!first.some((check) => check.records === true)) read = undefined;

  const runtime = runtimeUnder(toolchain.runtime(root), Object.fromEntries((policy.env ?? []).map((name) => [name, processes.environment(name)])));
  const kit = toolchain.kit(engineRoot, root);
  const scripts = toolchain.scripts(root);
  const invocation: Record<string, InvocationEvidence["tests"][string]> = {};
  const invocationDirectory = `${store}/scratch/invocation-${digest(`${root}\u0000${started}\u0000${processes.parallelism()}`)}`;
  const invocationPath = `${invocationDirectory}/evidence.json`;
  let invocationInput: string | undefined;
  const kindOf = (check: Check): string => verdictKind(check.id, check.line, check.afterTests === true
    ? digest(JSON.stringify(["after-tests/1", runtimeOf(check.line, runtime, scripts), invocationInput]))
    : runtimeOf(check.line, runtime, scripts));
  const held = heldStates(root, kit, loaded.config.proofs?.branches === true);
  const stateOf = (key: string): string => held.state(key);
  const fileTime = (): number => {
    const marker = `${store}/scratch/${digest(`${root}\u0000${stopwatch.now()}\u0000plan`)}`;
    textFiles.directory(marker);
    textFiles.write(`${marker}/now`, "");
    const time = filesystem.version(`${marker}/now`)?.changed ?? -Infinity;
    textFiles.remove(marker);
    return time;
  };
  const share = fresh || args.includes("--no-share") ? undefined : policy.share;
  const refs = share === undefined ? undefined : sharedRefs(share, runtime, calendar.now());
  const shared = refs === undefined ? undefined : readSharedPasses(root, refs);
  const passes: { readonly path: string; readonly text: string }[] = [];
  let seen = shared === undefined || "failure" in shared ? undefined : { tip: shared.tip, held: shared.held };
  let published = 0;
  let unpublished: string | undefined;
  let lost: string | undefined;
  const publish = (): void => {
    if (refs === undefined || seen === undefined || unpublished !== undefined) return;
    const result = publishPasses(root, refs[0], passes, seen);
    if (!("failure" in result)) {
      published += result.published;
      seen = { tip: result.tip, held: result.held };
      lost = undefined;
    } else if (result.lost === undefined) unpublished = result.failure;
    else {
      lost = result.failure;
      seen = result.lost;
    }
  };
  const ranIn = (lcov: readonly string[]): Map<string, number[]> => {
    const ran = new Map<string, number[]>();
    for (const { file, lines } of lcov.flatMap(ranLines)) {
      const path = file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file;
      const spans = held.functions(path);
      if (spans !== undefined) {
        const merged = new Set([...(ran.get(path) ?? []), ...functionsRun(spans, lines)]);
        ran.set(path, [...merged].sort((a, b) => a - b));
      }
    }
    return ran;
  };
  let sharedRead = 0;
  let unfetched: string | undefined;
  const plan = (checks: readonly Check[]) => {
    const states = new Map<string, string>();
    if (!fresh) held.since(fileTime());
    const firstHolding = (verdicts: Iterable<Verdict>): Verdict | undefined => {
      for (const verdict of verdicts) {
        for (const path of Object.keys(verdict.states)) if (!states.has(path)) states.set(path, stateOf(path));
        if (holding([verdict], states) !== undefined) return verdict;
      }
      return undefined;
    };
    function* parsed(texts: Iterable<string | undefined>): Generator<Verdict> {
      for (const text of texts) {
        const verdict = text === undefined ? null : verdictOf(text);
        if (verdict !== null) yield verdict;
      }
    }
    const local = checks.map((check) => {
      if (fresh || (check.afterTests === true && invocationInput === undefined)) return { check, reused: undefined, kept: undefined };
      const kept = evidenceStore.newest(store, kindOf(check));
      function* texts(): Generator<string | undefined> {
        for (const entry of kept) yield entry.text();
      }
      return { check, reused: firstHolding(parsed(texts())), kept: new Set(kept.map((entry) => entry.key)) };
    });
    const offered = shared === undefined || "failure" in shared ? undefined : shared.offered;
    const open = local.filter((item) => item.kept !== undefined && item.reused === undefined);
    if (offered === undefined || open.length === 0 || unfetched !== undefined) return { states, planned: local };
    const wanted = open.flatMap(({ check, kept }) => (offered.get(kindOf(check)) ?? []).filter((file) => !kept?.has(file.key)));
    const fetched = fetchSharedPasses(root, [...new Map(wanted.map((file) => [file.path, file])).values()]);
    if ("failure" in fetched) {
      unfetched = fetched.failure;
      return { states, planned: local };
    }
    const byKind = new Map<string, (typeof fetched.passes)[number][]>();
    for (const pass of fetched.passes) byKind.set(pass.kind, [...(byKind.get(pass.kind) ?? []), pass]);
    return {
      states,
      planned: local.map((item) => {
        if (item.kept === undefined || item.reused !== undefined) return item;
        const candidates = (byKind.get(kindOf(item.check)) ?? []).filter((pass) => !item.kept?.has(pass.key));
        const reused = firstHolding(parsed(candidates.map((pass) => pass.text)));
        const pass = reused === undefined ? undefined : candidates.find((each) => each.key === heldKey(reused));
        if (pass !== undefined) {
          evidenceStore.write(store, pass.kind, pass.key, pass.text);
          item.kept.add(pass.key);
          sharedRead++;
        }
        return { ...item, reused };
      }),
    };
  };
  const lines: string[] = [];
  const failures = new Map<string, string>();
  const recordings: string[] = [];
  let ran = 0;
  let reused = 0;
  let recorded = 0;
  let unrecorded = 0;
  let invalidated = 0;
  const unrecordedChecks: (
    | { id: string; reason: "invalidated"; path: string }
    | { id: string; reason: "prior-results-not-kept" | "unobserved-module-hooks" | "unrecorded-on-shard" }
  )[] = [];
  let alone = 0;
  const passed = new Set<string>();
  const keptPasses = new Map<string, NonNullable<ShardEntry["pass"]> & { readonly seconds: number }>();
  const failedIds = new Set<string>();
  const capacity = policy.capacity ?? processes.parallelism();
  const limits = new Map(groups.flatMap((group, index): [number, number][] => (group.capacity === undefined ? [] : [[index, group.capacity]])));
  const needsOf = new Map(policy.checks.map((check) => [check.id, check.needs ?? []]));
  let serial = 0;
  const run = async (checks: readonly Check[], keep: boolean) => {
    const { planned, states } = plan(checks);
    for (const { check, reused: kept } of planned) {
      if (kept === undefined) continue;
      if (check.test !== undefined) invocation[check.test] = { command: check.line, verdict: kept };
      lines.push(`reused ${check.id}`);
      passed.add(check.id);
      const text = evidenceStore.read(store, kindOf(check), heldKey(kept));
      if (text !== undefined) passes.push({ path: sharedPath(kindOf(check), heldKey(kept)), text });
      keptPasses.set(check.id, { kind: kindOf(check), key: heldKey(kept), text: text ?? JSON.stringify(kept), seconds: kept.seconds });
    }
    const reusedHere = planned.filter((item) => item.reused !== undefined).length;
    reused += reusedHere;
    const due = planned.filter((item) => item.reused === undefined).map((item) => item.check);
    ran += due.length;
    let settledHere = 0;
    if (due.length > 0) processes.progress(`verify: ${reusedHere} reused, running ${due.length}...`);
    const namedIn = (directory: string): { name: string; text: string }[] =>
      textFiles.exists(directory)
        ? textFiles
            .entries(directory)
            .filter((entry) => entry.file)
            .map((entry) => ({ name: entry.name, text: textFiles.read(`${directory}/${entry.name}`) }))
        : [];
    const filesIn = (directory: string): string[] => namedIn(directory).map((each) => each.text);
    const code = due.some((check) => check.records === true)
      ? (() => {
          const { files, compiler } = snapshot();
          read = undefined;
          const functions = (compiler?.projects ?? []).flatMap((project) => project.functions ?? []);
          const texts = new Map(files.filter((file) => file.type === "source" || file.type === "test")
            .map(({ path }) => [path, textFiles.read(`${root}/${path}`)]));
          textFiles.directory(invocationDirectory);
          textFiles.write(`${invocationDirectory}/functions.json`, JSON.stringify({ version: 1, functions, sourceHashes: Object.fromEntries([...texts].map(([file, text]) => [file, digest(text)])) }));
          return { files, functions, texts };
        })()
      : undefined;
    const fail = (check: Check, result: { readonly stdout: string; readonly stderr: string } | undefined): void => {
      lines.push(`failed ${check.id}`);
      failedIds.add(check.id);
      const output = `${result?.stdout ?? ""}${result?.stderr ?? ""}`.trimEnd().split("\n").slice(-40).join("\n");
      failures.set(check.id, `${check.id} failed:\n${output}\n`);
    };
    type Chunk = { open: number };
    type Job = {
      readonly checks: readonly Check[];
      readonly batch: boolean;
      readonly weight: number;
      readonly group?: number;
      readonly needs: readonly string[];
      readonly chunk?: Chunk;
    };
    const wholeTree = due.filter((check) => check.test === undefined);
    const lastSeconds = new Map(due.flatMap((check): [string, number][] => {
      if (check.test === undefined) return [];
      const [newest] = evidenceStore.newest(store, kindOf(check));
      const text = newest?.text();
      const verdict = text === undefined ? null : verdictOf(text);
      return verdict === null ? [] : [[check.id, verdict.seconds]];
    }));
    const chunks = groups.map((group, index) => {
      const inGroup = due.filter((check) => check.test !== undefined && check.group === index);
      const byId = new Map(inGroup.map((check) => [check.id, check]));
      const tests = heaviestFirst(inGroup.map((check) => check.id), lastSeconds).flatMap((id) => byId.get(id) ?? []);
      const lists: Job[][] = [];
      for (const slice of chunksOf(tests, group.chunk)) {
        const batch = slice.some((check) => check.batch === true);
        const chunk = { open: batch ? 1 : slice.length };
        lists.push(
          batch
            ? [{ checks: slice, batch, weight: chunkWeight(capacity), group: index, needs: [], chunk }]
            : slice.map((check) => ({ checks: [check], batch, weight: 1, group: index, needs: [], chunk })),
        );
      }
      return lists;
    });
    const inTurn: Job[][] = [];
    for (let at = 0; chunks.some((lists) => at < lists.length); at++) for (const lists of chunks) if (lists[at] !== undefined) inTurn.push(lists[at] ?? []);
    const [opening, ...rest] = inTurn;
    const waiting: Job[] = [
      ...(opening ?? []),
      ...wholeTree.map((check) => ({ checks: [check], batch: false, weight: 1, needs: needsOf.get(check.id) ?? [] })),
      ...rest.flat(),
    ];
    const execute = async (job: Job): Promise<Check[]> => {
      const scratch = `${store}/scratch/${digest(`${root}\u0000${stopwatch.now()}\u0000${serial++}`)}`;
      const directory = `${scratch}/0`;
      const began = stopwatch.now();
      textFiles.directory(`${directory}/runs`);
      textFiles.write(`${scratch}/started`, "");
      const start = filesystem.modified(`${scratch}/started`) ?? 0;
      held.since(filesystem.version(`${scratch}/started`)?.changed ?? -Infinity);
      const changedSince = (key: string, check: string): string | undefined => {
        const { path: named, kind, package: installed } = heldPath(key);
        const path = installed === undefined ? named : "package-lock.json";
        const at = appPath(root, path);
        const modified = filesystem.modified(at);
        const changed = !kind && modified !== undefined && modified > start && filesystem.kind(at) === "file";
        if (changed) recordings.push(`Recording not kept: ${JSON.stringify({
          check, reason: "modified-after-start", key, ...(installed === undefined ? {} : { guardPath: path }), startedMs: start, modifiedMs: modified,
        })}\n`);
        return changed ? path : undefined;
      };
      const settle = (
        check: Check,
        seconds: number,
        uses: ReadonlyMap<string, ReadonlySet<string>>,
        beside: ReadonlySet<string>,
        lcov: readonly string[],
        ownV8: readonly string[],
        supplemental: readonly ExecutionContext[],
        measures: TestMeasures | undefined,
      ): void => {
        lines.push(`passed ${check.id}`);
        passed.add(check.id);
        if ([...uses.values()].some((kinds) => kinds.has("hooks"))) {
          unrecorded++;
          unrecordedChecks.push({ id: check.id, reason: "unobserved-module-hooks" });
          recordings.push(`Recording not kept: ${JSON.stringify({ check: check.id, reason: "unobserved-module-hooks" })}\n`);
          return;
        }
        const ran = ranIn(lcov);
        for (const path of beside) ran.delete(path);
        const after = new Map(heldKeys(uses, ran).map((key) => [key, stateOf(key)]));
        const changed = ((): string | undefined => {
          for (const [path, state] of after) {
            if (states.has(path)) {
              const planned = states.get(path);
              if (planned !== state) {
                recordings.push(`Recording not kept: ${JSON.stringify({
                  check: check.id, reason: "state-mismatch", key: path, plannedStateDigest: digest(planned ?? ""), currentStateDigest: digest(state),
                })}\n`);
                return heldPath(path).path;
              }
            }
            const since = changedSince(path, check.id);
            if (since !== undefined) return since;
          }
          return undefined;
        })();
        if (changed !== undefined) {
          invalidated++;
          unrecorded++;
          unrecordedChecks.push({ id: check.id, reason: "invalidated", path: changed });
          return;
        }
        const verdict: Verdict = { check: check.id, seconds, states: Object.fromEntries(after), ...(measures === undefined ? {} : { measures }) };
        const report =
          check.test !== undefined && check.records === true && code !== undefined
            ? testRuns([{ test: check.test, lcov, v8: ownV8 }], code.files, root, loaded.config, code.functions, code.texts)[0]
            : undefined;
        const kept: Verdict =
          report === undefined
            ? verdict
            : {
                ...verdict,
                ran: report.ran,
                ...(report.branches === undefined ? {} : { branches: report.branches }),
                execution: executionContext(uses, ownV8, root, runtimeOf(check.line, runtime, scripts), supplemental),
              };
        if (check.test !== undefined) invocation[check.test] = { command: check.line, verdict: kept };
        if (!keep) {
          if (!fresh) {
            unrecorded++;
            unrecordedChecks.push({ id: check.id, reason: "prior-results-not-kept" });
            recordings.push(`Recording not kept: ${JSON.stringify({ check: check.id, reason: "prior-results-not-kept" })}\n`);
          }
          return;
        }
        keptPasses.set(check.id, { kind: kindOf(check), key: heldKey(kept), text: JSON.stringify(kept), seconds });
        if (fresh) return;
        evidenceStore.write(store, kindOf(check), heldKey(kept), JSON.stringify(kept));
        passes.push({ path: sharedPath(kindOf(check), heldKey(kept)), text: JSON.stringify(kept) });
        recorded++;
      };
      const coverage = `${directory}/runs`;
      const { checks, batch } = job;
      const [check] = checks;
      const tests = checks.flatMap((each) => (each.test === undefined ? [] : [each.test]));
      const command = check?.group === undefined ? undefined : groups[check.group]?.command;
      for (const test of tests) textFiles.directory(`${coverage}/${encodeURIComponent(test)}`);
      if (batch) textFiles.write(`${scratch}/0.tests`, tests.map((test) => `${test}\n`).join(""));
      const [result] = await processes.shells(
        [
          {
            line:
              batch && command !== undefined
                ? command.replaceAll("{tests}", tests.join(" ")).replaceAll("{dir}", coverage).replaceAll("{provider}", coverageProvider.location)
                : check === undefined || check.test === undefined
                  ? (check?.line ?? "").replaceAll("{evidence}", invocationPath)
                  : check.line.replaceAll("{dir}", coverage),
            env: {
              NODE_OPTIONS: [processes.environment("NODE_OPTIONS"), `--import ${readRecorder.location}`].filter((option) => option !== undefined && option !== "").join(" "),
              KIT_READS: directory,
              KIT_ROOT: root,
              KIT_ENGINE: engineRoot,
              KIT_TESTS: batch ? `${scratch}/0.tests` : "",
              KIT_TEST: batch ? "" : check?.test ?? "",
              KIT_COVERAGE: coverage,
              KIT_FUNCTIONS: `${invocationDirectory}/functions.json`,
              KIT_RUNTIME: check === undefined ? "" : runtimeOf(check.line, runtime, scripts),
              KIT_CONTEXTS: check?.group === undefined ? "" : [...(groups[check.group]?.contexts ?? [])].sort().join(","),
              ...(check?.records !== true ? {} : batch ? { KIT_V8_COVERAGE: `${coverage}/v8`, NODE_V8_COVERAGE: "" } : { NODE_V8_COVERAGE: `${coverage}/v8`, KIT_V8_COVERAGE: "" }),
            },
          },
        ],
        root,
      );
      const seconds = (stopwatch.now() - began) / 1000 / Math.max(1, batch ? tests.length : 1);
      const supplementalContexts = (directory: string, check: Check): ExecutionContext[] => {
        const required = check.group === undefined ? [] : groups[check.group]?.contexts ?? [];
        const names = new Set([...required, ...namedIn(directory).flatMap(({ name }) => /^([a-z][a-z0-9-]*)-context\.json$/.exec(name)?.[1] ?? [])]);
        return [...names].map((name) => {
          try {
            const context = executionContextOf(JSON.parse(textFiles.read(`${directory}/${name}-context.json`)));
            if (context !== undefined) return context;
          } catch {
          }
          return { complete: false, loaded: [], runtime };
        });
      };
      const measuresIn = (test: string | undefined): { readonly measures?: TestMeasures; readonly failure?: string } => {
        const path = `${coverage}/${encodeURIComponent(test ?? "")}/measures.json`;
        return test === undefined || !textFiles.exists(path) ? {} : testMeasures(textFiles.read(path));
      };
      const again: Check[] = [];
      if (!batch) {
        if (check !== undefined) {
          const recorded = measuresIn(check.test);
          if (result?.status !== 0) fail(check, result);
          else if (recorded.failure !== undefined) fail(check, { stdout: "", stderr: recorded.failure });
          else {
            const lcov = check.records === true
              ? [...filesIn(coverage), ...(check.test === undefined ? [] : filesIn(`${coverage}/${encodeURIComponent(check.test)}`))]
              : [];
            const recordings = namedIn(directory);
            const v8 = check.records === true ? namedIn(`${coverage}/v8`) : [];
            const beside = check.test === undefined ? new Set<string>() : loadedBeside(recordings, v8, check.test, root);
            settle(check, seconds, pathUses(recordings.map((each) => each.text)), beside, lcov, v8.map((each) => each.text), supplementalContexts(`${coverage}/${encodeURIComponent(check.test ?? "")}`, check), recorded.measures);
          }
        }
      } else {
        const own = (test: string, file: string): string | undefined => {
          const path = `${coverage}/${encodeURIComponent(test)}/${file}`;
          return textFiles.exists(path) ? textFiles.read(path) : undefined;
        };
        const outcomes = batchAttribution(
          {
            tests,
            status: result?.status ?? null,
            recordings: filesIn(directory),
            summary: textFiles.exists(`${coverage}/batch.json`) ? textFiles.read(`${coverage}/batch.json`) : undefined,
            runs: new Map(
              tests.flatMap((test): [string, string][] => {
                const text = own(test, "run.json");
                return text === undefined ? [] : [[test, text]];
              }),
            ),
          },
          root,
        );
        for (const outcome of outcomes) {
          const each = checks.find((item) => item.test === outcome.test);
          if (each === undefined) continue;
          const recorded = measuresIn(outcome.test);
          if (outcome.outcome === "passed" && recorded.failure !== undefined) fail(each, { stdout: "", stderr: recorded.failure });
          else if (outcome.outcome === "passed") {
            const lcov = filesIn(`${coverage}/${encodeURIComponent(outcome.test)}`);
            const children = namedIn(`${coverage}/v8/${encodeURIComponent(outcome.test)}`);
            const beside = loadedBeside([], children, outcome.test, root);
            const ownRun = own(outcome.test, "execution.json");
            settle(each, outcome.seconds ?? seconds, outcome.uses, beside, lcov, [...children.map((child) => child.text), ...(ownRun === undefined ? [] : [ownRun])], supplementalContexts(`${coverage}/${encodeURIComponent(outcome.test)}`, each), recorded.measures);
          } else if (outcome.outcome === "failed") fail(each, result);
          else again.push(each);
        }
      }
      textFiles.remove(scratch);
      settledHere += checks.length - again.length;
      if (due.length > 0 && checks.length - again.length > 0) {
        const label = batch ? `${checks.length - again.length} tests` : (check?.id ?? "check");
        processes.progress(`verify: ${settledHere}/${due.length} done (${label}${failures.size > 0 ? `, ${failures.size} failed` : ""})`);
      }
      return again;
    };
    let used = 0;
    const running = new Map<number, number>();
    await new Promise<void>((resolve, reject) => {
      let active = 0;
      const pump = (): void => {
        for (;;) {
          const { start, blocked } = schedule(waiting, { capacity, used, running, groups: limits, passed, failed: failedIds });
          for (const job of blocked) {
            waiting.splice(waiting.indexOf(job), 1);
            const unmet = job.needs.filter((need) => failedIds.has(need));
            for (const check of job.checks) fail(check, { stdout: "", stderr: `not run: it needs ${unmet.join(", ")}, which failed.` });
          }
          if (blocked.length > 0) continue;
          for (const job of start) {
            waiting.splice(waiting.indexOf(job), 1);
            used += job.weight;
            if (job.group !== undefined) running.set(job.group, (running.get(job.group) ?? 0) + 1);
            active++;
            execute(job).then((again) => {
              used -= job.weight;
              if (job.group !== undefined) running.set(job.group, (running.get(job.group) ?? 1) - 1);
              active--;
              alone += again.length;
              const chunk = job.chunk;
              waiting.unshift(...again.map((check) => ({ checks: [check], batch: true, weight: 1, needs: [], ...(job.group === undefined ? {} : { group: job.group }), ...(chunk === undefined ? {} : { chunk }) })));
              if (chunk !== undefined) {
                chunk.open += again.length - 1;
                if (chunk.open === 0) publish();
              }
              pump();
            }, reject);
          }
          break;
        }
        if (active > 0) return;
        for (const job of waiting.splice(0)) for (const check of job.checks) fail(check, { stdout: "", stderr: "not run: its needs never passed." });
        resolve();
      };
      pump();
    });
  };

  const named = (check: Check): string => (check.group !== undefined && groups.length > 1 ? `${check.id} in tests[${check.group}]` : check.id);
  const left = unassigned.map((test) => `unassigned test:${test}`);
  let merge: { readonly shards: number; readonly merged: number; readonly groups: readonly { readonly takes: number; readonly merged: number }[] } | undefined;
  if (merging && head !== undefined && env !== undefined) {
    const problems: string[] = [];
    const records = recordPaths.flatMap((path): ShardRecord[] => {
      try {
        return [shardRecordOf(textFiles.read(at(path)))];
      } catch (error) {
        problems.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
        return [];
      }
    });
    const judged = shardMerge(records, { ...head, discovery, env, tests: found, checks: first.flatMap((check) => (check.test === undefined ? [check.id] : [])) });
    problems.push(...judged.problems, ...unassigned.map((test) => `unassigned test:${test}: no group takes it.`));
    const byId = new Map(first.map((check) => [check.id, check]));
    if (!fresh) held.since(fileTime());
    const holdingHere: [Check, ShardEntry, NonNullable<ShardEntry["pass"]>, Verdict][] = [];
    for (const entry of judged.entries) {
      const check = byId.get(entry.id);
      if (check === undefined) continue;
      if (entry.pass === undefined) continue;
      const verdict = verdictOf(entry.pass.text);
      if (entry.pass.kind !== kindOf(check)) problems.push(`foreign ${entry.id}: kept under another command or runtime than it runs under here.`);
      else if (verdict === null || holding([verdict], new Map(Object.keys(verdict.states).map((key) => [key, stateOf(key)]))) === undefined)
        problems.push(`stale ${entry.id}: its pass no longer holds here.`);
      else holdingHere.push([check, entry, entry.pass, verdict]);
    }
    if (problems.length > 0)
      return {
        stdout: `${problems.map((problem) => `not merged ${problem}`).sort().join("\n")}\nKit verify ${JSON.stringify({ scope: "all", merged: false, problems: problems.length, failed: problems.length, discovered: found.length })}\n`,
        stderr: problems.map((problem) => `merge: ${problem}\n`).join(""),
        exitCode: 1,
      };
    for (const [check, , pass, verdict] of holdingHere) {
      evidenceStore.write(store, pass.kind, pass.key, pass.text);
      passes.push({ path: sharedPath(pass.kind, pass.key), text: pass.text });
      if (check.test !== undefined) invocation[check.test] = { command: check.line, verdict };
      lines.push(`merged ${check.id}`);
      passed.add(check.id);
    }
    for (const entry of judged.entries.filter((each) => each.outcome === "unrecorded")) {
      lines.push(`merged ${entry.id}`);
      passed.add(entry.id);
      unrecorded++;
      unrecordedChecks.push({ id: entry.id, reason: "unrecorded-on-shard" });
    }
    const weightsOut = option("weights-out");
    if (weightsOut !== undefined) textFiles.directory(at(weightsOut).replace(/\/[^/]*$/, "") || "/");
    if (weightsOut !== undefined)
      textFiles.write(at(weightsOut), `${JSON.stringify(Object.fromEntries(judged.entries.flatMap((entry) => (entry.test === undefined || entry.seconds === undefined ? [] : [[entry.test, entry.seconds]])).sort(([a], [b]) => (String(a) < String(b) ? -1 : 1))), null, 2)}\n`);
    const mergedTests = new Set(judged.entries.flatMap((entry) => (entry.test === undefined ? [] : [entry.test])));
    merge = {
      shards: records[0]?.shard.count ?? 0,
      merged: judged.entries.length,
      groups: groups.map((_, index) => ({ takes: found.filter((test) => chosen.get(test) === index).length, merged: found.filter((test) => chosen.get(test) === index && mergedTests.has(test)).length })),
    };
    first.splice(0);
  }
  if (args.includes("--plan")) {
    const opening = plan(first).planned;
    for (const { check, reused } of opening)
      if (check.test !== undefined && reused !== undefined) invocation[check.test] = { command: check.line, verdict: reused };
    if (opening.every(({ check, reused }) => check.test === undefined || reused !== undefined))
      invocationInput = invocationIdentity({ version: 1, root, runtime, scripts, tests: invocation });
    const planned = [...opening, ...plan(last).planned];
    return {
      stdout: [...planned.map(({ check, reused: kept }) => `${kept === undefined ? "run" : "reuse"} ${named(check)}`), ...left].map((line) => `${line}\n`).join(""),
      stderr: "",
      exitCode: unassigned.length > 0 ? 1 : 0,
    };
  }
  await run(first, true);
  try {
    textFiles.directory(invocationDirectory);
    const evidence: InvocationEvidence = { version: 1, root, runtime, scripts, tests: invocation };
    invocationInput = invocationIdentity(evidence);
    textFiles.writeChunks(invocationPath, invocationChunks(evidence));
    await run(last, failures.size === 0 && unrecorded === 0);
  } finally {
    textFiles.remove(invocationDirectory);
  }
  publish();
  evidenceStore.prune(store);
  const recordPath = option("record");
  if (shard !== undefined && head !== undefined && env !== undefined && split !== undefined && recordPath !== undefined) {
    const unkept = new Map(unrecordedChecks.map((each) => [each.id, each.reason]));
    const record: ShardRecord = {
      version: 1,
      ...head,
      shard,
      discovery,
      split,
      env,
      entries: first.map((check): ShardEntry => {
        const pass = keptPasses.get(check.id);
        const outcome = failedIds.has(check.id) || !passed.has(check.id) ? "failed" : pass !== undefined ? "passed" : unkept.get(check.id) === "invalidated" ? "invalidated" : "unrecorded";
        return {
          id: check.id,
          ...(check.test === undefined ? {} : { test: check.test }),
          outcome,
          ...(pass === undefined ? {} : { seconds: pass.seconds }),
          ...(pass === undefined || outcome !== "passed" ? {} : { pass: { kind: pass.kind, key: pass.key, text: pass.text } }),
        };
      }),
    };
    textFiles.directory(at(recordPath).replace(/\/[^/]*$/, "") || "/");
    textFiles.write(at(recordPath), `${JSON.stringify(record)}\n`);
  }
  const failed = lines.filter((line) => line.startsWith("failed ")).length;
  const notes = [
    ...[shared !== undefined && "failure" in shared ? shared.failure : unfetched].flatMap((why) => (why === undefined ? [] : [`Shared no passes: ${why}\n`])),
    ...[unpublished ?? lost].flatMap((why) => (why === undefined ? [] : [`Published no ${published > 0 ? "more " : ""}passes: ${why}\n`])),
  ];
  const summary = {
    scope: selection.scope,
    ...(deferredGroup === undefined ? {} : { selectionKind: "deferred-groups", deferredGroups: [deferredGroup] }),
    discovery: selection.discovery,
    policy: selection.policy,
    discovered: found.length,
    selected: selection.selected,
    deferred: selection.deferred,
    reused,
    ran,
    failed,
    recorded,
    unrecorded,
    invalidated,
    unrecordedChecks,
    alone,
    unassigned: unassigned.length,
    shared: { read: sharedRead, published },
    ...(merge === undefined ? {} : { merge }),
    ...(shard === undefined || head === undefined ? {} : { shard, commit: head.commit, tree: head.tree, split, env, record: recordPath }),
    states: { ...held.receipt },
    seconds: (stopwatch.now() - started) / 1000,
  };
  return {
    stdout: `${[...lines, ...left].sort().join("\n")}\n${notes.join("")}${selection.scope === "all" ? "" : "Kit verify null\n"}${selection.scope === "all" ? "Kit verify" : shard === undefined ? "Kit selection" : "Kit shard"} ${JSON.stringify(summary)}\n`,
    stderr: [...failures.values(), ...recordings, ...unassigned.map((test) => `${test}: no test group takes it, so it never runs.\n`)].join(""),
    exitCode: failed > 0 || unassigned.length > 0 || invalidated > 0 ? 1 : 0,
  };
}
