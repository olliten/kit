import type { CompilerFacts, ExportReachFact } from "../primitives/compiler-facts.js";
import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf, proofOf } from "./placement-of.js";
import { moduleHomes } from "./proof-reach.js";
import { twinOf } from "./stripped-check.js";

type ExportRecord = CompilerFacts["projects"][number]["exports"][number];

export interface EntryReachFinding extends Finding {
  readonly category: "placed-violation" | "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

const placedViolation = (item: Finding): EntryReachFinding => ({
  ...item,
  category: "placed-violation",
  status: "violation",
  blocking: true,
  limit: "",
});

const legacyDebt = (item: Finding): EntryReachFinding => ({
  ...item,
  category: "legacy-debt",
  status: "violation",
  blocking: true,
  limit: "",
});

export function entryReach(snapshot: Snapshot): EntryReachFinding[] {
  const entries = snapshot.config.entries;
  if (entries === undefined || entries.length === 0) return [];
  const { srcRoot, oracleRoot, layerNames, stripped, pending } = snapshot.config;
  const knownFiles = new Set(snapshot.files.map((file) => file.path));
  const findings: EntryReachFinding[] = [];
  for (const entry of entries)
    if (!knownFiles.has(entry))
      findings.push(
        placedViolation(
          finding("R1", "missing-entry", entry, "List an existing source file under entries, or remove this path."),
        ),
      );
  const twins = new Map(
    (stripped ?? []).flatMap((module) => {
      const twin = twinOf(module);
      return twin === undefined ? [] : [[twin, module] as const];
    }),
  );
  const canonical = (path: string): string => twins.get(path) ?? path;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const isProof = (path: string): boolean => proofOf(path, oracleRoot) !== null || path.startsWith(proofPrefix);
  const projects = snapshot.compiler?.projects ?? [];
  const compiled = new Set(projects.flatMap((project) => [...project.files, ...project.ambientFiles]).map(canonical));
  const edges = new Map<string, Set<string>>();
  const uncompiledEdges = new Map<string, Set<string>>();
  const addEdge = (map: Map<string, Set<string>>, from: string, to: string): void => {
    const src = canonical(from);
    const dst = canonical(to);
    const next = map.get(src) ?? new Set<string>();
    next.add(dst);
    map.set(src, next);
  };
  for (const project of projects)
    for (const edge of project.imports)
      if (!edge.typeOnly && edge.target !== null) addEdge(edges, edge.file, edge.target);
  for (const edge of snapshot.imports) {
    if (!compiled.has(canonical(edge.from))) {
      addEdge(edges, edge.from, edge.to);
      if (!isProof(canonical(edge.from)) && !isProof(canonical(edge.to)))
        addEdge(uncompiledEdges, edge.from, edge.to);
    }
  }
  const validEntries = entries.filter((entry) => knownFiles.has(entry)).map(canonical);
  const entrySet = new Set(validEntries);
  const reached = new Set<string>(validEntries);
  const queue = [...validEntries];
  for (let current = queue.pop(); current !== undefined; current = queue.pop())
    for (const target of edges.get(current) ?? [])
      if (!reached.has(target)) {
        reached.add(target);
        queue.push(target);
      }

  const runtimeFiles = new Set<string>();
  const ownExportsByFile = new Map<string, Map<string, ExportRecord>>();
  const reexportsByFile = new Map<string, Set<string>>();
  const reachEdges = new Map<string, ExportReachFact[]>();
  const seenReachEdges = new Set<string>();
  for (const project of projects) {
    for (const exp of project.exports) {
      if (exp.value !== true) continue;
      const file = canonical(exp.file);
      runtimeFiles.add(file);
      if (canonical(exp.declarationFile) === file) {
        const map = ownExportsByFile.get(file) ?? new Map<string, ExportRecord>();
        if (!map.has(exp.name)) map.set(exp.name, exp);
        ownExportsByFile.set(file, map);
      } else {
        const set = reexportsByFile.get(file) ?? new Set<string>();
        set.add(exp.name);
        reexportsByFile.set(file, set);
      }
    }
    for (const edge of project.exportReach ?? []) {
      const file = canonical(edge.file);
      const targetFile = canonical(edge.targetFile);
      if (isProof(file) || isProof(targetFile)) continue;
      const dedupKey = `${file}\u0000${edge.holder}\u0000${targetFile}\u0000${edge.targetExport}\u0000${edge.property ?? ""}`;
      if (seenReachEdges.has(dedupKey)) continue;
      seenReachEdges.add(dedupKey);
      const key = `${file}\u0000${edge.holder}`;
      const list = reachEdges.get(key) ?? [];
      list.push({
        file,
        holder: edge.holder,
        targetFile,
        targetExport: edge.targetExport,
        ...(edge.property === undefined ? {} : { property: edge.property }),
      });
      reachEdges.set(key, list);
    }
  }

  const reachedSymbols = new Set<string>();
  const reachedProps = new Map<string, Set<string>>();
  const visitedStates = new Set<string>();
  const worklist: { readonly file: string; readonly symbol: string; readonly property?: string }[] = [];
  const enqueue = (file: string, symbol: string, property?: string): void => {
    if (isProof(file)) return;
    if (symbol !== "<module>") enqueue(file, "<module>");
    const stateKey = `${file}\u0000${symbol}\u0000${property ?? ""}`;
    if (visitedStates.has(stateKey)) return;
    visitedStates.add(stateKey);
    worklist.push(property === undefined ? { file, symbol } : { file, symbol, property });
  };
  for (const entry of validEntries) {
    enqueue(entry, "<module>");
    for (const exp of ownExportsByFile.get(entry)?.values() ?? [])
      enqueue(
        entry,
        exp.name,
        exp.namespaceObject === true && (exp.namespaceProperties?.length ?? 0) > 0 ? "*" : undefined,
      );
  }
  for (let current = worklist.pop(); current !== undefined; current = worklist.pop()) {
    const { file, symbol, property } = current;
    if (symbol === "*") {
      enqueue(file, "<module>");
      for (const exp of ownExportsByFile.get(file)?.values() ?? [])
        enqueue(
          file,
          exp.name,
          exp.namespaceObject === true && (exp.namespaceProperties?.length ?? 0) > 0 ? "*" : undefined,
        );
      for (const name of reexportsByFile.get(file) ?? []) enqueue(file, name, "*");
      continue;
    }
    const symbolKey = `${file}\u0000${symbol}`;
    reachedSymbols.add(symbolKey);
    const ownExp = ownExportsByFile.get(file)?.get(symbol);
    if (
      ownExp !== undefined &&
      ownExp.namespaceObject === true &&
      ownExp.namespaceProperties !== undefined &&
      ownExp.namespaceProperties.length > 0
    ) {
      const props = reachedProps.get(symbolKey) ?? new Set<string>();
      reachedProps.set(symbolKey, props);
      if (property === undefined || property === "*") {
        for (const prop of ownExp.namespaceProperties) {
          props.add(prop.property);
          enqueue(file, prop.target);
        }
      } else {
        props.add(property);
        for (const prop of ownExp.namespaceProperties)
          if (prop.property === property) enqueue(file, prop.target);
      }
    }
    const isReexport = reexportsByFile.get(file)?.has(symbol) === true;
    for (const edge of reachEdges.get(symbolKey) ?? []) {
      const nextProp = edge.property ?? (isReexport ? property : undefined);
      enqueue(edge.targetFile, edge.targetExport, nextProp);
    }
    if (symbol === "<module>" && !compiled.has(file))
      for (const target of uncompiledEdges.get(file) ?? []) enqueue(target, "*");
  }

  const pendingClaims = new Set(
    (pending ?? []).flatMap((row) => ("claim" in row ? [row.claim] : [])),
  );
  const runtimeAttribution = snapshot.config.proofs?.attribution === "runtime";
  const homes = moduleHomes(snapshot);
  const liveModules = new Set<string>();
  for (const claim of snapshot.claims ?? []) {
    if (claim.state?.kind === "target" || pendingClaims.has(`${claim.file}:${claim.anchor}`)) continue;
    for (const term of claim.terms ?? [])
      for (const home of homes.get(term.toLowerCase().trim()) ?? []) liveModules.add(home);
  }
  for (const file of snapshot.files) {
    if (file.type !== "source") continue;
    const at = placementOf(file.path, srcRoot, layerNames);
    if (!at.placed) continue;
    if (isProof(file.path)) continue;
    if (!runtimeAttribution && !liveModules.has(file.path)) continue;
    const canonFile = canonical(file.path);
    if (compiled.has(canonFile) && !runtimeFiles.has(canonFile)) continue;
    if (!reached.has(canonFile)) {
      findings.push(
        placedViolation(
          finding(
            "R1",
            "unreachable-module",
            file.path,
            "Import this module from an app entry under entries, mark its claims State: target, or delete it.",
          ),
        ),
      );
      continue;
    }
    if (entrySet.has(canonFile)) continue;
    for (const exp of ownExportsByFile.get(canonFile)?.values() ?? []) {
      if (
        exp.namespaceObject === true &&
        exp.namespaceProperties !== undefined &&
        exp.namespaceProperties.length > 0
      ) {
        const props = reachedProps.get(`${canonFile}\u0000${exp.name}`);
        for (const prop of exp.namespaceProperties) {
          if (
            props?.has(prop.property) === true ||
            reachedSymbols.has(`${canonFile}\u0000${prop.target}`)
          )
            continue;
          findings.push(
            legacyDebt(
              finding(
                "R1",
                "unreachable-export",
                file.path,
                `Call ${exp.name}.${prop.property} from a path reached by entries, or remove the dead export.`,
                `${exp.name}.${prop.property}`,
              ),
            ),
          );
        }
      } else if (!reachedSymbols.has(`${canonFile}\u0000${exp.name}`)) {
        findings.push(
          legacyDebt(
            finding(
              "R1",
              "unreachable-export",
              file.path,
              `Call ${exp.name} from a path reached by entries, or remove the dead export.`,
              exp.name,
            ),
          ),
        );
      }
    }
  }
  return findings.sort(byDebtKey);
}
