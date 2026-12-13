import ts from "typescript";
import type { CompilerFacts } from "../../core/primitives/compiler-facts.js";
import { moduleFileOf, placementOf } from "../../core/readings/placement-of.js";
import type { ProgramScope } from "../primitives/program-scope.js";
import type { BehaviourReading } from "./behaviour-reading.js";
import type { ContractReading } from "./contract-reading.js";
import type { FileScope } from "./file-scope.js";
import type { NativeReading } from "./native-reading.js";

type Project = CompilerFacts["projects"][number];

// The contracts a file declares, with their operations, ports and native authority, and the values it
// constructs of a named type: an object literal, or a class implementing an interface, which constructs that
// interface's values as a literal does. An adapter's registered contract may instead be a type it imports from a
// placed primitive, where its proofs share it as data; the adapter then holds that contract as its own.
export function contractRecorder(
  { checker, config, local, source }: ProgramScope,
  { nativeContract }: NativeReading,
  { operationsOf, portsOf, contractIdentity, typeNames }: ContractReading,
  { typeFacts }: BehaviourReading,
) {
  const contracts: Project["contracts"][number][] = [];
  const constructions: Project["constructions"][number][] = [];
  const registered = (config.adapters ?? []).flatMap((adapter) =>
    adapter.contract === undefined
      ? []
      : [{ file: moduleFileOf(adapter.module, config.srcRoot, config.layerNames), type: adapter.contract.type }],
  );
  const contract = (path: string, name: string, type: ts.Type): void => {
    contracts.push({
      file: path,
      name,
      operations: operationsOf(type),
      type: contractIdentity(type),
      ...nativeContract(type),
      ...portsOf(type),
    });
  };
  return {
    contracts,
    constructions,
    visit({ sf, path, site }: FileScope, node: ts.Node): void {
      if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node))
        contract(path, node.name.text, checker.getTypeAtLocation(node));
      if (
        ts.isImportSpecifier(node) &&
        registered.some((adapter) => adapter.file === path && adapter.type === node.name.text)
      ) {
        const imported = checker.getSymbolAtLocation(node.name);
        const target = imported === undefined ? undefined : checker.getAliasedSymbol(imported);
        const home = target?.declarations?.find(
          (declaration) => ts.isInterfaceDeclaration(declaration) || ts.isTypeAliasDeclaration(declaration),
        );
        const homeFile = home === undefined ? undefined : local(home.getSourceFile().fileName);
        const at = homeFile === undefined ? undefined : placementOf(homeFile, config.srcRoot, config.layerNames);
        if (home !== undefined && homeFile !== undefined && source.has(homeFile) && at?.placed && at.layer === "primitives")
          contract(path, node.name.text, checker.getTypeAtLocation(home));
      }
      if (ts.isObjectLiteralExpression(node)) {
        const type = checker.getContextualType(node) ?? checker.getTypeAtLocation(node);
        constructions.push({
          file: path,
          start: node.getStart(sf),
          site: site(node, "construction"),
          callable: typeFacts(type).callable,
          types: [
            ...typeNames(type),
            ...node.properties.flatMap((property) =>
              ts.isSpreadAssignment(property) ? typeNames(checker.getTypeAtLocation(property.expression)) : [],
            ),
          ],
          spread: node.properties.some(ts.isSpreadAssignment),
        });
      }
      if (ts.isClassLike(node))
        for (const clause of node.heritageClauses ?? [])
          if (clause.token === ts.SyntaxKind.ImplementsKeyword)
            for (const implemented of clause.types)
              constructions.push({
                file: path,
                start: implemented.getStart(sf),
                site: site(implemented, "construction"),
                callable: false,
                types: typeNames(checker.getTypeAtLocation(implemented)),
                spread: false,
              });
    },
  };
}
