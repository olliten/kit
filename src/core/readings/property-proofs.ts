import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { moduleFileOf, proofOf } from "./placement-of.js";

export interface PropertyProofFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

function browserTestsOf(snapshot: Snapshot): Set<string> {
  const { srcRoot, layerNames } = snapshot.config;
  const adapters = new Set(
    (snapshot.config.adapters ?? [])
      .filter((adapter) => adapter.capability === "browser-driving")
      .map((adapter) => moduleFileOf(adapter.module, srcRoot, layerNames)),
  );
  if (adapters.size === 0) return new Set();
  const importers = new Map<string, Set<string>>();
  for (const project of snapshot.compiler?.projects ?? [])
    for (const edge of project.imports) {
      if (edge.typeOnly || edge.target === null) continue;
      const set = importers.get(edge.target) ?? new Set<string>();
      set.add(edge.file);
      importers.set(edge.target, set);
    }
  const reached = new Set<string>(adapters);
  const queue = [...adapters];
  for (let current = queue.pop(); current !== undefined; current = queue.pop())
    for (const caller of importers.get(current) ?? [])
      if (!reached.has(caller)) {
        reached.add(caller);
        queue.push(caller);
      }
  return reached;
}

export function propertyProofs(snapshot: Snapshot): PropertyProofFinding[] {
  if (snapshot.config.proofs?.mode !== "property") return [];
  const { oracleRoot } = snapshot.config;
  const exempt = browserTestsOf(snapshot);
  const findings: PropertyProofFinding[] = [];
  const seen = new Set<string>();
  for (const project of snapshot.compiler?.projects ?? [])
    for (const entry of project.propertyTests ?? []) {
      if (proofOf(entry.file, oracleRoot) === null || exempt.has(entry.file)) continue;
      let fix: string | null = null;
      if (!entry.hasAssert) {
        fix = "Prove this claim with a fast-check property (`fc.assert(fc.property(...))`) rather than an example-only unit test.";
      } else if (entry.trivialArbitrary) {
        fix = "Quantify this property over a non-trivial arbitrary or roster table rather than a single constant.";
      } else if (entry.unusedArbitrary === true) {
        fix = "Use every generated arbitrary parameter in the property body instead of omitting or discarding it.";
      } else if (entry.singleRun) {
        fix = "Keep `numRuns` at least 2 so the property exercises multiple generated cases.";
      }
      if (fix === null) continue;
      const item: PropertyProofFinding = {
        ...finding("R4", "example-test", entry.file, fix, encodeURIComponent(entry.title)),
        category: "legacy-debt",
        status: "violation",
        blocking: true,
        limit: "",
      };
      if (seen.has(item.debtKey)) continue;
      seen.add(item.debtKey);
      findings.push(item);
    }
  return findings.sort(byDebtKey);
}
