import type { InternalNodeFact } from "../primitives/compiler-facts.js";
import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf } from "./placement-of.js";

export interface InternalIslandsFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

export function internalIslands(snapshot: Snapshot): InternalIslandsFinding[] {
  const { srcRoot, layerNames, oracleRoot } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const nodesByFile = new Map<string, Map<string, InternalNodeFact>>();
  for (const project of snapshot.compiler?.projects ?? [])
    for (const node of project.internalNodes ?? []) {
      const map = nodesByFile.get(node.file) ?? new Map<string, InternalNodeFact>();
      if (!map.has(node.name)) map.set(node.name, node);
      nodesByFile.set(node.file, map);
    }

  const isNonPrimitiveTarget = (target: string): boolean => {
    const at = placementOf(target, srcRoot, layerNames);
    return !(at.placed && at.layer === "primitives");
  };

  const findings: InternalIslandsFinding[] = [];
  for (const [file, nodes] of nodesByFile) {
    if (file.startsWith(proofPrefix)) continue;
    const at = placementOf(file, srcRoot, layerNames);
    if (!at.placed || (at.layer !== "readings" && at.layer !== "compositions")) continue;
    if (nodes.size < 2) continue;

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

    for (const name of nodes.keys()) parent.set(name, name);
    const byDomainImport = new Map<string, string[]>();
    for (const node of nodes.values()) {
      for (const callee of node.calls) if (nodes.has(callee)) union(node.name, callee);
      for (const imp of node.imports) {
        if (!isNonPrimitiveTarget(imp)) continue;
        byDomainImport.set(imp, [...(byDomainImport.get(imp) ?? []), node.name]);
      }
    }
    for (const users of byDomainImport.values()) {
      const [first, ...rest] = users;
      if (first !== undefined) for (const next of rest) union(first, next);
    }

    const components = new Map<
      string,
      { names: string[]; domainImports: Set<string>; topLevelFunctions: number }
    >();
    for (const node of nodes.values()) {
      const root = find(node.name);
      const entry = components.get(root) ?? {
        names: [],
        domainImports: new Set<string>(),
        topLevelFunctions: 0,
      };
      entry.names.push(node.name);
      if (node.nested !== true && node.kind === "function") entry.topLevelFunctions += 1;
      for (const imp of node.imports) if (isNonPrimitiveTarget(imp)) entry.domainImports.add(imp);
      components.set(root, entry);
    }

    const islands = [...components.values()]
      .filter((comp) => comp.domainImports.size > 0 || comp.topLevelFunctions >= 2)
      .map((comp) => ({
        names: [...comp.names].sort(),
        imports: [...comp.domainImports].sort(),
      }))
      .sort((a, b) => ((a.names[0] ?? "") < (b.names[0] ?? "") ? -1 : 1));

    if (islands.length < 2) continue;
    for (const island of islands) {
      const first = island.names[0] ?? "";
      const detail =
        island.imports.length > 0
          ? `domain island (${island.imports.join(", ")})`
          : "pure helper subsystem";
      findings.push({
        ...finding(
          "R4",
          "internal-islands",
          file,
          `Private helpers {${island.names.join(", ")}} form a disconnected ${detail} behind this module's exports: split it.`,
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
