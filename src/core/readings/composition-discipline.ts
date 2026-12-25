import type { Snapshot } from "../primitives/snapshot.js";
import { adapterPath, zoneOf } from "./capability-context.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf } from "./placement-of.js";

export interface ModuleRequirement {
  readonly path: string;
  readonly direct: readonly string[];
  readonly inherited: readonly string[];
}

export interface CompositionDisciplineFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

export function compositionDiscipline(
  snapshot: Snapshot,
  requirements: readonly ModuleRequirement[],
): CompositionDisciplineFinding[] {
  const { srcRoot, layerNames, oracleRoot } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const produceAdapters = (snapshot.config.adapters ?? []).filter((adapter) => adapter.kind === "produce");
  const producePaths = new Set(produceAdapters.map((adapter) => adapterPath(snapshot, adapter.module)));
  const produceCapabilities = new Set(produceAdapters.map((adapter) => adapter.capability));
  const inheritedByPath = new Map(requirements.map((entry) => [entry.path, entry.inherited]));
  const seen = new Map<string, CompositionDisciplineFinding>();
  const add = (rule: "R1" | "R2", check: string, path: string, fix: string, detail?: string): void => {
    const item: CompositionDisciplineFinding = {
      ...finding(rule, check, path, fix, detail),
      category: "legacy-debt",
      status: "violation",
      blocking: true,
      limit: "",
    };
    seen.set(item.debtKey, item);
  };
  for (const project of snapshot.compiler?.projects ?? [])
    for (const edge of project.imports) {
      if (edge.typeOnly || edge.target === null) continue;
      if (edge.file.startsWith(proofPrefix) || edge.target.startsWith(proofPrefix)) continue;
      if (producePaths.has(edge.target)) continue;
      const from = placementOf(edge.file, srcRoot, layerNames);
      const to = placementOf(edge.target, srcRoot, layerNames);
      if (
        from.placed &&
        to.placed &&
        from.layer === "compositions" &&
        to.layer === "compositions" &&
        from.zone === to.zone
      )
        add(
          "R2",
          "composition-edge",
          edge.file,
          "Move shared logic into a reading so compositions in the same zone stay flat.",
          edge.target,
        );
    }
  for (const file of snapshot.files) {
    if (file.type !== "source" || file.path.startsWith(proofPrefix)) continue;
    const at = placementOf(file.path, srcRoot, layerNames);
    if (!at.placed || at.layer !== "compositions" || producePaths.has(file.path)) continue;
    if ((inheritedByPath.get(file.path)?.length ?? 0) === 0)
      add(
        "R1",
        "pure-composition",
        file.path,
        "Move pure logic to readings/; a composition without adapter or producer authority is a reading.",
      );
  }
  for (const { path, inherited } of requirements) {
    if (path.startsWith(proofPrefix) || zoneOf(snapshot, path) !== "shell") continue;
    for (const capability of inherited)
      if (produceCapabilities.has(capability))
        add(
          "R1",
          "shell-producer",
          path,
          "Decide write sets in core and pass plain data across the shell boundary instead of invoking a producer from shell.",
          capability,
        );
  }
  for (const project of snapshot.compiler?.projects ?? []) {
    const nodesByFile = new Map<string, Map<string, NonNullable<typeof project.internalNodes>[number]>>();
    for (const node of project.internalNodes ?? []) {
      if (node.nested === true) continue;
      const map = nodesByFile.get(node.file) ?? new Map();
      if (!map.has(node.name)) map.set(node.name, node);
      nodesByFile.set(node.file, map);
    }
    for (const [file, nodes] of nodesByFile) {
      if (file.startsWith(proofPrefix) || producePaths.has(file)) continue;
      const at = placementOf(file, srcRoot, layerNames);
      if (!at.placed || at.layer !== "compositions") continue;
      if ((inheritedByPath.get(file)?.length ?? 0) === 0) continue;
      const effectful = new Set<string>();
      for (const node of nodes.values()) {
        const directEffect =
          node.mutable === true ||
          node.externalEffect === true ||
          node.imports.some((imp) => (inheritedByPath.get(imp)?.length ?? 0) > 0);
        if (directEffect) effectful.add(node.name);
      }
      let changed = true;
      while (changed) {
        changed = false;
        for (const node of nodes.values()) {
          if (effectful.has(node.name)) continue;
          if (node.calls.some((callee) => effectful.has(callee))) {
            effectful.add(node.name);
            changed = true;
          }
        }
      }
      for (const node of nodes.values()) {
        if (node.kind !== "function" || effectful.has(node.name)) continue;
        add(
          "R1",
          "pure-helper-in-composition",
          file,
          `Move pure helper ${node.name} into a reading; keep only effectful wiring in compositions.`,
          node.name,
        );
      }
    }
  }
  return [...seen.values()].sort(byDebtKey);
}
