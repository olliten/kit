import type { Runs } from "../primitives/runs.js";
import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { independentRuns } from "./independent-runs.js";
import { placementOf, proofOf } from "./placement-of.js";
import { moduleHomes } from "./proof-reach.js";

type NamedFunction = NonNullable<NonNullable<Snapshot["compiler"]>["projects"][number]["functions"]>[number];

export interface BranchFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

function functionsByFile(snapshot: Snapshot): Map<string, NamedFunction[]> {
  const map = new Map<string, NamedFunction[]>();
  for (const fn of (snapshot.compiler?.projects ?? []).flatMap((project) => project.functions ?? [])) {
    const list = map.get(fn.file) ?? [];
    if (!list.some((known) => known.id === fn.id)) list.push(fn);
    map.set(fn.file, list);
  }
  return map;
}

function stableBranchKey(rawKey: string, ownFunctions: readonly NamedFunction[]): string {
  const sep = rawKey.indexOf(":");
  if (sep <= 0) return rawKey;
  const line = Number(rawKey.slice(0, sep));
  if (!Number.isFinite(line)) return rawKey;
  let best: { readonly fn: NamedFunction; readonly start: number; readonly span: number } | null = null;
  for (const fn of ownFunctions) {
    const start = fn.line;
    const end = fn.line + Math.max(0, fn.lines - 1);
    if (line < start || line > end) continue;
    const span = end - start;
    if (
      best === null ||
      span < best.span ||
      (span === best.span && (start > best.start || (start === best.start && fn.id < best.fn.id)))
    ) {
      best = { fn, start, span };
    }
  }
  return best === null ? rawKey : `${best.fn.id}+${line - best.start}:${rawKey.slice(sep + 1)}`;
}

export function branchGovernance(snapshot: Snapshot, runs: Runs): BranchFinding[] {
  if (snapshot.config.proofs?.branches !== true) return [];
  const independent = independentRuns(snapshot, runs);
  const byTest = independent.branches ?? {};
  const { srcRoot, layerNames, oracleRoot, specRoot } = snapshot.config;
  const ports = new Set(snapshot.config.proofs?.ports ?? []);
  const runtimeAttribution = snapshot.config.proofs?.attribution === "runtime";
  const homes = moduleHomes(snapshot);
  const functions = functionsByFile(snapshot);
  const naming = new Map<string, Set<string>>();
  for (const claim of snapshot.claims ?? [])
    for (const module of (claim.terms ?? []).flatMap((term) => homes.get(term.toLowerCase().trim()) ?? []))
      naming.set(module, new Set([...(naming.get(module) ?? []), `${claim.file}:${claim.anchor}`]));
  const observed = new Map<string, Set<string>>();
  const governed = new Map<string, Set<string>>();
  const incidental = new Map<string, Set<string>>();
  for (const [test, modules] of Object.entries(byTest)) {
    const proof = proofOf(test, oracleRoot);
    if (proof === null) continue;
    const claim = `${specRoot}/${proof.topic}.md:${proof.anchor}`;
    for (const [module, hits] of Object.entries(modules)) {
      if (ports.has(module) || !placementOf(module, srcRoot, layerNames).placed) continue;
      const own = functions.get(module) ?? [];
      const seen = observed.get(module) ?? new Set<string>();
      const ok = governed.get(module) ?? new Set<string>();
      const other = incidental.get(module) ?? new Set<string>();
      const qualifies = runtimeAttribution || (naming.get(module)?.has(claim) ?? false);
      for (const rawKey of hits.hit) {
        const key = stableBranchKey(rawKey, own);
        seen.add(key);
        if (qualifies) ok.add(key);
        else other.add(key);
      }
      for (const rawKey of hits.missed) seen.add(stableBranchKey(rawKey, own));
      observed.set(module, seen);
      governed.set(module, ok);
      incidental.set(module, other);
    }
  }
  const findings: BranchFinding[] = [];
  for (const [module, branches] of observed) {
    const ok = governed.get(module) ?? new Set<string>();
    const other = incidental.get(module) ?? new Set<string>();
    for (const key of [...branches].sort())
      if (!ok.has(key))
        findings.push({
          ...finding(
            "R4",
            "ungoverned-branch",
            module,
            runtimeAttribution
              ? `No independent claim proof runs branch ${key}: prove it from a claim test, or delete the dead branch.`
              : other.has(key)
                ? `Only independent proofs of claims that don't name this module run branch ${key}: prove it from a claim that names the module.`
                : `No independent claim proof runs branch ${key}: prove it from a claim that names the module, or delete the dead branch.`,
            key,
          ),
          category: "legacy-debt",
          status: "violation",
          blocking: true,
          limit: "",
        });
  }
  return findings.sort(byDebtKey);
}
