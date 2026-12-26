import type { Nodes } from "mdast";
import type { Snapshot } from "../primitives/snapshot.js";
import { claimMarkdown } from "./claim-inventory.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { rootOf } from "./placement-of.js";

const COMPOUND_PASCAL = /\b[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*\b/g;

export interface SpecTypeBoundaryFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

export function specTypeBoundary(snapshot: Snapshot): SpecTypeBoundaryFinding[] {
  const ports = snapshot.config.proofs?.ports;
  if (ports === undefined || ports.length === 0) return [];
  const { termsFile, legacyAreas, srcRoot } = snapshot.config;
  const projects = snapshot.compiler?.projects ?? [];
  const externalNames = new Set(
    projects.flatMap((project) => (project.portTypes ?? []).map((entry) => entry.name)),
  );
  const declared = projects
    .flatMap((project) => project.termFacts?.types ?? [])
    .filter((entry) => rootOf(entry.file, srcRoot) !== undefined && !externalNames.has(entry.name))
    .sort((a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name));
  const internalTypes = new Map<string, string>();
  for (const entry of declared) {
    if (!internalTypes.has(entry.name)) internalTypes.set(entry.name, entry.file);
  }
  if (internalTypes.size === 0) return [];
  const findings: SpecTypeBoundaryFinding[] = [];
  const seen = new Set<string>();
  for (const { file, text } of snapshot.prose) {
    const base = file.split("/").at(-1) ?? "";
    if (file === termsFile || legacyAreas?.includes(file) || base === "README.md") continue;
    const visit = (node: Nodes): void => {
      if (node.type === "inlineCode") {
        for (const match of node.value.matchAll(COMPOUND_PASCAL)) {
          const name = match[0];
          const declFile = internalTypes.get(name);
          if (declFile === undefined) continue;
          const key = `${file}\u0000${name}`;
          if (seen.has(key)) continue;
          seen.add(key);
          findings.push({
            ...finding(
              "R4",
              "spec-internal-type",
              file,
              `Spec references internal type \`${name}\` (declared in ${declFile}), which is not exposed on declared proofs.ports. Describe user-facing behaviour or expose the contract type on a port.`,
              name,
            ),
            category: "legacy-debt",
            status: "violation",
            blocking: true,
            limit: "",
          });
        }
        return;
      }
      if ("children" in node) {
        for (const child of node.children) visit(child);
      }
    };
    visit(claimMarkdown(text));
  }
  return findings.sort(byDebtKey);
}
