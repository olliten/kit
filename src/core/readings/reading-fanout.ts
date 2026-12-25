import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf, rootOf } from "./placement-of.js";

export interface ReadingFanoutFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

export function readingFanout(snapshot: Snapshot): ReadingFanoutFinding[] {
  const limit = snapshot.config.cohesion?.readingFanOut;
  if (limit === undefined) return [];
  const { srcRoot, layerNames, oracleRoot } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const targetsByFile = new Map<string, Set<string>>();

  for (const project of snapshot.compiler?.projects ?? [])
    for (const edge of project.imports) {
      if (edge.typeOnly || edge.target === null || edge.target === edge.file) continue;
      if (rootOf(edge.target, srcRoot) === undefined) continue;
      const targetAt = placementOf(edge.target, srcRoot, layerNames);
      if (targetAt.placed && targetAt.layer === "primitives") continue;
      const set = targetsByFile.get(edge.file) ?? new Set<string>();
      set.add(edge.target);
      targetsByFile.set(edge.file, set);
    }

  const findings: ReadingFanoutFinding[] = [];
  for (const [file, targets] of targetsByFile) {
    if (file.startsWith(proofPrefix) || targets.size <= limit) continue;
    const at = placementOf(file, srcRoot, layerNames);
    if (!at.placed || at.layer !== "readings") continue;
    const sorted = [...targets].sort();
    findings.push({
      ...finding(
        "R4",
        "reading-fanout",
        file,
        `This reading imports ${targets.size} non-primitive runtime modules (${sorted.join(", ")}), over the limit of ${limit}: split it into smaller readings or wire them in a composition.`,
      ),
      category: "legacy-debt",
      status: "violation",
      blocking: true,
      limit: "",
    });
  }
  return findings.sort(byDebtKey);
}
