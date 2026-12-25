import type { ExportTypeFieldFact } from "../primitives/compiler-facts.js";
import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { moduleCohesion } from "./module-cohesion.js";
import { placementOf } from "./placement-of.js";

export interface NarrowCohesionFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

export function narrowCohesion(snapshot: Snapshot): NarrowCohesionFinding[] {
  const { srcRoot, layerNames, oracleRoot, bootstraps = [], entries = [] } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const excludedImporters = new Set<string>([...bootstraps, ...entries]);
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
  const typesByFile = new Map<string, Map<string, string[]>>();
  const fieldsByFile = new Map<string, ExportTypeFieldFact[]>();
  const coImportsByFile = new Map<string, Map<string, Set<string>>>();

  for (const project of projects) {
    for (const link of project.moduleLinks ?? [])
      linksByFile.set(link.file, [...(linksByFile.get(link.file) ?? []), link]);
    for (const entry of project.exportTypes ?? []) {
      const byType = typesByFile.get(entry.file) ?? new Map<string, string[]>();
      byType.set(entry.type, [...(byType.get(entry.type) ?? []), entry.export]);
      typesByFile.set(entry.file, byType);
    }
    for (const entry of project.exportTypeFields ?? [])
      fieldsByFile.set(entry.file, [...(fieldsByFile.get(entry.file) ?? []), entry]);
    for (const edge of project.imports) {
      if (
        edge.typeOnly ||
        edge.target === null ||
        edge.namedImports === undefined ||
        edge.namedImports === null ||
        excludedImporters.has(edge.file) ||
        edge.file.startsWith(proofPrefix) ||
        /\.(test|spec)\.[cm]?[jt]sx?$/.test(edge.file)
      )
        continue;
      const byImporter = coImportsByFile.get(edge.target) ?? new Map<string, Set<string>>();
      const set = byImporter.get(edge.file) ?? new Set<string>();
      for (const name of edge.namedImports) set.add(name);
      byImporter.set(edge.file, set);
      coImportsByFile.set(edge.target, byImporter);
    }
  }

  const alreadyReported = new Set(moduleCohesion(snapshot).map((item) => `${item.path}\u0000${item.debtKey.slice(item.debtKey.lastIndexOf(":") + 1)}`));
  const findings: NarrowCohesionFinding[] = [];

  for (const [file, values] of ownValues) {
    if (file.startsWith(proofPrefix)) continue;
    const at = placementOf(file, srcRoot, layerNames);
    if (!at.placed || (at.layer !== "readings" && at.layer !== "compositions")) continue;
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

    const fileFields = fieldsByFile.get(file) ?? [];
    const fieldAccessedTypes = new Set(fileFields.map((entry) => entry.type));
    const byTypeField = new Map<string, string[]>();
    for (const entry of fileFields) {
      const key = `${entry.type}\u0000${entry.field}`;
      byTypeField.set(key, [...(byTypeField.get(key) ?? []), entry.export]);
    }
    for (const names of byTypeField.values()) {
      const [first, ...rest] = names;
      if (first !== undefined) for (const next of rest) union(first, next);
    }
    for (const [typeKey, names] of typesByFile.get(file) ?? []) {
      if (fieldAccessedTypes.has(typeKey)) continue;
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
    for (const group of sorted) {
      const first = group[0] ?? "";
      if (alreadyReported.has(`${file}\u0000${first}`)) continue;
      findings.push({
        ...finding(
          "R4",
          "narrow-cohesion",
          file,
          `Exports {${group.join(", ")}} connect only through a bootstrap/entry import or disjoint fields of a shared type: split the module and narrow its input types.`,
          first,
        ),
        category: "legacy-debt",
        status: "violation",
        blocking: true,
        limit: "",
      });
    }
  }
  return findings.sort(byDebtKey);
}
