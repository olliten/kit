import ts from "typescript";
import type { CompilerFacts } from "../../core/primitives/compiler-facts.js";
import type { ProgramScope } from "../primitives/program-scope.js";
import type { FileScope } from "./file-scope.js";

type Project = CompilerFacts["projects"][number];

function isNamespaceObject(declaration: ts.Declaration): boolean {
  if (!ts.isVariableDeclaration(declaration) || declaration.initializer === undefined) return false;
  let init: ts.Expression = declaration.initializer;
  while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init))
    init = init.expression;
  return (
    ts.isObjectLiteralExpression(init) &&
    init.properties.length > 0 &&
    init.properties.every(
      (prop) =>
        ts.isShorthandPropertyAssignment(prop) ||
        (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.initializer)),
    )
  );
}

export function cohesionRecorder({ checker, local }: ProgramScope) {
  const moduleLinks: NonNullable<Project["moduleLinks"]>[number][] = [];
  const exportTypes: NonNullable<Project["exportTypes"]>[number][] = [];
  return {
    moduleLinks,
    exportTypes,
    end({ sf, path }: FileScope): void {
      const module = checker.getSymbolAtLocation(sf);
      if (module === undefined) return;
      const declMap = new Map<ts.Symbol, string>();
      const topDecls = new Map<string, ts.Node>();
      for (const statement of sf.statements) {
        if (
          (ts.isFunctionDeclaration(statement) ||
            ts.isClassDeclaration(statement) ||
            ts.isEnumDeclaration(statement) ||
            ts.isInterfaceDeclaration(statement) ||
            ts.isTypeAliasDeclaration(statement)) &&
          statement.name !== undefined
        ) {
          const symbol = checker.getSymbolAtLocation(statement.name);
          if (symbol !== undefined) {
            declMap.set(symbol, statement.name.text);
            topDecls.set(statement.name.text, statement);
          }
        } else if (ts.isVariableStatement(statement)) {
          for (const decl of statement.declarationList.declarations) {
            if (!ts.isIdentifier(decl.name)) continue;
            const symbol = checker.getSymbolAtLocation(decl.name);
            if (symbol !== undefined) {
              declMap.set(symbol, decl.name.text);
              topDecls.set(decl.name.text, decl);
            }
          }
        }
      }
      const exportedValues = new Set<string>();
      const namespaceObjects = new Set<string>();
      for (const exported of checker.getExportsOfModule(module)) {
        const target =
          (exported.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(exported) : exported;
        if ((target.flags & ts.SymbolFlags.Value) === 0) continue;
        const decl = target.valueDeclaration ?? target.declarations?.[0];
        if (decl === undefined || local(decl.getSourceFile().fileName) !== path) continue;
        if (isNamespaceObject(decl)) {
          namespaceObjects.add(exported.name);
          continue;
        }
        exportedValues.add(exported.name);
      }
      if (exportedValues.size < 2) return;
      const seenLinks = new Set<string>();
      const seenTypes = new Set<string>();
      for (const [name, node] of topDecls) {
        if (namespaceObjects.has(name)) continue;
        const walk = (current: ts.Node): void => {
          if (ts.isIdentifier(current)) {
            const symbol = checker.getSymbolAtLocation(current);
            const ref = symbol === undefined ? undefined : declMap.get(symbol);
            if (ref !== undefined && ref !== name && !namespaceObjects.has(ref)) {
              const key = `${name}\u0000${ref}`;
              if (!seenLinks.has(key)) {
                seenLinks.add(key);
                moduleLinks.push({ file: path, from: name, to: ref });
              }
            }
          }
          if (ts.isTypeReferenceNode(current)) {
            const raw = checker.getSymbolAtLocation(current.typeName);
            const target =
              raw !== undefined && (raw.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(raw) : raw;
            const decl = target?.declarations?.[0];
            if (decl !== undefined && !decl.getSourceFile().isDeclarationFile) {
              const typeKey = `${local(decl.getSourceFile().fileName)}:${target?.name ?? ""}`;
              const key = `${name}\u0000${typeKey}`;
              if (!seenTypes.has(key)) {
                seenTypes.add(key);
                exportTypes.push({ file: path, export: name, type: typeKey });
              }
            }
          }
          ts.forEachChild(current, walk);
        };
        walk(node);
      }
    },
  };
}
