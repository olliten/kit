import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf, proofOf } from "./placement-of.js";
import { moduleHomes } from "./proof-reach.js";
import { twinOf } from "./stripped-check.js";

export function entryReach(snapshot: Snapshot): Finding[] {
  const entries = snapshot.config.entries;
  if (entries === undefined || entries.length === 0) return [];
  const { srcRoot, oracleRoot, layerNames, stripped, pending } = snapshot.config;
  const knownFiles = new Set(snapshot.files.map((file) => file.path));
  const findings: Finding[] = [];
  for (const entry of entries)
    if (!knownFiles.has(entry))
      findings.push(
        finding("R1", "missing-entry", entry, "List an existing source file under entries, or remove this path."),
      );
  const twins = new Map(
    (stripped ?? []).flatMap((module) => {
      const twin = twinOf(module);
      return twin === undefined ? [] : [[twin, module] as const];
    }),
  );
  const canonical = (path: string): string => twins.get(path) ?? path;
  const projects = snapshot.compiler?.projects ?? [];
  const compiled = new Set(projects.flatMap((project) => [...project.files, ...project.ambientFiles]));
  const edges = new Map<string, Set<string>>();
  const addEdge = (from: string, to: string): void => {
    const src = canonical(from);
    const dst = canonical(to);
    const next = edges.get(src) ?? new Set<string>();
    next.add(dst);
    edges.set(src, next);
  };
  for (const project of projects)
    for (const edge of project.imports)
      if (!edge.typeOnly && edge.target !== null) addEdge(edge.file, edge.target);
  for (const edge of snapshot.imports) if (!compiled.has(edge.from)) addEdge(edge.from, edge.to);
  const reached = new Set<string>();
  const queue = entries.filter((entry) => knownFiles.has(entry)).map(canonical);
  for (const entry of queue) reached.add(entry);
  for (let current = queue.pop(); current !== undefined; current = queue.pop())
    for (const target of edges.get(current) ?? [])
      if (!reached.has(target)) {
        reached.add(target);
        queue.push(target);
      }
  const runtimeFiles = new Set<string>();
  for (const project of projects)
    for (const exp of project.exports) if (exp.value === true) runtimeFiles.add(exp.file);
  const pendingClaims = new Set(
    (pending ?? []).flatMap((row) => ("claim" in row ? [row.claim] : [])),
  );
  const homes = moduleHomes(snapshot);
  const liveModules = new Set<string>();
  for (const claim of snapshot.claims ?? []) {
    if (pendingClaims.has(`${claim.file}:${claim.anchor}`)) continue;
    for (const term of claim.terms ?? [])
      for (const home of homes.get(term.toLowerCase().trim()) ?? []) liveModules.add(home);
  }
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  for (const file of snapshot.files) {
    if (file.type !== "source") continue;
    const at = placementOf(file.path, srcRoot, layerNames);
    if (!at.placed) continue;
    if (proofOf(file.path, oracleRoot) !== null || file.path.startsWith(proofPrefix)) continue;
    if (!liveModules.has(file.path)) continue;
    if (compiled.has(file.path) && !runtimeFiles.has(file.path)) continue;
    if (reached.has(canonical(file.path))) continue;
    findings.push(
      finding(
        "R1",
        "unreachable-module",
        file.path,
        "Import this module from an app entry under entries, mark its claims State: target, or delete it.",
      ),
    );
  }
  return findings.sort(byDebtKey);
}
