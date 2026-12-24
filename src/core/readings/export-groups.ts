import type { Snapshot } from "../primitives/snapshot.js";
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
  const ownValues = new Map<string, Set<string>>();
  for (const project of projects)
    for (const exp of project.exports) {
      if (exp.declarationFile !== exp.file || exp.value !== true || exp.namespaceObject === true) continue;
      const set = ownValues.get(exp.file) ?? new Set<string>();
      set.add(exp.name);
      ownValues.set(exp.file, set);
    }
  const imported = new Map<string, Map<string, Set<string>>>();
  for (const project of projects)
    for (const edge of project.imports) {
      if (
        edge.typeOnly ||
        edge.target === null ||
        !placed.has(edge.target) ||
        edge.namedImports === undefined ||
        edge.namedImports === null
      )
        continue;
      const values = ownValues.get(edge.target);
      if (values === undefined) continue;
      const names = edge.namedImports.filter((name) => values.has(name));
      if (names.length === 0) continue;
      const byImporter = imported.get(edge.target) ?? new Map<string, Set<string>>();
      byImporter.set(edge.file, new Set([...(byImporter.get(edge.file) ?? []), ...names]));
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
