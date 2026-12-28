import type { ExportTypeFieldFact } from "../primitives/compiler-facts.js";
import type { Snapshot } from "../primitives/snapshot.js";
import { cohesionReach } from "./cohesion-reach.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf } from "./placement-of.js";

export interface ExportGroups {
  readonly module: string;
  readonly groups: readonly (readonly string[])[];
}

export interface ExportGroupFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

const SUBSTANTIAL_EXPORTS = 3;
const SUBSTANTIAL_IMPORTERS = 2;

export function exportGroups(snapshot: Snapshot): ExportGroups[] {
  const { srcRoot, layerNames } = snapshot.config;
  const placed = new Set(
    snapshot.files
      .filter((file) => {
        if (file.type !== "source") return false;
        const at = placementOf(file.path, srcRoot, layerNames);
        return at.placed && (at.layer === "readings" || at.layer === "compositions");
      })
      .map((file) => file.path),
  );
  const projects = snapshot.compiler?.projects ?? [];
  const typesByFile = new Map<string, Map<string, { readonly names: string[]; hasParam: boolean }>>();
  const fieldsByFile = new Map<string, ExportTypeFieldFact[]>();
  for (const project of projects) {
    for (const entry of project.exportTypes ?? []) {
      const byType = typesByFile.get(entry.file) ?? new Map<string, { readonly names: string[]; hasParam: boolean }>();
      const rec = byType.get(entry.type) ?? { names: [], hasParam: false };
      rec.names.push(entry.export);
      if (entry.role === undefined || entry.role === "param" || entry.role === "both") rec.hasParam = true;
      byType.set(entry.type, rec);
      typesByFile.set(entry.file, byType);
    }
    for (const entry of project.exportTypeFields ?? [])
      fieldsByFile.set(entry.file, [...(fieldsByFile.get(entry.file) ?? []), entry]);
  }
  const { byTarget } = cohesionReach(snapshot);
  const imported = [...byTarget].filter(([module]) => placed.has(module));
  return imported
    .flatMap(([module, byImporter]) => {
      const importerCountByExport = new Map<string, number>();
      for (const names of byImporter.values()) {
        for (const name of names) importerCountByExport.set(name, (importerCountByExport.get(name) ?? 0) + 1);
      }
      const fileFields = fieldsByFile.get(module) ?? [];
      const fieldAccessedTypes = new Set(fileFields.map((entry) => entry.type));
      const byTypeField = new Map<string, string[]>();
      for (const entry of fileFields) {
        const key = `${entry.type}\u0000${entry.field}`;
        byTypeField.set(key, [...(byTypeField.get(key) ?? []), entry.export]);
      }
      const importersOf = (group: ReadonlySet<string>): number =>
        [...byImporter.values()].filter((names) => [...names].some((name) => group.has(name))).length;
      const computeGroups = (peelHubs: boolean): readonly (readonly string[])[] => {
        const parent = new Map<string, string>();
        const find = (name: string): string => {
          const up = parent.get(name) ?? name;
          if (up === name) return name;
          const top = find(up);
          parent.set(name, top);
          return top;
        };
        const union = (a: string, b: string): void => {
          if (!parent.has(a) || !parent.has(b)) return;
          parent.set(find(a), find(b));
        };
        for (const name of importerCountByExport.keys()) parent.set(name, name);
        for (const names of byImporter.values()) {
          if (!peelHubs) {
            const [first, ...rest] = names;
            if (first !== undefined) for (const next of rest) union(first, next);
          } else {
            const exclusive = [...names].filter((name) => (importerCountByExport.get(name) ?? 0) === 1);
            const shared = [...names].filter((name) => (importerCountByExport.get(name) ?? 0) > 1);
            const [firstExcl, ...restExcl] = exclusive;
            if (firstExcl !== undefined) for (const next of restExcl) union(firstExcl, next);
            const [firstShared, ...restShared] = shared;
            if (firstShared !== undefined) for (const next of restShared) union(firstShared, next);
          }
        }
        for (const names of byTypeField.values()) {
          const [first, ...rest] = names.filter((name) => parent.has(name));
          if (first !== undefined) for (const next of rest) union(first, next);
        }
        for (const [typeKey, rec] of typesByFile.get(module) ?? []) {
          if (!rec.hasParam) continue;
          const isOwnType = typeKey.startsWith(`${module}:`);
          if (!isOwnType && fieldAccessedTypes.has(typeKey)) continue;
          const [first, ...rest] = rec.names.filter((name) => parent.has(name));
          if (first !== undefined) for (const next of rest) union(first, next);
        }
        const groups = new Map<string, Set<string>>();
        for (const name of parent.keys()) groups.set(find(name), new Set([...(groups.get(find(name)) ?? []), name]));
        const substantial = [...groups.values()].filter((group) =>
          peelHubs
            ? [...group].filter((name) => (importerCountByExport.get(name) ?? 0) === 1).length >= SUBSTANTIAL_EXPORTS
            : group.size >= SUBSTANTIAL_EXPORTS || importersOf(group) >= SUBSTANTIAL_IMPORTERS,
        );
        if (substantial.length < 2) return [];
        return [...groups.values()]
          .map((group) => [...group].sort())
          .sort((a, b) => ((a[0] ?? "") < (b[0] ?? "") ? -1 : 1));
      };
      const standard = computeGroups(false);
      const groups = standard.length >= 2 ? standard : computeGroups(true);
      if (groups.length < 2) return [];
      return [{ module, groups }];
    })
    .sort((a, b) => (a.module < b.module ? -1 : 1));
}

export function exportGroupFindings(snapshot: Snapshot): ExportGroupFinding[] {
  return exportGroups(snapshot)
    .flatMap(({ module, groups }) =>
      groups.map(
        (group): ExportGroupFinding => ({
          ...finding(
            "R4",
            "import-groups",
            module,
            `Exports {${group.join(", ")}} are imported separately from the other groups in this module: split it.`,
            group[0] ?? "",
          ),
          category: "legacy-debt",
          status: "violation",
          blocking: true,
          limit: "",
        }),
      ),
    )
    .sort(byDebtKey);
}
