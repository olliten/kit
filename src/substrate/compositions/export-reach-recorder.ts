import ts from "typescript";
import type { ExportReachFact } from "../../core/primitives/compiler-facts.js";
import type { ProgramScope } from "../primitives/program-scope.js";
import type { FileScope } from "./file-scope.js";

type ImportBinding =
  | { readonly kind: "namespace"; readonly targetFile: string }
  | { readonly kind: "named"; readonly targetFile: string; readonly targetExport: string };

function isLocalTarget(target: string | null): target is string {
  return (
    target !== null &&
    !target.startsWith("../") &&
    !target.includes("node_modules/") &&
    !/\.d\.[cm]?ts$/.test(target)
  );
}

function staticPropertyName(node: ts.PropertyName | undefined): string | undefined {
  return node !== undefined &&
    (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node))
    ? node.text
    : undefined;
}

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  )
    current = current.expression;
  return current;
}

function unwrapParent(node: ts.Node): ts.Node {
  let current = node;
  while (
    current.parent !== undefined &&
    (ts.isParenthesizedExpression(current.parent) ||
      ts.isAsExpression(current.parent) ||
      ts.isSatisfiesExpression(current.parent) ||
      ts.isNonNullExpression(current.parent) ||
      ts.isTypeAssertionExpression(current.parent))
  )
    current = current.parent;
  return current;
}

function isNamespaceObject(declaration: ts.Declaration): boolean {
  if (!ts.isVariableDeclaration(declaration) || declaration.initializer === undefined) return false;
  const init = unwrapExpression(declaration.initializer);
  return (
    ts.isObjectLiteralExpression(init) &&
    init.properties.length > 0 &&
    init.properties.every(
      (prop) =>
        ts.isShorthandPropertyAssignment(prop) ||
        (ts.isPropertyAssignment(prop) &&
          ts.isIdentifier(prop.initializer) &&
          staticPropertyName(prop.name) !== undefined),
    )
  );
}

function bindingIdentifiers(name: ts.BindingName): ts.Identifier[] {
  if (ts.isIdentifier(name)) return [name];
  const ids: ts.Identifier[] = [];
  for (const element of name.elements)
    if (ts.isBindingElement(element)) ids.push(...bindingIdentifiers(element.name));
  return ids;
}

function isDeclarationName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (parent === undefined) return false;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true;
  if (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) return true;
  if (
    (ts.isVariableDeclaration(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isClassExpression(parent) ||
      ts.isEnumDeclaration(parent) ||
      ts.isEnumMember(parent) ||
      ts.isParameter(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent)) &&
    parent.name === node
  )
    return true;
  return (
    (ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) &&
    parent.label === node
  );
}

