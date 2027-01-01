import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf } from "./placement-of.js";

export interface ParseAtBoundaryFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

export function parseAtBoundary(snapshot: Snapshot): ParseAtBoundaryFinding[] {
  const { srcRoot, layerNames, oracleRoot } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const isPlacedCoreLogic = (file: string): boolean => {
    if (file.startsWith(proofPrefix)) return false;
    const at = placementOf(file, srcRoot, layerNames);
    return at.placed && at.zone === "core" && at.layer !== "primitives";
  };

  const byExport = new Map<string, { readonly file: string; readonly name: string; readonly reasons: Set<string> }>();
  for (const project of snapshot.compiler?.projects ?? []) {
    for (const edge of project.unparsedEdges ?? []) {
      if (!isPlacedCoreLogic(edge.file)) continue;
      const key = `${edge.file}\u0000${edge.export}`;
      const entry = byExport.get(key) ?? { file: edge.file, name: edge.export, reasons: new Set<string>() };
      const kindLabel = edge.detail === "unknown" ? "unknown" : "Record<string, unknown>";
      const posLabel = edge.position === "param" ? "accepts" : "returns";
      entry.reasons.add(`${posLabel} ${kindLabel}`);
      byExport.set(key, entry);
    }
  }

  const findings: ParseAtBoundaryFinding[] = [];
  for (const entry of byExport.values()) {
    const summary = [...entry.reasons].sort().join(" and ");
    findings.push({
      ...finding(
        "R1",
        "unparsed-core-edge",
        entry.file,
        `Export ${entry.name} ${summary}: parse external payloads into a typed domain value once at the boundary instead of passing raw unknown or Record<string, unknown> across core modules.`,
        entry.name,
      ),
      category: "legacy-debt",
      status: "violation",
      blocking: true,
      limit: "",
    });
  }

  return findings.sort(byDebtKey);
}
