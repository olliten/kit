import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf, proofOf, rootOf } from "./placement-of.js";

export interface PortBoundaryFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

export function portBoundary(snapshot: Snapshot): PortBoundaryFinding[] {
  const ports = snapshot.config.proofs?.ports;
  if (ports === undefined || ports.length === 0) return [];
  const { oracleRoot, srcRoot, layerNames } = snapshot.config;
  const allowed = new Set(ports);
  const inOracle = (path: string): boolean => path === oracleRoot || path.startsWith(`${oracleRoot}/`);
  const isInternalCode = (path: string): boolean =>
    !inOracle(path) &&
    !allowed.has(path) &&
    (placementOf(path, srcRoot, layerNames).placed || rootOf(path, srcRoot) !== undefined);
  const projects = snapshot.compiler?.projects ?? [];
  const compiled = new Set(projects.flatMap((project) => [...project.files, ...project.ambientFiles]));
  const edges = [
    ...projects.flatMap((project) =>
      project.imports.flatMap((edge) => (edge.target === null ? [] : [{ from: edge.file, to: edge.target }])),
    ),
    ...snapshot.imports.filter((edge) => !compiled.has(edge.from)),
  ];
  const seen = new Set<string>();
  const findings: PortBoundaryFinding[] = [];
  for (const { from, to } of edges) {
    if (!inOracle(from) || allowed.has(from) || !isInternalCode(to)) continue;
    const isTestOrOracleHelper = proofOf(from, oracleRoot) !== null || inOracle(from);
    if (!isTestOrOracleHelper) continue;
    const key = `${from}\u0000${to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      ...finding(
        "R4",
        "port-boundary",
        from,
        `Proof code imports internal module ${to} directly: cross only declared proofs.ports (${ports.join(", ")}).`,
        to,
      ),
      category: "legacy-debt",
      status: "violation",
      blocking: true,
      limit: "",
    });
  }
  return findings.sort(byDebtKey);
}