export function exportReachRecorder(
  { checker, local }: ProgramScope,
  importTarget: (specifier: string, containingFile: string) => string | null,
) {
  const exportReach: ExportReachFact[] = [];
  return {
    exportReach,
    end({ sf, path }: FileScope): void {
      const seen = new Set<string>();
      const add = (
        holder: string,
        targetFile: string,
        targetExport: string,
        property?: string,
      ): void => {
        const key = `${holder}\u0000${targetFile}\u0000${targetExport}\u0000${property ?? ""}`;
        if (seen.has(key)) return;
        seen.add(key);
        exportReach.push({
          file: path,
          holder,
          targetFile,
          targetExport,
          ...(property === undefined ? {} : { property }),
        });
      };

      const isAliasedNamespaceObject = (symbol: ts.Symbol): boolean => {
        const target =
          (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
        if ((target.flags & ts.SymbolFlags.Value) === 0) return false;
        const decl = target.valueDeclaration ?? target.declarations?.[0];
        return decl !== undefined && isNamespaceObject(decl);
      };

      const namespaceObjectDecls = new Set<ts.Declaration>();
      const namespaceObjectNames = new Set<string>();
      const moduleSymbol = checker.getSymbolAtLocation(sf);
      if (moduleSymbol !== undefined) {
        for (const exported of checker.getExportsOfModule(moduleSymbol)) {
          const target =
            (exported.flags & ts.SymbolFlags.Alias) !== 0
              ? checker.getAliasedSymbol(exported)
              : exported;
          if ((target.flags & ts.SymbolFlags.Value) === 0) continue;
          const decl = target.valueDeclaration ?? target.declarations?.[0];
          if (decl === undefined || local(decl.getSourceFile().fileName) !== path) continue;
          if (isNamespaceObject(decl)) {
            namespaceObjectDecls.add(decl);
            if (ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name))
              namespaceObjectNames.add(decl.name.text);
          }
        }
      }

      const importedBindings = new Map<ts.Symbol, ImportBinding>();
      const topDeclSymbols = new Map<ts.Symbol, string>();
      for (const stmt of sf.statements) {
        if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
          if (stmt.importClause?.isTypeOnly === true) continue;
          const targetFile = importTarget(stmt.moduleSpecifier.text, sf.fileName);
          if (!isLocalTarget(targetFile)) continue;
          if (stmt.importClause === undefined) {
            add("<module>", targetFile, "*");
            continue;
          }
          if (stmt.importClause.name !== undefined) {
            const sym = checker.getSymbolAtLocation(stmt.importClause.name);
            if (sym !== undefined)
              importedBindings.set(sym, { kind: "named", targetFile, targetExport: "default" });
          }
          const bindings = stmt.importClause.namedBindings;
          if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
            const sym = checker.getSymbolAtLocation(bindings.name);
            if (sym !== undefined)
              importedBindings.set(sym, { kind: "namespace", targetFile });
          } else if (bindings !== undefined && ts.isNamedImports(bindings)) {
            for (const element of bindings.elements) {
              if (element.isTypeOnly) continue;
              const sym = checker.getSymbolAtLocation(element.name);
              if (sym !== undefined)
                importedBindings.set(sym, {
                  kind: "named",
                  targetFile,
                  targetExport: (element.propertyName ?? element.name).text,
                });
            }
          }
        } else if (
          (ts.isFunctionDeclaration(stmt) ||
            ts.isClassDeclaration(stmt) ||
            ts.isEnumDeclaration(stmt)) &&
          stmt.name !== undefined
        ) {
          const sym = checker.getSymbolAtLocation(stmt.name);
          if (sym !== undefined) topDeclSymbols.set(sym, stmt.name.text);
        } else if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations)
            for (const id of bindingIdentifiers(decl.name)) {
              const sym = checker.getSymbolAtLocation(id);
              if (sym !== undefined) topDeclSymbols.set(sym, id.text);
            }
        }
      }

      const recordPropertyUses = (
        expr: ts.Node,
        holder: string,
        targetFile: string,
        targetExport: string,
      ): void => {
        const wrapped = unwrapParent(expr);
        const parent = wrapped.parent;
        if (
          parent !== undefined &&
          ts.isPropertyAccessExpression(parent) &&
          parent.expression === wrapped
        ) {
          add(holder, targetFile, targetExport, parent.name.text);
          return;
        }
        if (
          parent !== undefined &&
          ts.isElementAccessExpression(parent) &&
          parent.expression === wrapped
        ) {
          add(
            holder,
            targetFile,
            targetExport,
            ts.isStringLiteralLike(parent.argumentExpression)
              ? parent.argumentExpression.text
              : "*",
          );
          return;
        }
        if (
          parent !== undefined &&
          ts.isVariableDeclaration(parent) &&
          parent.initializer === wrapped &&
          ts.isObjectBindingPattern(parent.name)
        ) {
          for (const element of parent.name.elements) {
            if (element.dotDotDotToken !== undefined) {
              add(holder, targetFile, targetExport, "*");
            } else {
              const prop =
                element.propertyName !== undefined
                  ? staticPropertyName(element.propertyName)
                  : ts.isIdentifier(element.name)
                    ? element.name.text
                    : undefined;
              add(holder, targetFile, targetExport, prop ?? "*");
            }
          }
          return;
        }
        add(holder, targetFile, targetExport, "*");
      };

      const recordNamespaceImportUses = (
        ident: ts.Identifier,
        holder: string,
        targetFile: string,
      ): void => {
        const wrapped = unwrapParent(ident);
        const parent = wrapped.parent;
        if (
          parent !== undefined &&
          ts.isPropertyAccessExpression(parent) &&
          parent.expression === wrapped
        ) {
          const prop = parent.name.text;
          const memberSym = checker.getSymbolAtLocation(parent.name);
          if (memberSym !== undefined && isAliasedNamespaceObject(memberSym))
            recordPropertyUses(parent, holder, targetFile, prop);
          else add(holder, targetFile, prop);
          return;
        }
        if (
          parent !== undefined &&
          ts.isElementAccessExpression(parent) &&
          parent.expression === wrapped
        ) {
          add(
            holder,
            targetFile,
            ts.isStringLiteralLike(parent.argumentExpression)
              ? parent.argumentExpression.text
              : "*",
          );
          return;
        }
        if (
          parent !== undefined &&
          ts.isVariableDeclaration(parent) &&
          parent.initializer === wrapped &&
          ts.isObjectBindingPattern(parent.name)
        ) {
          for (const element of parent.name.elements) {
            if (element.dotDotDotToken !== undefined) {
              add(holder, targetFile, "*");
            } else {
              const prop =
                element.propertyName !== undefined
                  ? staticPropertyName(element.propertyName)
                  : ts.isIdentifier(element.name)
                    ? element.name.text
                    : undefined;
              add(holder, targetFile, prop ?? "*");
            }
          }
          return;
        }
        add(holder, targetFile, "*");
      };

      const walkRuntime = (root: ts.Node, holder: string): void => {
        const visit = (node: ts.Node): void => {
          if (
            ts.isTypeNode(node) ||
            ts.isInterfaceDeclaration(node) ||
            ts.isTypeAliasDeclaration(node) ||
            ts.isImportDeclaration(node) ||
            ts.isExportDeclaration(node) ||
            ts.isTypeParameterDeclaration(node) ||
            ts.isJSDoc(node) ||
            (ts.isHeritageClause(node) && node.token === ts.SyntaxKind.ImplementsKeyword)
          )
            return;
          if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
            const first = node.arguments[0];
            if (first !== undefined && ts.isStringLiteralLike(first)) {
              const targetFile = importTarget(first.text, sf.fileName);
              if (isLocalTarget(targetFile)) add(holder, targetFile, "*");
            }
          }
          if (ts.isIdentifier(node) && !isDeclarationName(node)) {
            const sym =
              ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
                ? checker.getShorthandAssignmentValueSymbol(node.parent)
                : checker.getSymbolAtLocation(node);
            if (sym !== undefined) {
              const imported = importedBindings.get(sym);
              if (imported !== undefined) {
                if (imported.kind === "namespace")
                  recordNamespaceImportUses(node, holder, imported.targetFile);
                else if (isAliasedNamespaceObject(sym))
                  recordPropertyUses(node, holder, imported.targetFile, imported.targetExport);
                else add(holder, imported.targetFile, imported.targetExport);
              } else {
                const localName = topDeclSymbols.get(sym);
                if (localName !== undefined && localName !== holder) {
                  if (namespaceObjectNames.has(localName))
                    recordPropertyUses(node, holder, path, localName);
                  else add(holder, path, localName);
                }
              }
            }
          }
          ts.forEachChild(node, visit);
        };
        visit(root);
      };

      const recordTopDestructure = (
        pattern: ts.ObjectBindingPattern,
        initializer: ts.Expression,
      ): boolean => {
        const unwrapped = unwrapExpression(initializer);
        if (!ts.isIdentifier(unwrapped)) return false;
        const sym = checker.getSymbolAtLocation(unwrapped);
        if (sym === undefined) return false;
        const imported = importedBindings.get(sym);
        const localName = imported === undefined ? topDeclSymbols.get(sym) : undefined;
        const mode:
          | { readonly kind: "namespace"; readonly targetFile: string }
          | { readonly kind: "object"; readonly targetFile: string; readonly targetExport: string }
          | undefined =
          imported !== undefined
            ? imported.kind === "namespace"
              ? { kind: "namespace", targetFile: imported.targetFile }
              : isAliasedNamespaceObject(sym)
                ? {
                    kind: "object",
                    targetFile: imported.targetFile,
                    targetExport: imported.targetExport,
                  }
                : undefined
            : localName !== undefined && namespaceObjectNames.has(localName)
              ? { kind: "object", targetFile: path, targetExport: localName }
              : undefined;
        if (mode === undefined) return false;
        for (const element of pattern.elements) {
          const ids = bindingIdentifiers(element.name).map((id) => id.text);
          const holders = ids.length > 0 ? ids : ["<module>"];
          const prop =
            element.dotDotDotToken !== undefined
              ? "*"
              : element.propertyName !== undefined
                ? (staticPropertyName(element.propertyName) ?? "*")
                : ts.isIdentifier(element.name)
                  ? element.name.text
                  : "*";
          for (const holder of holders) {
            if (mode.kind === "namespace") add(holder, mode.targetFile, prop);
            else add(holder, mode.targetFile, mode.targetExport, prop);
            if (element.initializer !== undefined) walkRuntime(element.initializer, holder);
          }
        }
        return true;
      };

      for (const stmt of sf.statements) {
        if (
          ts.isImportDeclaration(stmt) ||
          ts.isInterfaceDeclaration(stmt) ||
          ts.isTypeAliasDeclaration(stmt)
        )
          continue;
        if (ts.isExportDeclaration(stmt)) {
          if (stmt.isTypeOnly) continue;
          if (stmt.moduleSpecifier !== undefined && ts.isStringLiteral(stmt.moduleSpecifier)) {
            const targetFile = importTarget(stmt.moduleSpecifier.text, sf.fileName);
            if (!isLocalTarget(targetFile)) continue;
            if (stmt.exportClause === undefined) {
              add("<module>", targetFile, "*");
            } else if (ts.isNamespaceExport(stmt.exportClause)) {
              add(stmt.exportClause.name.text, targetFile, "*");
            } else {
              for (const element of stmt.exportClause.elements) {
                if (element.isTypeOnly) continue;
                const sym = checker.getSymbolAtLocation(element.name);
                const resolved =
                  sym !== undefined && (sym.flags & ts.SymbolFlags.Alias) !== 0
                    ? checker.getAliasedSymbol(sym)
                    : sym;
                if (resolved === undefined || (resolved.flags & ts.SymbolFlags.Value) === 0)
                  continue;
                add(element.name.text, targetFile, (element.propertyName ?? element.name).text);
              }
            }
          } else if (stmt.exportClause !== undefined && ts.isNamedExports(stmt.exportClause)) {
            for (const element of stmt.exportClause.elements) {
              if (element.isTypeOnly) continue;
              const localIdent = element.propertyName ?? element.name;
              const sym = checker.getSymbolAtLocation(localIdent);
              if (sym === undefined) continue;
              const resolved =
                (sym.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(sym) : sym;
              if ((resolved.flags & ts.SymbolFlags.Value) === 0) continue;
              const exportedName = element.name.text;
              const imported = importedBindings.get(sym);
              if (imported !== undefined) {
                add(
                  exportedName,
                  imported.targetFile,
                  imported.kind === "namespace" ? "*" : imported.targetExport,
                );
              } else {
                const localName = topDeclSymbols.get(sym);
                if (localName !== undefined && localName !== exportedName)
                  add(exportedName, path, localName);
              }
            }
          }
          continue;
        }
        if (ts.isExportAssignment(stmt)) {
          if (!stmt.isExportEquals) walkRuntime(stmt.expression, "default");
          continue;
        }
        if (ts.isFunctionDeclaration(stmt)) {
          if (stmt.body === undefined) continue;
          const isDefault = (ts.getCombinedModifierFlags(stmt) & ts.ModifierFlags.Default) !== 0;
          if (stmt.name !== undefined) {
            walkRuntime(stmt, stmt.name.text);
            if (isDefault) add("default", path, stmt.name.text);
          } else if (isDefault) {
            walkRuntime(stmt, "default");
          }
          continue;
        }
        if (ts.isClassDeclaration(stmt)) {
          if ((ts.getCombinedModifierFlags(stmt) & ts.ModifierFlags.Ambient) !== 0) continue;
          const isDefault = (ts.getCombinedModifierFlags(stmt) & ts.ModifierFlags.Default) !== 0;
          if (stmt.name !== undefined) {
            walkRuntime(stmt, stmt.name.text);
            if (isDefault) add("default", path, stmt.name.text);
          } else if (isDefault) {
            walkRuntime(stmt, "default");
          }
          continue;
        }
        if (ts.isEnumDeclaration(stmt)) {
          if ((ts.getCombinedModifierFlags(stmt) & ts.ModifierFlags.Ambient) !== 0) continue;
          walkRuntime(stmt, stmt.name.text);
          continue;
        }
        if (ts.isVariableStatement(stmt)) {
          if (stmt.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.DeclareKeyword) === true)
            continue;
          for (const decl of stmt.declarationList.declarations) {
            if (decl.initializer === undefined) continue;
            if (ts.isIdentifier(decl.name)) {
              if (namespaceObjectDecls.has(decl)) {
                const init = unwrapExpression(decl.initializer);
                if (ts.isObjectLiteralExpression(init)) {
                  for (const prop of init.properties) {
                    const valueIdent = ts.isShorthandPropertyAssignment(prop)
                      ? prop.name
                      : ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.initializer)
                        ? prop.initializer
                        : undefined;
                    if (valueIdent === undefined) continue;
                    const sym = ts.isShorthandPropertyAssignment(prop)
                      ? checker.getShorthandAssignmentValueSymbol(prop)
                      : checker.getSymbolAtLocation(valueIdent);
                    const imported = sym === undefined ? undefined : importedBindings.get(sym);
                    if (imported !== undefined)
                      add(
                        valueIdent.text,
                        imported.targetFile,
                        imported.kind === "namespace" ? "*" : imported.targetExport,
                        imported.kind === "named" &&
                          sym !== undefined &&
                          isAliasedNamespaceObject(sym)
                          ? "*"
                          : undefined,
                      );
                  }
                }
              } else {
                walkRuntime(decl.initializer, decl.name.text);
              }
            } else if (
              ts.isObjectBindingPattern(decl.name) &&
              recordTopDestructure(decl.name, decl.initializer)
            ) {
              continue;
            } else {
              const ids = bindingIdentifiers(decl.name).map((id) => id.text);
              for (const holder of ids.length > 0 ? ids : ["<module>"])
                walkRuntime(decl.initializer, holder);
            }
          }
          continue;
        }
        walkRuntime(stmt, "<module>");
      }
    },
  };
}
