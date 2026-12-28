import type { Snapshot } from "../primitives/snapshot.js";

export interface CohesionReachOptions {
  readonly excludedImporters?: readonly string[];
  readonly excludeTests?: boolean;
}

export interface CohesionReach {
  readonly ownValues: ReadonlyMap<string, ReadonlySet<string>>;
  readonly byTarget: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>;
}

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

export function cohesionReach(snapshot: Snapshot, options?: CohesionReachOptions): CohesionReach {
  const { oracleRoot } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const excludedImporters = new Set<string>(options?.excludedImporters ?? []);
  const excludeTests = options?.excludeTests === true;
  const isIncludedImporter = (file: string): boolean => {
    if (excludedImporters.has(file)) return false;
    if (excludeTests && (file.startsWith(proofPrefix) || TEST_FILE.test(file))) return false;
    return true;
  };

  const projects = snapshot.compiler?.projects ?? [];
  const ownValues = new Map<string, Set<string>>();
  const namespaces = new Map<
    string,
    Map<string, readonly { readonly property: string; readonly target: string; readonly own?: true }[]>
  >();

  for (const project of projects) {
    for (const exp of project.exports) {
      if (exp.declarationFile !== exp.file || exp.value !== true) continue;
      if (exp.namespaceObject === true) {
        const props = exp.namespaceProperties ?? [];
        const fileNs = namespaces.get(exp.file) ?? new Map();
        fileNs.set(exp.name, props);
        namespaces.set(exp.file, fileNs);
        for (const prop of props) {
          if (prop.own !== true) continue;
          const set = ownValues.get(exp.file) ?? new Set<string>();
          set.add(prop.target);
          ownValues.set(exp.file, set);
        }
        continue;
      }
      const set = ownValues.get(exp.file) ?? new Set<string>();
      set.add(exp.name);
      ownValues.set(exp.file, set);
    }
  }

  const byTarget = new Map<string, Map<string, Set<string>>>();
  const addUse = (targetFile: string, importer: string, member: string): void => {
    const byImporter = byTarget.get(targetFile) ?? new Map<string, Set<string>>();
    const set = byImporter.get(importer) ?? new Set<string>();
    set.add(member);
    byImporter.set(importer, set);
    byTarget.set(targetFile, byImporter);
  };

  for (const project of projects) {
    for (const edge of project.imports) {
      if (
        edge.typeOnly ||
        edge.target === null ||
        edge.target === edge.file ||
        edge.namedImports === undefined ||
        edge.namedImports === null ||
        !isIncludedImporter(edge.file)
      )
        continue;
      const values = ownValues.get(edge.target);
      if (values === undefined) continue;
      for (const name of edge.namedImports) {
        if (values.has(name)) addUse(edge.target, edge.file, name);
      }
    }
    for (const reach of project.exportReach ?? []) {
      if (reach.file === reach.targetFile || !isIncludedImporter(reach.file)) continue;
      const values = ownValues.get(reach.targetFile);
      if (values === undefined) continue;
      const nsProps = namespaces.get(reach.targetFile)?.get(reach.targetExport);
      if (reach.targetExport === "*") {
        for (const name of values) addUse(reach.targetFile, reach.file, name);
      } else if (nsProps !== undefined) {
        if (reach.property === undefined || reach.property === "*") {
          for (const prop of nsProps) {
            if (values.has(prop.target)) addUse(reach.targetFile, reach.file, prop.target);
          }
        } else {
          for (const prop of nsProps) {
            if (prop.property === reach.property && values.has(prop.target)) {
              addUse(reach.targetFile, reach.file, prop.target);
            }
          }
        }
      } else if (values.has(reach.targetExport)) {
        addUse(reach.targetFile, reach.file, reach.targetExport);
      }
    }
  }

  return { ownValues, byTarget };
}
