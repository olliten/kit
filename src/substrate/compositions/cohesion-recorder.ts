import ts from "typescript";
import type {
  CompilerFacts,
  ExportTypeFieldFact,
  InternalNodeFact,
} from "../../core/primitives/compiler-facts.js";
import type { ProgramScope } from "../primitives/program-scope.js";
import type { FileScope } from "./file-scope.js";

type Project = CompilerFacts["projects"][number];

const MUTATING_METHODS = new Set([
  "set",
  "delete",
  "clear",
  "add",
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
]);

function unwrapExpr(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current)
  )
    current = current.expression;
  return current;
}

function isNamespaceObject(declaration: ts.Declaration): boolean {
  if (!ts.isVariableDeclaration(declaration) || declaration.initializer === undefined) return false;
  const init = unwrapExpr(declaration.initializer);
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

function isLocalTarget(target: string | null): target is string {
  return (
    target !== null &&
    !target.startsWith("../") &&
    !target.includes("node_modules/") &&
    !/\.d\.[cm]?ts$/.test(target)
  );
}

function isInTypePosition(node: ts.Node): boolean {
  let cur: ts.Node | undefined = node;
  while (cur !== undefined) {
    if (
      ts.isTypeNode(cur) ||
      ts.isInterfaceDeclaration(cur) ||
      ts.isTypeAliasDeclaration(cur) ||
      ts.isImportTypeNode(cur)
    )
      return true;
    cur = cur.parent;
  }
  return false;
}

function isMutatedTarget(id: ts.Identifier): boolean {
  const parent = id.parent;
  if (parent === undefined) return false;
  if (ts.isBinaryExpression(parent) && parent.left === id) {
    const op = parent.operatorToken.kind;
    return op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment;
  }
  if (
    (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) &&
    (parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken)
  )
    return true;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === id) {
    const gp = parent.parent;
    if (gp !== undefined && ts.isCallExpression(gp) && gp.expression === parent && MUTATING_METHODS.has(parent.name.text))
      return true;
    if (gp !== undefined && ts.isBinaryExpression(gp) && gp.left === parent) {
      const op = gp.operatorToken.kind;
      return op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment;
    }
  }
  if (ts.isElementAccessExpression(parent) && parent.expression === id) {
    const gp = parent.parent;
    if (gp !== undefined && ts.isBinaryExpression(gp) && gp.left === parent) {
      const op = gp.operatorToken.kind;
      return op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment;
    }
  }
  return false;
}

function projectTypeKeys(
  checker: ts.TypeChecker,
  local: (file: string) => string,
  type: ts.Type,
): string[] {
  const keys = new Set<string>();
  const addType = (t: ts.Type): void => {
    const nonNull = checker.getNonNullableType(t);
    if (nonNull.isUnion()) {
      for (const part of nonNull.types) addType(part);
      return;
    }
    const sym = nonNull.aliasSymbol ?? nonNull.symbol;
    const decl = sym?.declarations?.[0];
    if (decl !== undefined && !decl.getSourceFile().isDeclarationFile && sym?.name !== undefined) {
      keys.add(`${local(decl.getSourceFile().fileName)}:${sym.name}`);
    }
  };
  addType(type);
  return [...keys];
}

function collectImportBindings(
  sf: ts.SourceFile,
  checker: ts.TypeChecker,
  importTarget: (specifier: string, containingFile: string) => string | null,
): Map<ts.Symbol, string | null> {
  const bindings = new Map<ts.Symbol, string | null>();
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const clause = stmt.importClause;
    if (clause === undefined || clause.isTypeOnly) continue;
    const rawTarget = importTarget(stmt.moduleSpecifier.text, sf.fileName);
    const localTarget = isLocalTarget(rawTarget) ? rawTarget : null;
    if (clause.name !== undefined) {
      const sym = checker.getSymbolAtLocation(clause.name);
      if (sym !== undefined) bindings.set(sym, localTarget);
    }
    const named = clause.namedBindings;
    if (named === undefined) continue;
    if (ts.isNamespaceImport(named)) {
      const sym = checker.getSymbolAtLocation(named.name);
      if (sym !== undefined) bindings.set(sym, localTarget);
    } else if (ts.isNamedImports(named)) {
      for (const el of named.elements) {
        if (el.isTypeOnly) continue;
        const sym = checker.getSymbolAtLocation(el.name);
        if (sym !== undefined) bindings.set(sym, localTarget);
      }
    }
  }
  return bindings;
}

interface TopDeclEntry {
  readonly name: string;
  readonly node: ts.Node;
  readonly kind: "function" | "value" | "type";
  readonly mutable: boolean;
  readonly start: number;
  readonly end: number;
}

