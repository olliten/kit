import ts from "typescript";
import type { CompilerFacts } from "../../core/primitives/compiler-facts.js";
import { moduleFileOf } from "../../core/readings/placement-of.js";
import type { ProgramScope } from "../primitives/program-scope.js";
import type { BehaviourReading } from "./behaviour-reading.js";
import type { ContractReading } from "./contract-reading.js";
import type { FileScope } from "./file-scope.js";
import type { SyntaxReading } from "./syntax-reading.js";

type Project = CompilerFacts["projects"][number];

export function importRecorder(
  { config, checker, local, source }: ProgramScope,
  importTarget: (specifier: string, containingFile: string) => string | null,
  ambientTargets: ReadonlyMap<string, { readonly declarationTarget: string }>,
  { targetOf, typeOnlyOf }: SyntaxReading,
  { contractIdentity }: ContractReading,
  { acceptsBehaviour }: BehaviourReading,
) {
  const imports: Project["imports"][number][] = [];
  const exports: Project["exports"][number][] = [];
  return {
    imports,
    exports,
    visit({ sf, path }: FileScope, node: ts.Node): void {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier !== undefined &&
        ts.isStringLiteral(node.moduleSpecifier)
      )
        imports.push({
          file: path,
          specifier: node.moduleSpecifier.text,
          target: importTarget(node.moduleSpecifier.text, sf.fileName),
          ...ambientTargets.get(JSON.stringify(node.moduleSpecifier.text)),
          typeOnly: typeOnlyOf(node),
          namedImports:
            ts.isImportDeclaration(node) &&
            node.importClause?.name === undefined &&
            node.importClause?.namedBindings !== undefined &&
            ts.isNamedImports(node.importClause.namedBindings)
              ? node.importClause.namedBindings.elements
                  .filter((binding) => !binding.isTypeOnly)
                  .map((binding) => (binding.propertyName ?? binding.name).text)
              : null,
        });
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const specifier = node.arguments[0];
        if (specifier !== undefined && ts.isStringLiteralLike(specifier))
          imports.push({
            file: path,
            specifier: specifier.text,
            target: importTarget(specifier.text, sf.fileName),
            ...ambientTargets.get(JSON.stringify(specifier.text)),
            typeOnly: false,
            namedImports: null,
          });
      }
    },
    end({ sf, path }: FileScope): void {
      const module = checker.getSymbolAtLocation(sf);
      for (const exported of module === undefined ? [] : checker.getExportsOfModule(module)) {
        const target = (exported.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(exported) : exported;
        const declaration = target.valueDeclaration ?? target.declarations?.[0];
        if (declaration === undefined) continue;
        const type = checker.getTypeAtLocation(declaration);
        const explicit =
          ts.isVariableDeclaration(declaration) ||
          ts.isFunctionDeclaration(declaration) ||
          ts.isPropertyDeclaration(declaration)
            ? declaration.type !== undefined
            : ts.isInterfaceDeclaration(declaration) ||
              ts.isTypeAliasDeclaration(declaration) ||
              ts.isClassDeclaration(declaration) ||
              ts.isEnumDeclaration(declaration);
        const initializer = ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
        const signatures = type.getCallSignatures();
        const returnNode = signatures.length === 1 ? signatures[0]?.getDeclaration()?.type : undefined;
        const resultDeclaration =
          returnNode !== undefined && ts.isTypeReferenceNode(returnNode) ? targetOf(returnNode.typeName) : undefined;
        const returned =
          signatures.length === 1 && signatures[0] !== undefined
            ? checker.getReturnTypeOfSignature(signatures[0])
            : undefined;
        const actualResultSymbol = returned?.aliasSymbol ?? returned?.symbol;
        const actualResultIdentity = returned === undefined ? null : contractIdentity(returned);
        const resultType =
          resultDeclaration !== undefined &&
          (ts.isInterfaceDeclaration(resultDeclaration) || ts.isTypeAliasDeclaration(resultDeclaration)) &&
          actualResultSymbol?.name === resultDeclaration.name.text &&
          source.has(local(resultDeclaration.getSourceFile().fileName))
            ? actualResultIdentity
            : null;
        const namespaceProperties =
          (target.flags & ts.SymbolFlags.Value) !== 0
            ? namespacePropertiesOf(declaration, checker, local, path)
            : undefined;
        exports.push({
          file: path,
          name: exported.name,
          declarationFile: local(declaration.getSourceFile().fileName),
          explicit,
          any: (type.flags & ts.TypeFlags.Any) !== 0,
          unknown: (type.flags & ts.TypeFlags.Unknown) !== 0,
          primitive:
            (type.flags &
              (ts.TypeFlags.String |
                ts.TypeFlags.Number |
                ts.TypeFlags.Boolean |
                ts.TypeFlags.BigInt |
                ts.TypeFlags.ESSymbol)) !==
            0,
          union: type.isUnion(),
          satisfies:
            initializer !== undefined && ts.isSatisfiesExpression(initializer)
              ? initializer.type.getText(declaration.getSourceFile())
              : null,
          resultType,
          ...((target.flags & ts.SymbolFlags.Value) !== 0 ? { value: true as const } : {}),
          ...(namespaceProperties === undefined
            ? {}
            : { namespaceObject: true as const, namespaceProperties }),
          ...((target.flags & ts.SymbolFlags.Value) !== 0 &&
          acceptsBehaviour(
            checker.getTypeOfSymbolAtLocation(target, declaration),
            (config.adapters ?? []).flatMap((adapter) =>
              adapter.kind === "external" && moduleFileOf(adapter.module, config.srcRoot, config.layerNames) === path
                ? (adapter.packages ?? [])
                : [],
            ),
          )
            ? { acceptsBehaviour: true as const }
            : {}),
        });
      }
    },
  };
}

function namespacePropertiesOf(
  declaration: ts.Declaration,
  checker: ts.TypeChecker,
  local: (file: string) => string,
  path: string,
): readonly { readonly property: string; readonly target: string; readonly own?: true }[] | undefined {
  if (!ts.isVariableDeclaration(declaration) || declaration.initializer === undefined) return undefined;
  let init: ts.Expression = declaration.initializer;
  while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init))
    init = init.expression;
  if (!ts.isObjectLiteralExpression(init) || init.properties.length === 0) return undefined;
  const entries: { readonly property: string; readonly target: string; readonly own?: true }[] = [];
  for (const prop of init.properties) {
    let property: string;
    let target: string;
    let sym: ts.Symbol | undefined;
    if (ts.isShorthandPropertyAssignment(prop)) {
      property = prop.name.text;
      target = prop.name.text;
      sym = checker.getShorthandAssignmentValueSymbol(prop);
    } else if (
      ts.isPropertyAssignment(prop) &&
      ts.isIdentifier(prop.initializer) &&
      (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) || ts.isNumericLiteral(prop.name))
    ) {
      property = prop.name.text;
      target = prop.initializer.text;
      sym = checker.getSymbolAtLocation(prop.initializer);
    } else {
      return undefined;
    }
    const resolved =
      sym !== undefined && (sym.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(sym) : sym;
    const decl = resolved?.valueDeclaration ?? resolved?.declarations?.[0];
    const isOwn = decl !== undefined && local(decl.getSourceFile().fileName) === path;
    entries.push({ property, target, ...(isOwn ? { own: true as const } : {}) });
  }
  return entries.sort((a, b) => (a.property < b.property ? -1 : a.property > b.property ? 1 : 0));
}
