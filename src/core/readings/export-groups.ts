import type { Snapshot } from "../primitives/snapshot.js";
import { placementOf } from "./placement-of.js";

export interface ExportGroups {
  readonly module: string;
  readonly groups: readonly (readonly string[])[];
}

const SUBSTANTIAL_EXPORTS = 3;
const SUBSTANTIAL_IMPORTERS = 2;

export function exportGroups(snapshot: Snapshot): ExportGroups[] {
  const placed = new Set(
    snapshot.files.filter((file) => file.type === "source" && placementOf(file.path, snapshot.config.srcRoot).placed).map((file) => file.path),
  );
  const imported = new Map<string, Map<string, Set<string>>>();
  for (const project of snapshot.compiler?.projects ?? [])
    for (const edge of project.imports) {
      if (edge.target === null || !placed.has(edge.target) || edge.namedImports === undefined || edge.namedImports === null) continue;
      const byImporter = imported.get(edge.target) ?? new Map<string, Set<string>>();
      byImporter.set(edge.file, new Set([...(byImporter.get(edge.file) ?? []), ...edge.namedImports]));
      imported.set(edge.target, byImporter);
    }
  return [...imported]
    .flatMap(([module, byImporter]) => {
      const parent = new Map<string, string>();
      const find = (name: string): string => {
        const up = parent.get(name) ?? name;
        if (up === name) return name;
        const top = find(up);
        parent.set(name, top);
        return top;
      };
      for (const names of byImporter.values()) {
        const [first, ...rest] = [...names];
        if (first === undefined) continue;
        if (!parent.has(first)) parent.set(first, first);
        for (const name of rest) {
          if (!parent.has(name)) parent.set(name, name);
          parent.set(find(name), find(first));
        }
      }
      const groups = new Map<string, Set<string>>();
      for (const name of parent.keys()) groups.set(find(name), new Set([...(groups.get(find(name)) ?? []), name]));
      const importersOf = (group: ReadonlySet<string>): number =>
        [...byImporter.values()].filter((names) => [...names].some((name) => group.has(name))).length;
      const substantial = [...groups.values()].filter((group) =>
        group.size >= SUBSTANTIAL_EXPORTS || importersOf(group) >= SUBSTANTIAL_IMPORTERS);
      if (substantial.length < 2) return [];
      const sorted = [...groups.values()].map((group) => [...group].sort()).sort((a, b) => ((a[0] ?? "") < (b[0] ?? "") ? -1 : 1));
      return [{ module, groups: sorted }];
    })
    .sort((a, b) => (a.module < b.module ? -1 : 1));
}
