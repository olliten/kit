import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf } from "./placement-of.js";

export interface DuplicateHelperFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

const TEST = /\.test\.[mc]?[jt]sx?$/;

export function duplicateHelpers(snapshot: Snapshot): DuplicateHelperFinding[] {
  const { srcRoot, layerNames, oracleRoot } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const isPlaced = (file: string): boolean => {
    if (file.startsWith(proofPrefix) || TEST.test(file)) return false;
    return placementOf(file, srcRoot, layerNames).placed;
  };

  const groups = new Map<string, Map<string, Set<string>>>();
  for (const project of snapshot.compiler?.projects ?? []) {
    for (const helper of project.helperFingerprints ?? []) {
      if (!isPlaced(helper.file)) continue;
      const byFile = groups.get(helper.fingerprint) ?? new Map<string, Set<string>>();
      const names = byFile.get(helper.file) ?? new Set<string>();
      names.add(helper.name);
      byFile.set(helper.file, names);
      groups.set(helper.fingerprint, byFile);
    }
  }

  const findings: DuplicateHelperFinding[] = [];
  for (const byFile of groups.values()) {
    if (byFile.size < 2) continue;
    const files = [...byFile.keys()].sort();
    for (const file of files) {
      const peers = files
        .filter((other) => other !== file)
        .map((other) => `${other} (${[...(byFile.get(other) ?? [])].sort().join(", ")})`)
        .join(", ");
      for (const name of [...(byFile.get(file) ?? [])].sort()) {
        findings.push({
          ...finding(
            "R4",
            "duplicate-helper",
            file,
            `Function ${name} duplicates the exact normalized AST of helper(s) in ${peers}: extract one shared pure helper instead of copying it across modules.`,
            name,
          ),
          category: "legacy-debt",
          status: "violation",
          blocking: true,
          limit: "",
        });
      }
    }
  }

  return findings.sort(byDebtKey);
}