function collectTopDecls(sf: ts.SourceFile, checker: ts.TypeChecker): {
  readonly declMap: Map<ts.Symbol, string>;
  readonly entries: Map<string, TopDeclEntry>;
} {
  const declMap = new Map<ts.Symbol, string>();
  const entries = new Map<string, TopDeclEntry>();
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      const sym = checker.getSymbolAtLocation(statement.name);
      if (sym !== undefined) {
        declMap.set(sym, statement.name.text);
        entries.set(statement.name.text, {
          name: statement.name.text,
          node: statement,
          kind: "function",
          mutable: false,
          start: statement.getStart(sf),
          end: statement.getEnd(),
        });
      }
    } else if (
      (ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      const sym = checker.getSymbolAtLocation(statement.name);
      if (sym !== undefined) {
        declMap.set(sym, statement.name.text);
        entries.set(statement.name.text, {
          name: statement.name.text,
          node: statement,
          kind: "value",
          mutable: false,
          start: statement.getStart(sf),
          end: statement.getEnd(),
        });
      }
    } else if (
      (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      const sym = checker.getSymbolAtLocation(statement.name);
      if (sym !== undefined) {
        declMap.set(sym, statement.name.text);
        entries.set(statement.name.text, {
          name: statement.name.text,
          node: statement,
          kind: "type",
          mutable: false,
          start: statement.getStart(sf),
          end: statement.getEnd(),
        });
      }
    } else if (ts.isVariableStatement(statement)) {
      const isMutable = (statement.declarationList.flags & ts.NodeFlags.Const) === 0;
      for (const decl of statement.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue;
        const sym = checker.getSymbolAtLocation(decl.name);
        if (sym === undefined) continue;
        const init = decl.initializer === undefined ? undefined : unwrapExpr(decl.initializer);
        const isFn = init !== undefined && (ts.isArrowFunction(init) || ts.isFunctionExpression(init));
        declMap.set(sym, decl.name.text);
        entries.set(decl.name.text, {
          name: decl.name.text,
          node: decl,
          kind: isFn ? "function" : "value",
          mutable: isMutable,
          start: decl.getStart(sf),
          end: decl.getEnd(),
        });
      }
    }
  }
  return { declMap, entries };
}

