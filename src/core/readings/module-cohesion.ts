import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf } from "./placement-of.js";
import { moduleHomes } from "./proof-reach.js";

export interface ModuleCohesionFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

export function moduleCohesion(snapshot: Snapshot): ModuleCohesionFinding[] {
  const { srcRoot, layerNames } = snapshot.config;
  const homes = moduleHomes(snapshot);
  const claimCounts = new Map<string, Set<string>>();
  for (const claim of snapshot.claims ?? []) {
    const id = `${claim.file}:${claim.anchor}`;
    for (const term of claim.terms ?? [])
      for (const home of homes.get(term.toLowerCase().trim()) ?? []) {
        const set = claimCounts.get(home) ?? new Set<string>();
        set.add(id);
        claimCounts.set(home, set);
      }
  }
  const projects = snapshot.compiler?.projects ?? [];
  const ownValues = new Map<string, Set<string>>();
  for (const project of projects)
    for (const exp of project.exports) {
      if (exp.declarationFile !== exp.file || exp.value !== true || exp.namespaceObject === true) continue;
      const set = ownValues.get(exp.file) ?? new Set<string>();
      set.add(exp.name);
      ownValues.set(exp.file, set);
    }
  const linksByFile = new Map<string, { readonly from: string; readonly to: string }[]>();
  for (const project of projects)
    for (const link of project.moduleLinks ?? [])
      linksByFile.set(link.file, [...(linksByFile.get(link.file) ?? []), link]);
  const typesByFile = new Map<string, Map<string, string[]>>();
  for (const project of projects)
    for (const entry of project.exportTypes ?? []) {
      const byType = typesByFile.get(entry.file) ?? new Map<string, string[]>();
      byType.set(entry.type, [...(byType.get(entry.type) ?? []), entry.export]);
      typesByFile.set(entry.file, byType);
    }
  const coImportsByFile = new Map<string, Map<string, Set<string>>>();
  for (const project of projects)
    for (const edge of project.imports) {
      if (edge.typeOnly || edge.target === null || edge.namedImports === undefined || edge.namedImports === null)
        continue;
      const byImporter = coImportsByFile.get(edge.target) ?? new Map<string, Set<string>>();
      const set = byImporter.get(edge.file) ?? new Set<string>();
      for (const name of edge.namedImports) set.add(name);
      byImporter.set(edge.file, set);
      coImportsByFile.set(edge.target, byImporter);
    }
  const findings: ModuleCohesionFinding[] = [];
  for (const [file, values] of ownValues) {
    const at = placementOf(file, srcRoot, layerNames);
    if (!at.placed || (at.layer !== "readings" && at.layer !== "compositions")) continue;
    if ((claimCounts.get(file)?.size ?? 0) < 2) continue;
    if (values.size < 2) continue;
    const parent = new Map<string, string>();
    const find = (name: string): string => {
      const up = parent.get(name) ?? name;
      if (up === name) return name;
      const top = find(up);
      parent.set(name, top);
      return top;
    };
    const union = (a: string, b: string): void => {
      if (!parent.has(a)) parent.set(a, a);
      if (!parent.has(b)) parent.set(b, b);
      parent.set(find(a), find(b));
    };
    for (const name of values) parent.set(name, name);
    for (const link of linksByFile.get(file) ?? []) union(link.from, link.to);
    for (const names of typesByFile.get(file)?.values() ?? []) {
      const [first, ...rest] = names;
      if (first !== undefined) for (const next of rest) union(first, next);
    }
    for (const names of coImportsByFile.get(file)?.values() ?? []) {
      const [first, ...rest] = [...names].filter((name) => values.has(name));
      if (first !== undefined) for (const next of rest) union(first, next);
    }
    const groups = new Map<string, string[]>();
    for (const name of values) {
      const root = find(name);
      groups.set(root, [...(groups.get(root) ?? []), name]);
    }
    if (groups.size < 2) continue;
    const sorted = [...groups.values()]
      .map((group) => [...group].sort())
      .sort((a, b) => ((a[0] ?? "") < (b[0] ?? "") ? -1 : 1));
    for (const group of sorted)
      findings.push({
        ...finding(
          "R4",
          "disconnected-exports",
          file,
          `Exports {${group.join(", ")}} share no code, types or callers with the rest of this module: split it.`,
          group[0] ?? "",
        ),
        category: "legacy-debt",
        status: "violation",
        blocking: true,
        limit: "",
      });
  }
  return findings.sort(byDebtKey);
}