export function cohesionRecorder(
  { checker, local }: ProgramScope,
  importTarget: (specifier: string, containingFile: string) => string | null,
  authorityPositions: (path: string) => readonly number[],
) {
  const moduleLinks: NonNullable<Project["moduleLinks"]>[number][] = [];
  const exportTypes: NonNullable<Project["exportTypes"]>[number][] = [];
  const exportTypeFields: ExportTypeFieldFact[] = [];
  const internalNodes: InternalNodeFact[] = [];
  return {
    moduleLinks,
    exportTypes,
    exportTypeFields,
    internalNodes,
    end({ sf, path }: FileScope): void {
      const module = checker.getSymbolAtLocation(sf);
      if (module === undefined) return;
      const { declMap, entries } = collectTopDecls(sf, checker);
      const importBindings = collectImportBindings(sf, checker, importTarget);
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
      const mutatedDecls = new Set<string>();
      const seenLinks = new Set<string>();
      const seenTypes = new Set<string>();
      const seenFields = new Set<string>();
      const authPos = authorityPositions(path);
      const pendingInternals: {
        readonly entry: TopDeclEntry;
        readonly calls: Set<string>;
        readonly imports: Set<string>;
        externalEffect: boolean;
      }[] = [];

      for (const entry of entries.values()) {
        if (namespaceObjects.has(entry.name)) continue;
        const isPrivateRuntime = !exportedValues.has(entry.name) && entry.kind !== "type";
        const calls = new Set<string>();
        const imports = new Set<string>();
        let externalEffect = authPos.some((pos) => pos >= entry.start && pos < entry.end);
        const recordField = (objType: ts.Type, field: string): void => {
          if (exportedValues.size < 2) return;
          for (const typeKey of projectTypeKeys(checker, local, objType)) {
            const key = `${entry.name}\u0000${typeKey}\u0000${field}`;
            if (!seenFields.has(key)) {
              seenFields.add(key);
              exportTypeFields.push({ file: path, export: entry.name, type: typeKey, field });
            }
          }
        };
        const walk = (current: ts.Node): void => {
          if (ts.isIdentifier(current)) {
            const symbol = checker.getSymbolAtLocation(current);
            const ref = symbol === undefined ? undefined : declMap.get(symbol);
            if (ref !== undefined && ref !== entry.name && !namespaceObjects.has(ref)) {
              if (isMutatedTarget(current)) mutatedDecls.add(ref);
              if (exportedValues.size >= 2) {
                const key = `${entry.name}\u0000${ref}`;
                if (!seenLinks.has(key)) {
                  seenLinks.add(key);
                  moduleLinks.push({ file: path, from: entry.name, to: ref });
                }
              }
              if (isPrivateRuntime && !exportedValues.has(ref) && entries.get(ref)?.kind !== "type") {
                calls.add(ref);
              }
            } else if (isPrivateRuntime && symbol !== undefined && !isInTypePosition(current)) {
              const imp = importBindings.get(symbol);
              if (imp !== undefined) {
                if (imp !== null) imports.add(imp);
                else externalEffect = true;
              }
            }
          }
          if (exportedValues.size >= 2 && ts.isPropertyAccessExpression(current) && !isInTypePosition(current)) {
            recordField(checker.getTypeAtLocation(current.expression), current.name.text);
          }
          if (exportedValues.size >= 2 && ts.isObjectBindingPattern(current) && !isInTypePosition(current)) {
            const objType = checker.getTypeAtLocation(current);
            for (const el of current.elements) {
              const fieldNode = el.propertyName ?? el.name;
              if (ts.isIdentifier(fieldNode) || ts.isStringLiteral(fieldNode))
                recordField(objType, fieldNode.text);
            }
          }
          if (exportedValues.size >= 2 && ts.isTypeReferenceNode(current)) {
            const raw = checker.getSymbolAtLocation(current.typeName);
            const target =
              raw !== undefined && (raw.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(raw) : raw;
            const decl = target?.declarations?.[0];
            if (decl !== undefined && !decl.getSourceFile().isDeclarationFile) {
              const typeKey = `${local(decl.getSourceFile().fileName)}:${target?.name ?? ""}`;
              const key = `${entry.name}\u0000${typeKey}`;
              if (!seenTypes.has(key)) {
                seenTypes.add(key);
                exportTypes.push({ file: path, export: entry.name, type: typeKey });
              }
            }
          }
          ts.forEachChild(current, walk);
        };
        walk(entry.node);
        if (isPrivateRuntime) pendingInternals.push({ entry, calls, imports, externalEffect });
        if (exportedValues.has(entry.name) && entry.kind === "function") {
          const fnNode = ts.isFunctionDeclaration(entry.node)
            ? entry.node
            : ts.isVariableDeclaration(entry.node) && entry.node.initializer !== undefined
              ? unwrapExpr(entry.node.initializer)
              : undefined;
          const body =
            fnNode !== undefined &&
            (ts.isFunctionDeclaration(fnNode) ||
              ts.isArrowFunction(fnNode) ||
              ts.isFunctionExpression(fnNode)) &&
            fnNode.body !== undefined &&
            ts.isBlock(fnNode.body)
              ? fnNode.body
              : undefined;
          if (body !== undefined) {
            const nestedMap = new Map<ts.Symbol, string>();
            const nestedDecls: { readonly name: string; readonly node: ts.Node; readonly start: number; readonly end: number }[] = [];
            for (const stmt of body.statements) {
              if (ts.isFunctionDeclaration(stmt) && stmt.name !== undefined) {
                const sym = checker.getSymbolAtLocation(stmt.name);
                if (sym !== undefined) {
                  const full = `${entry.name}.${stmt.name.text}`;
                  nestedMap.set(sym, full);
                  nestedDecls.push({ name: full, node: stmt, start: stmt.getStart(sf), end: stmt.getEnd() });
                }
              } else if (ts.isVariableStatement(stmt)) {
                for (const decl of stmt.declarationList.declarations) {
                  if (!ts.isIdentifier(decl.name) || decl.initializer === undefined) continue;
                  const init = unwrapExpr(decl.initializer);
                  if (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) continue;
                  const sym = checker.getSymbolAtLocation(decl.name);
                  if (sym === undefined) continue;
                  const full = `${entry.name}.${decl.name.text}`;
                  nestedMap.set(sym, full);
                  nestedDecls.push({ name: full, node: decl, start: decl.getStart(sf), end: decl.getEnd() });
                }
              }
            }
            for (const nested of nestedDecls) {
              const nCalls = new Set<string>();
              const nImports = new Set<string>();
              let nExternal = authPos.some((pos) => pos >= nested.start && pos < nested.end);
              const walkNested = (node: ts.Node): void => {
                if (ts.isIdentifier(node)) {
                  const symbol = checker.getSymbolAtLocation(node);
                  if (symbol !== undefined) {
                    const nestedRef = nestedMap.get(symbol);
                    const topRef = declMap.get(symbol);
                    if (nestedRef !== undefined && nestedRef !== nested.name) {
                      nCalls.add(nestedRef);
                    } else if (
                      topRef !== undefined &&
                      !exportedValues.has(topRef) &&
                      !namespaceObjects.has(topRef) &&
                      entries.get(topRef)?.kind !== "type"
                    ) {
                      nCalls.add(topRef);
                    } else if (!isInTypePosition(node)) {
                      const imp = importBindings.get(symbol);
                      if (imp !== undefined) {
                        if (imp !== null) nImports.add(imp);
                        else nExternal = true;
                      }
                    }
                  }
                }
                ts.forEachChild(node, walkNested);
              };
              walkNested(nested.node);
              internalNodes.push({
                file: path,
                name: nested.name,
                kind: "function",
                nested: true,
                calls: [...nCalls].sort(),
                imports: [...nImports].sort(),
                ...(nExternal ? { externalEffect: true as const } : {}),
              });
            }
          }
        }
      }
      for (const item of pendingInternals) {
        const isMutable = item.entry.mutable || mutatedDecls.has(item.entry.name);
        internalNodes.push({
          file: path,
          name: item.entry.name,
          kind: item.entry.kind === "function" ? "function" : "value",
          ...(isMutable ? { mutable: true as const } : {}),
          calls: [...item.calls].sort(),
          imports: [...item.imports].sort(),
          ...(item.externalEffect ? { externalEffect: true as const } : {}),
        });
      }
    },
  };
}
