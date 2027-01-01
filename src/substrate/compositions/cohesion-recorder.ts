import ts from "typescript";
import type {
  CompilerFacts,
  ExportTypeFieldFact,
  ForwardingExportFact,
  HelperFingerprintFact,
  InternalNodeFact,
  ProtocolTagFact,
  TaggedBagTypeFact,
  TaggedFieldAccessFact,
  UnparsedEdgeFact,
} from "../../core/primitives/compiler-facts.js";
import { digest } from "../../core/readings/fact-keys.js";
import { isProtocolPrefix } from "../../core/readings/string-protocols.js";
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

function typeRefRole(node: ts.TypeReferenceNode, entryNode: ts.Node): "param" | "return" | "body" {
  const fnNode = ts.isFunctionDeclaration(entryNode)
    ? entryNode
    : ts.isVariableDeclaration(entryNode) && entryNode.initializer !== undefined
      ? (() => {
          const init = unwrapExpr(entryNode.initializer);
          return ts.isArrowFunction(init) || ts.isFunctionExpression(init) ? init : undefined;
        })()
      : undefined;
  let cur: ts.Node | undefined = node;
  while (cur !== undefined && cur !== entryNode) {
    if (fnNode !== undefined) {
      if (fnNode.parameters.some((p) => p === cur)) return "param";
      if (fnNode.type !== undefined && cur === fnNode.type) return "return";
    } else if (ts.isVariableDeclaration(entryNode) && entryNode.type !== undefined && cur === entryNode.type) {
      return "return";
    }
    cur = cur.parent;
  }
  return "body";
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
    if (
      decl !== undefined &&
      !decl.getSourceFile().isDeclarationFile &&
      sym?.name !== undefined &&
      sym.name !== "__type" &&
      sym.name !== "__object" &&
      (sym.flags & ts.SymbolFlags.TypeParameter) === 0
    ) {
      keys.add(`${local(decl.getSourceFile().fileName)}:${sym.name}`);
    }
  };
  addType(type);
  return [...keys];
}

interface ImportBindingInfo {
  readonly targetFile: string | null;
  readonly targetExport: string;
}

function collectImportBindings(
  sf: ts.SourceFile,
  checker: ts.TypeChecker,
  importTarget: (specifier: string, containingFile: string) => string | null,
): Map<ts.Symbol, ImportBindingInfo> {
  const bindings = new Map<ts.Symbol, ImportBindingInfo>();
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const clause = stmt.importClause;
    if (clause === undefined || clause.isTypeOnly) continue;
    const rawTarget = importTarget(stmt.moduleSpecifier.text, sf.fileName);
    const localTarget = isLocalTarget(rawTarget) ? rawTarget : null;
    if (clause.name !== undefined) {
      const sym = checker.getSymbolAtLocation(clause.name);
      if (sym !== undefined) bindings.set(sym, { targetFile: localTarget, targetExport: "default" });
    }
    const named = clause.namedBindings;
    if (named === undefined) continue;
    if (ts.isNamespaceImport(named)) {
      const sym = checker.getSymbolAtLocation(named.name);
      if (sym !== undefined) bindings.set(sym, { targetFile: localTarget, targetExport: "*" });
    } else if (ts.isNamedImports(named)) {
      for (const el of named.elements) {
        if (el.isTypeOnly) continue;
        const sym = checker.getSymbolAtLocation(el.name);
        if (sym !== undefined)
          bindings.set(sym, { targetFile: localTarget, targetExport: (el.propertyName ?? el.name).text });
      }
    }
  }
  return bindings;
}

function forwardingExportOf(
  decl: ts.Declaration,
  exportedName: string,
  path: string,
  checker: ts.TypeChecker,
  importBindings: ReadonlyMap<ts.Symbol, ImportBindingInfo>,
): ForwardingExportFact | undefined {
  const resolveCallee = (
    expr: ts.Expression,
  ): { readonly targetFile: string; readonly targetExport: string } | undefined => {
    const target = unwrapExpr(expr);
    if (ts.isIdentifier(target)) {
      const sym = checker.getSymbolAtLocation(target);
      const imp = sym === undefined ? undefined : importBindings.get(sym);
      return imp !== undefined && imp.targetFile !== null && imp.targetExport !== "*"
        ? { targetFile: imp.targetFile, targetExport: imp.targetExport }
        : undefined;
    }
    if (ts.isPropertyAccessExpression(target)) {
      const base = unwrapExpr(target.expression);
      if (!ts.isIdentifier(base)) return undefined;
      const sym = checker.getSymbolAtLocation(base);
      const imp = sym === undefined ? undefined : importBindings.get(sym);
      return imp !== undefined && imp.targetFile !== null
        ? {
            targetFile: imp.targetFile,
            targetExport: imp.targetExport === "*" ? target.name.text : `${imp.targetExport}.${target.name.text}`,
          }
        : undefined;
    }
    return undefined;
  };

  if (ts.isVariableDeclaration(decl) && decl.initializer !== undefined) {
    const aliased = resolveCallee(decl.initializer);
    if (aliased !== undefined) {
      return { file: path, name: exportedName, ...aliased, kind: "alias" };
    }
  }

  const fnNode = ts.isFunctionDeclaration(decl)
    ? decl
    : ts.isVariableDeclaration(decl) && decl.initializer !== undefined
      ? unwrapExpr(decl.initializer)
      : undefined;
  if (
    fnNode === undefined ||
    (!ts.isFunctionDeclaration(fnNode) && !ts.isArrowFunction(fnNode) && !ts.isFunctionExpression(fnNode)) ||
    fnNode.body === undefined
  )
    return undefined;

  const paramSymbols = new Map<ts.Symbol, boolean>();
  for (const param of fnNode.parameters) {
    if (!ts.isIdentifier(param.name) || param.initializer !== undefined) return undefined;
    const sym = checker.getSymbolAtLocation(param.name);
    if (sym === undefined) return undefined;
    paramSymbols.set(sym, param.dotDotDotToken !== undefined);
  }

  let bodyExpr: ts.Expression | undefined;
  if (ts.isBlock(fnNode.body)) {
    if (fnNode.body.statements.length !== 1) return undefined;
    const [stmt] = fnNode.body.statements;
    if (stmt === undefined) return undefined;
    if (ts.isReturnStatement(stmt)) bodyExpr = stmt.expression;
    else if (ts.isExpressionStatement(stmt)) bodyExpr = stmt.expression;
  } else {
    bodyExpr = fnNode.body;
  }
  if (bodyExpr === undefined) return undefined;
  const call = unwrapExpr(bodyExpr);
  if (!ts.isCallExpression(call) || call.questionDotToken !== undefined) return undefined;
  const callee = resolveCallee(call.expression);
  if (callee === undefined || call.arguments.length !== paramSymbols.size) return undefined;

  const usedParams = new Set<ts.Symbol>();
  for (const arg of call.arguments) {
    const isSpread = ts.isSpreadElement(arg);
    const expr = unwrapExpr(isSpread ? arg.expression : arg);
    if (!ts.isIdentifier(expr)) return undefined;
    const sym = checker.getSymbolAtLocation(expr);
    if (sym === undefined) return undefined;
    const expectedSpread = paramSymbols.get(sym);
    if (expectedSpread === undefined || expectedSpread !== isSpread || usedParams.has(sym)) return undefined;
    usedParams.add(sym);
  }
  if (usedParams.size !== paramSymbols.size) return undefined;
  return { file: path, name: exportedName, ...callee, kind: "wrapper" };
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

function collectBoundSymbols(
  name: ts.BindingName,
  checker: ts.TypeChecker,
  out: ts.Symbol[],
): void {
  if (ts.isIdentifier(name)) {
    const sym = checker.getSymbolAtLocation(name);
    if (sym !== undefined) out.push(sym);
  } else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    for (const el of name.elements) {
      if (ts.isBindingElement(el)) collectBoundSymbols(el.name, checker, out);
    }
  }
}

function collectExportBodyDataflow(
  body: ts.Block,
  checker: ts.TypeChecker,
  nestedDecls: readonly { readonly name: string; readonly node: ts.Node }[],
  nestedMap: ReadonlyMap<ts.Symbol, string>,
  declMap: ReadonlyMap<ts.Symbol, string>,
  exportedValues: ReadonlySet<string>,
  namespaceObjects: ReadonlySet<string>,
  entries: ReadonlyMap<string, TopDeclEntry>,
  localVars: ReadonlySet<ts.Symbol>,
): Map<string, Set<string>> {
  const links = new Map<string, Set<string>>();
  const nestedNodes = new Set<ts.Node>(nestedDecls.map((item) => item.node));
  const addLink = (from: string, to: string): void => {
    if (from === to) return;
    const set = links.get(from) ?? new Set<string>();
    set.add(to);
    links.set(from, set);
  };
  const resolvePrivate = (sym: ts.Symbol | undefined): string | undefined => {
    if (sym === undefined) return undefined;
    const nested = nestedMap.get(sym);
    if (nested !== undefined) return nested;
    const topRef = declMap.get(sym);
    return topRef !== undefined &&
      !exportedValues.has(topRef) &&
      !namespaceObjects.has(topRef) &&
      entries.get(topRef)?.kind !== "type"
      ? topRef
      : undefined;
  };
  const collectCallsInExpr = (expr: ts.Node, out: Set<string>): void => {
    if (nestedNodes.has(expr)) return;
    if (ts.isCallExpression(expr)) {
      const callee = unwrapExpr(expr.expression);
      if (ts.isIdentifier(callee)) {
        const target = resolvePrivate(checker.getSymbolAtLocation(callee));
        if (target !== undefined) out.add(target);
      }
    }
    ts.forEachChild(expr, (child) => collectCallsInExpr(child, out));
  };
  const varProducers = new Map<ts.Symbol, Set<string>>();
  const recordProducer = (sym: ts.Symbol, expr: ts.Expression): void => {
    const produced = new Set<string>();
    collectCallsInExpr(expr, produced);
    if (produced.size === 0) return;
    const existing = varProducers.get(sym) ?? new Set<string>();
    for (const p of produced) existing.add(p);
    varProducers.set(sym, existing);
  };
  const walkProducers = (node: ts.Node): void => {
    if (nestedNodes.has(node)) return;
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const syms: ts.Symbol[] = [];
      collectBoundSymbols(node.name, checker, syms);
      for (const sym of syms) {
        if (localVars.has(sym)) recordProducer(sym, node.initializer);
      }
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left)
    ) {
      const sym = checker.getSymbolAtLocation(node.left);
      if (sym !== undefined && localVars.has(sym)) recordProducer(sym, node.right);
    }
    ts.forEachChild(node, walkProducers);
  };
  walkProducers(body);

  const walkConsumers = (node: ts.Node): void => {
    if (nestedNodes.has(node)) return;
    if (ts.isCallExpression(node)) {
      const calleeExpr = unwrapExpr(node.expression);
      if (ts.isIdentifier(calleeExpr)) {
        const target = resolvePrivate(checker.getSymbolAtLocation(calleeExpr));
        if (target !== undefined) {
          const walkArg = (argNode: ts.Node): void => {
            if (nestedNodes.has(argNode)) return;
            if (ts.isCallExpression(argNode)) {
              const innerCallee = unwrapExpr(argNode.expression);
              if (ts.isIdentifier(innerCallee)) {
                const innerTarget = resolvePrivate(checker.getSymbolAtLocation(innerCallee));
                if (innerTarget !== undefined) addLink(innerTarget, target);
              }
            } else if (ts.isIdentifier(argNode) && !isInTypePosition(argNode)) {
              const argSym = checker.getSymbolAtLocation(argNode);
              if (argSym !== undefined) {
                const argNested = nestedMap.get(argSym);
                if (argNested !== undefined) addLink(argNested, target);
                for (const prod of varProducers.get(argSym) ?? []) addLink(prod, target);
              }
            }
            ts.forEachChild(argNode, walkArg);
          };
          for (const arg of node.arguments) walkArg(arg);
        }
      }
    }
    ts.forEachChild(node, walkConsumers);
  };
  walkConsumers(body);
  return links;
}

function classifyUnparsedType(
  type: ts.Type,
  checker: ts.TypeChecker,
  depth = 0,
): "unknown" | "unknown-record" | null {
  if (depth > 4) return null;
  if (type.isUnion()) {
    let found: "unknown" | "unknown-record" | null = null;
    for (const part of type.types) {
      if ((part.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0) continue;
      const cls = classifyUnparsedType(part, checker, depth + 1);
      if (cls === "unknown-record") return "unknown-record";
      if (cls === "unknown") found = "unknown";
    }
    return found;
  }
  if ((type.flags & ts.TypeFlags.Unknown) !== 0) return "unknown";
  if ((type.flags & ts.TypeFlags.Object) !== 0) {
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      const elem = checker.getIndexTypeOfType(type, ts.IndexKind.Number);
      return elem === undefined ? null : classifyUnparsedType(elem, checker, depth + 1);
    }
    const sym = type.aliasSymbol ?? type.symbol;
    if (sym?.name === "Promise") {
      const awaited = checker.getAwaitedType(type);
      if (awaited !== undefined && awaited !== type) {
        return classifyUnparsedType(awaited, checker, depth + 1);
      }
    }
    const strIdx = checker.getIndexTypeOfType(type, ts.IndexKind.String);
    if (strIdx !== undefined && (strIdx.flags & ts.TypeFlags.Unknown) !== 0 && type.getProperties().length === 0) {
      return "unknown-record";
    }
  }
  return null;
}

interface TaggedBagInfo {
  readonly tagField: string;
  readonly tagValues: readonly string[];
  readonly optionalFields: readonly string[];
}

function inspectTaggedBag(type: ts.Type, checker: ts.TypeChecker): TaggedBagInfo | null {
  if (type.isUnion() || type.isIntersection()) return null;
  const props = checker.getPropertiesOfType(type);
  if (props.length < 2) return null;
  const tagCandidates: { readonly name: string; readonly values: readonly string[] }[] = [];
  const optionalFields: string[] = [];
  for (const prop of props) {
    const isOpt = (prop.flags & ts.SymbolFlags.Optional) !== 0;
    const decl = prop.valueDeclaration ?? prop.declarations?.[0];
    if (decl === undefined) continue;
    const propType = checker.getTypeOfSymbolAtLocation(prop, decl);
    if (!isOpt && propType.isUnion() && propType.types.length >= 2 && propType.types.every((u) => u.isStringLiteral())) {
      const values = [...new Set(propType.types.map((u) => (u.isStringLiteral() ? u.value : "")))].sort();
      if (values.length >= 2) tagCandidates.push({ name: prop.name, values });
      continue;
    }
    const isNullable =
      isOpt ||
      (propType.isUnion() &&
        propType.types.some((u) => (u.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) !== 0));
    if (isNullable) optionalFields.push(prop.name);
  }
  if (tagCandidates.length !== 1 || optionalFields.length === 0) return null;
  const [tag] = tagCandidates;
  if (tag === undefined) return null;
  return { tagField: tag.name, tagValues: tag.values, optionalFields: optionalFields.sort() };
}

function matchesReceiverTag(
  expr: ts.Expression,
  receiverSym: ts.Symbol,
  tagField: string,
  checker: ts.TypeChecker,
): boolean {
  const unwrapped = unwrapExpr(expr);
  if (!ts.isPropertyAccessExpression(unwrapped) || unwrapped.name.text !== tagField) return false;
  const base = unwrapExpr(unwrapped.expression);
  return ts.isIdentifier(base) && checker.getSymbolAtLocation(base) === receiverSym;
}

function extractTagCondition(
  cond: ts.Expression,
  receiverSym: ts.Symbol,
  tagField: string,
  allTags: readonly string[],
  negated: boolean,
  checker: ts.TypeChecker,
): Set<string> | null {
  const expr = unwrapExpr(cond);
  if (ts.isPrefixUnaryExpression(expr) && expr.operator === ts.SyntaxKind.ExclamationToken) {
    return extractTagCondition(expr.operand, receiverSym, tagField, allTags, !negated, checker);
  }
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
      const left = extractTagCondition(expr.left, receiverSym, tagField, allTags, negated, checker);
      const right = extractTagCondition(expr.right, receiverSym, tagField, allTags, negated, checker);
      const isAnd = (op === ts.SyntaxKind.AmpersandAmpersandToken) !== negated;
      if (isAnd) {
        if (left !== null && right !== null) return new Set([...left].filter((v) => right.has(v)));
        return left ?? right;
      }
      if (left !== null && right !== null) return new Set([...left, ...right]);
      return null;
    }
    const isEq = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken;
    const isNeq = op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken;
    if (isEq || isNeq) {
      const positive = isEq !== negated;
      let lit: string | null = null;
      if (matchesReceiverTag(expr.left, receiverSym, tagField, checker) && ts.isStringLiteralLike(unwrapExpr(expr.right))) {
        const r = unwrapExpr(expr.right);
        if (ts.isStringLiteralLike(r)) lit = r.text;
      } else if (matchesReceiverTag(expr.right, receiverSym, tagField, checker) && ts.isStringLiteralLike(unwrapExpr(expr.left))) {
        const l = unwrapExpr(expr.left);
        if (ts.isStringLiteralLike(l)) lit = l.text;
      }
      if (lit !== null) {
        return positive ? new Set([lit]) : new Set(allTags.filter((v) => v !== lit));
      }
    }
  }
  return null;
}

function narrowedTagsAt(
  node: ts.Node,
  receiverSym: ts.Symbol,
  tagField: string,
  allTags: readonly string[],
  checker: ts.TypeChecker,
): readonly string[] | null {
  let allowed = new Set<string>(allTags);
  let cur: ts.Node = node;
  while (cur.parent !== undefined) {
    const parent = cur.parent;
    if (ts.isFunctionLike(parent)) break;
    let step: Set<string> | null = null;
    if (ts.isIfStatement(parent)) {
      if (cur === parent.thenStatement) {
        step = extractTagCondition(parent.expression, receiverSym, tagField, allTags, false, checker);
      } else if (cur === parent.elseStatement) {
        step = extractTagCondition(parent.expression, receiverSym, tagField, allTags, true, checker);
      }
    } else if (ts.isConditionalExpression(parent)) {
      if (cur === parent.whenTrue) {
        step = extractTagCondition(parent.condition, receiverSym, tagField, allTags, false, checker);
      } else if (cur === parent.whenFalse) {
        step = extractTagCondition(parent.condition, receiverSym, tagField, allTags, true, checker);
      }
    } else if (ts.isBinaryExpression(parent) && cur === parent.right) {
      if (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        step = extractTagCondition(parent.left, receiverSym, tagField, allTags, false, checker);
      } else if (parent.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
        step = extractTagCondition(parent.left, receiverSym, tagField, allTags, true, checker);
      }
    } else if ((ts.isCaseClause(parent) || ts.isDefaultClause(parent)) && ts.isCaseBlock(parent.parent)) {
      const sw = parent.parent.parent;
      if (ts.isSwitchStatement(sw) && matchesReceiverTag(sw.expression, receiverSym, tagField, checker)) {
        const clauses = parent.parent.clauses;
        const idx = clauses.indexOf(parent);
        if (ts.isCaseClause(parent)) {
          const tags = new Set<string>();
          let k = idx;
          while (k >= 0) {
            const c = clauses[k];
            if (c !== undefined && ts.isCaseClause(c)) {
              const e = unwrapExpr(c.expression);
              if (ts.isStringLiteralLike(e)) tags.add(e.text);
            }
            if (k > 0 && clauses[k - 1]?.statements.length === 0) k -= 1;
            else break;
          }
          if (tags.size > 0) step = tags;
        } else {
          const covered = new Set<string>();
          for (const c of clauses) {
            if (ts.isCaseClause(c)) {
              const e = unwrapExpr(c.expression);
              if (ts.isStringLiteralLike(e)) covered.add(e.text);
            }
          }
          step = new Set(allTags.filter((v) => !covered.has(v)));
        }
      }
    }
    if (step !== null) {
      allowed = new Set([...allowed].filter((v) => step.has(v)));
    }
    cur = parent;
  }
  return allowed.size < allTags.length ? [...allowed].sort() : null;
}

function fingerprintFunction(
  fn: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression,
  checker: ts.TypeChecker,
  importBindings: ReadonlyMap<ts.Symbol, ImportBindingInfo>,
): string | null {
  if (fn.body === undefined) return null;
  const localIds = new Map<ts.Symbol, string>();
  const bindLocal = (sym: ts.Symbol | undefined): string | null => {
    if (sym === undefined) return null;
    const existing = localIds.get(sym);
    if (existing !== undefined) return existing;
    const next = `$${localIds.size}`;
    localIds.set(sym, next);
    return next;
  };
  const paramSyms: ts.Symbol[] = [];
  for (const param of fn.parameters) {
    collectBoundSymbols(param.name, checker, paramSyms);
  }
  for (const sym of paramSyms) bindLocal(sym);

  const tokens: string[] = [`P(${fn.parameters.length})`];
  let hasStructure = false;
  let callCount = 0;

  const visitNode = (node: ts.Node): void => {
    if (
      ts.isTypeNode(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      node.kind === ts.SyntaxKind.ExportKeyword ||
      node.kind === ts.SyntaxKind.DefaultKeyword
    ) {
      return;
    }
    if (
      ts.isIfStatement(node) ||
      ts.isConditionalExpression(node) ||
      ts.isSwitchStatement(node) ||
      ts.isTryStatement(node) ||
      ts.isForStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node)
    ) {
      hasStructure = true;
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (
        op === ts.SyntaxKind.AmpersandAmpersandToken ||
        op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken
      ) {
        hasStructure = true;
      }
      tokens.push(`B(${op})`);
      visitNode(node.left);
      visitNode(node.right);
      return;
    }
    if (ts.isCallExpression(node)) {
      callCount += 1;
      if (callCount >= 2) hasStructure = true;
    }
    if (ts.isVariableDeclaration(node)) {
      const bound: ts.Symbol[] = [];
      collectBoundSymbols(node.name, checker, bound);
      for (const sym of bound) bindLocal(sym);
      tokens.push("V");
      visitNode(node.name);
      if (node.initializer !== undefined) visitNode(node.initializer);
      return;
    }
    if (ts.isPropertyAccessExpression(node)) {
      tokens.push("PA");
      visitNode(node.expression);
      tokens.push(`.${node.name.text}`);
      return;
    }
    if (ts.isPropertyAssignment(node)) {
      const key =
        ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) || ts.isNumericLiteral(node.name)
          ? node.name.text
          : "?";
      tokens.push(`PROP(${key})`);
      visitNode(node.initializer);
      return;
    }
    if (ts.isShorthandPropertyAssignment(node)) {
      tokens.push(`PROP(${node.name.text})`);
      visitNode(node.name);
      return;
    }
    if (ts.isIdentifier(node)) {
      const sym = checker.getSymbolAtLocation(node);
      const localId = sym === undefined ? undefined : localIds.get(sym);
      if (localId !== undefined) {
        tokens.push(localId);
        return;
      }
      const imp = sym === undefined ? undefined : importBindings.get(sym);
      if (imp !== undefined && imp.targetFile !== null) {
        tokens.push(`IMP(${imp.targetFile}#${imp.targetExport})`);
        return;
      }
      tokens.push(`ID(${node.text})`);
      return;
    }
    if (ts.isStringLiteralLike(node)) {
      tokens.push(`S(${JSON.stringify(node.text)})`);
      return;
    }
    if (ts.isNumericLiteral(node)) {
      tokens.push(`N(${node.text})`);
      return;
    }
    if (ts.isRegularExpressionLiteral(node)) {
      tokens.push(`R(${node.text})`);
      return;
    }
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) {
      visitNode(node.expression);
      return;
    }
    tokens.push(`K(${node.kind})`);
    ts.forEachChild(node, visitNode);
  };

  visitNode(fn.body);
  if (!hasStructure) return null;
  return digest(tokens.join(" "));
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
  const forwardingExports: ForwardingExportFact[] = [];
  const protocolTags: ProtocolTagFact[] = [];
  const unparsedEdges: UnparsedEdgeFact[] = [];
  const taggedBagTypes: TaggedBagTypeFact[] = [];
  const taggedFieldAccesses: TaggedFieldAccessFact[] = [];
  const helperFingerprints: HelperFingerprintFact[] = [];
  const bagCache = new WeakMap<ts.Type, TaggedBagInfo | null>();
  const getBag = (type: ts.Type): TaggedBagInfo | null => {
    if (bagCache.has(type)) return bagCache.get(type) ?? null;
    const info = inspectTaggedBag(type, checker);
    bagCache.set(type, info);
    return info;
  };
  const seenProtocols = new Set<string>();
  const addProtocolTag = (file: string, kind: "build" | "parse", prefix: string): void => {
    const key = `${file}\u0000${kind}\u0000${prefix}`;
    if (seenProtocols.has(key)) return;
    seenProtocols.add(key);
    protocolTags.push({ file, kind, prefix });
  };
  const seenTagAccess = new Set<string>();
  const recordTaggedAccess = (
    path: string,
    objExpr: ts.Expression,
    field: string,
    accessNode: ts.Node,
  ): void => {
    const objType = checker.getNonNullableType(checker.getTypeAtLocation(objExpr));
    if (objType.isUnion()) return;
    const sym = objType.aliasSymbol ?? objType.symbol;
    const decl = sym?.declarations?.[0];
    if (
      sym === undefined ||
      decl === undefined ||
      decl.getSourceFile().isDeclarationFile ||
      sym.name === "__type" ||
      sym.name === "__object" ||
      (sym.flags & ts.SymbolFlags.TypeParameter) !== 0
    ) {
      return;
    }
    const bag = getBag(objType);
    if (bag === null || !bag.optionalFields.includes(field)) return;
    const typeKey = `${local(decl.getSourceFile().fileName)}:${sym.name}`;
    const unwrappedObj = unwrapExpr(objExpr);
    const receiverSym = ts.isIdentifier(unwrappedObj) ? checker.getSymbolAtLocation(unwrappedObj) : undefined;
    const narrowedTags =
      receiverSym === undefined
        ? null
        : narrowedTagsAt(accessNode, receiverSym, bag.tagField, bag.tagValues, checker);
    const dedupeKey = `${path}\u0000${typeKey}\u0000${field}\u0000${narrowedTags === null ? "*" : narrowedTags.join(",")}`;
    if (seenTagAccess.has(dedupeKey)) return;
    seenTagAccess.add(dedupeKey);
    taggedFieldAccesses.push({ file: path, type: typeKey, field, narrowedTags });
  };
  return {
    moduleLinks,
    exportTypes,
    exportTypeFields,
    internalNodes,
    forwardingExports,
    protocolTags,
    unparsedEdges,
    taggedBagTypes,
    taggedFieldAccesses,
    helperFingerprints,
    visit({ path }: FileScope, node: ts.Node, runtime: boolean): void {
      if (!runtime) return;
      if (ts.isPropertyAccessExpression(node)) {
        recordTaggedAccess(path, node.expression, node.name.text, node);
      } else if (ts.isObjectBindingPattern(node)) {
        const p = node.parent;
        if (ts.isVariableDeclaration(p) && p.initializer !== undefined) {
          for (const el of node.elements) {
            const fieldNode = el.propertyName ?? el.name;
            if (ts.isIdentifier(fieldNode) || ts.isStringLiteral(fieldNode)) {
              recordTaggedAccess(path, p.initializer, fieldNode.text, node);
            }
          }
        }
      }
      if (ts.isTemplateExpression(node)) {
        if (isProtocolPrefix(node.head.text)) {
          addProtocolTag(path, "build", node.head.text);
        } else if (node.head.text === "" && node.templateSpans.length > 0) {
          const first = node.templateSpans[0];
          if (first !== undefined) {
            const t = checker.getTypeAtLocation(first.expression);
            if (t.isStringLiteral() && isProtocolPrefix(t.value)) {
              addProtocolTag(path, "build", t.value);
            }
          }
        }
      } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const left = unwrapExpr(node.left);
        if (ts.isStringLiteralLike(left) && isProtocolPrefix(left.text)) {
          addProtocolTag(path, "build", left.text);
        }
      } else if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "startsWith" &&
        node.arguments.length >= 1
      ) {
        const arg = node.arguments[0];
        if (arg !== undefined) {
          const first = unwrapExpr(arg);
          let text: string | undefined;
          if (ts.isStringLiteralLike(first)) {
            text = first.text;
          } else {
            const t = checker.getTypeAtLocation(first);
            if (t.isStringLiteral()) text = t.value;
          }
          if (text !== undefined && isProtocolPrefix(text)) {
            addProtocolTag(path, "parse", text);
          }
        }
      }
    },
    end({ sf, path }: FileScope): void {
      const module = checker.getSymbolAtLocation(sf);
      if (module === undefined) return;
      const { declMap, entries } = collectTopDecls(sf, checker);
      const importBindings = collectImportBindings(sf, checker, importTarget);
      for (const stmt of sf.statements) {
        if ((ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) && stmt.name !== undefined) {
          const type = checker.getTypeAtLocation(stmt.name);
          const bag = getBag(type);
          if (bag !== null) {
            taggedBagTypes.push({
              file: path,
              name: stmt.name.text,
              tagField: bag.tagField,
              tagValues: bag.tagValues,
              optionalFields: bag.optionalFields,
            });
          }
        }
      }
      for (const entry of entries.values()) {
        if (entry.kind !== "function") continue;
        const fnNode = ts.isFunctionDeclaration(entry.node)
          ? entry.node
          : ts.isVariableDeclaration(entry.node) && entry.node.initializer !== undefined
            ? unwrapExpr(entry.node.initializer)
            : undefined;
        if (
          fnNode !== undefined &&
          (ts.isFunctionDeclaration(fnNode) ||
            ts.isArrowFunction(fnNode) ||
            ts.isFunctionExpression(fnNode))
        ) {
          const fp = fingerprintFunction(fnNode, checker, importBindings);
          if (fp !== null) helperFingerprints.push({ file: path, name: entry.name, fingerprint: fp });
        }
      }
      const seenEdges = new Set<string>();
      const recordEdgesOfType = (exportName: string, fnType: ts.Type): void => {
        for (const sig of checker.getSignaturesOfType(fnType, ts.SignatureKind.Call)) {
          const pred = checker.getTypePredicateOfSignature(sig);
          const retDetail =
            pred?.type !== undefined
              ? classifyUnparsedType(pred.type, checker) === "unknown-record"
                ? "unknown-record"
                : null
              : classifyUnparsedType(sig.getReturnType(), checker);
          if (retDetail !== null) {
            const k = `${exportName}\u0000return\u0000${retDetail}`;
            if (!seenEdges.has(k)) {
              seenEdges.add(k);
              unparsedEdges.push({ file: path, export: exportName, position: "return", detail: retDetail });
            }
          }
          for (const param of sig.getParameters()) {
            const paramDecl = param.valueDeclaration ?? param.declarations?.[0];
            if (paramDecl === undefined) continue;
            const paramDetail = classifyUnparsedType(checker.getTypeOfSymbolAtLocation(param, paramDecl), checker);
            if (paramDetail === "unknown-record") {
              const k = `${exportName}\u0000param\u0000${paramDetail}`;
              if (!seenEdges.has(k)) {
                seenEdges.add(k);
                unparsedEdges.push({ file: path, export: exportName, position: "param", detail: paramDetail });
              }
            }
          }
        }
      };
      const exportedValues = new Set<string>();
      const exportedTypes = new Set<string>();
      const namespaceObjects = new Set<string>();
      for (const exported of checker.getExportsOfModule(module)) {
        const target =
          (exported.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(exported) : exported;
        const decl = target.valueDeclaration ?? target.declarations?.[0];
        if (decl === undefined || local(decl.getSourceFile().fileName) !== path) continue;
        if ((target.flags & ts.SymbolFlags.Type) !== 0) {
          exportedTypes.add(exported.name);
          const localType = declMap.get(target);
          if (localType !== undefined) exportedTypes.add(localType);
        }
        if ((target.flags & ts.SymbolFlags.Value) === 0) continue;
        if (isNamespaceObject(decl)) {
          namespaceObjects.add(exported.name);
          if (ts.isVariableDeclaration(decl) && decl.initializer !== undefined) {
            const init = unwrapExpr(decl.initializer);
            if (ts.isObjectLiteralExpression(init)) {
              for (const prop of init.properties) {
                const propName = ts.isShorthandPropertyAssignment(prop)
                  ? prop.name.text
                  : ts.isPropertyAssignment(prop) &&
                      (ts.isIdentifier(prop.name) ||
                        ts.isStringLiteral(prop.name) ||
                        ts.isNumericLiteral(prop.name))
                    ? prop.name.text
                    : undefined;
                const sym = ts.isShorthandPropertyAssignment(prop)
                  ? checker.getShorthandAssignmentValueSymbol(prop)
                  : ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.initializer)
                    ? checker.getSymbolAtLocation(prop.initializer)
                    : undefined;
                if (propName === undefined || sym === undefined) continue;
                const imp = importBindings.get(sym);
                if (imp !== undefined && imp.targetFile !== null) {
                  forwardingExports.push({
                    file: path,
                    name: `${exported.name}.${propName}`,
                    targetFile: imp.targetFile,
                    targetExport: imp.targetExport,
                    kind: "namespace-member",
                  });
                } else {
                  const localRef = declMap.get(sym);
                  if (localRef !== undefined && entries.get(localRef)?.kind !== "type") {
                    exportedValues.add(localRef);
                    recordEdgesOfType(`${exported.name}.${propName}`, checker.getTypeOfSymbolAtLocation(sym, prop));
                  }
                }
              }
            }
          }
          continue;
        }
        exportedValues.add(exported.name);
        recordEdgesOfType(exported.name, checker.getTypeOfSymbolAtLocation(target, decl));
        const forwarded = forwardingExportOf(decl, exported.name, path, checker, importBindings);
        if (forwarded !== undefined) forwardingExports.push(forwarded);
      }
      const mutatedDecls = new Set<string>();
      const seenLinks = new Set<string>();
      const seenTypes = new Set<string>();
      const seenFields = new Set<string>();
      const authPos = authorityPositions(path);
      const privateTypeUsers = new Map<string, Set<string>>();
      const pipelineLinks = new Map<string, Set<string>>();
      const pendingInternals: {
        readonly entry: TopDeclEntry;
        readonly calls: Set<string>;
        readonly imports: Set<string>;
        externalEffect: boolean;
      }[] = [];
      const allPendingNested: {
        readonly name: string;
        readonly calls: Set<string>;
        readonly imports: Set<string>;
        readonly externalEffect: boolean;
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
        const entryTypeRoles = new Map<string, "param" | "return" | "both" | "body">();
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
              if (isPrivateRuntime && !exportedValues.has(ref)) {
                if (entries.get(ref)?.kind !== "type") {
                  calls.add(ref);
                } else if (!exportedTypes.has(ref)) {
                  const users = privateTypeUsers.get(ref) ?? new Set<string>();
                  users.add(entry.name);
                  privateTypeUsers.set(ref, users);
                }
              }
            } else if (isPrivateRuntime && symbol !== undefined && !isInTypePosition(current)) {
              const imp = importBindings.get(symbol);
              if (imp !== undefined) {
                if (imp.targetFile !== null) imports.add(imp.targetFile);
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
            if (
              target !== undefined &&
              decl !== undefined &&
              !decl.getSourceFile().isDeclarationFile &&
              (target.flags & ts.SymbolFlags.TypeParameter) === 0
            ) {
              const typeKey = `${local(decl.getSourceFile().fileName)}:${target.name}`;
              const role = typeRefRole(current, entry.node);
              const prev = entryTypeRoles.get(typeKey);
              const merged =
                prev === undefined || prev === "body"
                  ? role
                  : role === "body" || prev === "both" || prev === role
                    ? prev
                    : "both";
              entryTypeRoles.set(typeKey, merged);
            }
          }
          ts.forEachChild(current, walk);
        };
        walk(entry.node);
        for (const [typeKey, role] of entryTypeRoles) {
          const key = `${entry.name}\u0000${typeKey}`;
          if (!seenTypes.has(key)) {
            seenTypes.add(key);
            exportTypes.push({ file: path, export: entry.name, type: typeKey, role });
          }
        }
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
            const localVars = new Set<ts.Symbol>();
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
                  if (ts.isIdentifier(decl.name)) {
                    const sym = checker.getSymbolAtLocation(decl.name);
                    if (sym === undefined) continue;
                    const init = decl.initializer === undefined ? undefined : unwrapExpr(decl.initializer);
                    if (init !== undefined && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
                      const full = `${entry.name}.${decl.name.text}`;
                      nestedMap.set(sym, full);
                      nestedDecls.push({ name: full, node: decl, start: decl.getStart(sf), end: decl.getEnd() });
                      continue;
                    }
                  }
                  const bound: ts.Symbol[] = [];
                  collectBoundSymbols(decl.name, checker, bound);
                  for (const sym of bound) localVars.add(sym);
                }
              }
            }
            const nestedNodeSet = new Set<ts.Node>(nestedDecls.map((item) => item.node));
            const collectBlockLocals = (node: ts.Node): void => {
              if (nestedNodeSet.has(node)) return;
              if (
                node !== body &&
                (ts.isFunctionDeclaration(node) ||
                  ts.isArrowFunction(node) ||
                  ts.isFunctionExpression(node) ||
                  ts.isClassDeclaration(node))
              )
                return;
              if (ts.isVariableDeclaration(node)) {
                const bound: ts.Symbol[] = [];
                collectBoundSymbols(node.name, checker, bound);
                for (const sym of bound) if (!nestedMap.has(sym)) localVars.add(sym);
              }
              ts.forEachChild(node, collectBlockLocals);
            };
            collectBlockLocals(body);
            const bodyLinks = collectExportBodyDataflow(
              body,
              checker,
              nestedDecls,
              nestedMap,
              declMap,
              exportedValues,
              namespaceObjects,
              entries,
              localVars,
            );
            for (const [from, targets] of bodyLinks) {
              const existing = pipelineLinks.get(from) ?? new Set<string>();
              for (const t of targets) existing.add(t);
              pipelineLinks.set(from, existing);
            }
            const nestedByLocalVar = new Map<ts.Symbol, string[]>();
            const pendingNested: {
              readonly name: string;
              readonly calls: Set<string>;
              readonly imports: Set<string>;
              readonly externalEffect: boolean;
            }[] = [];
            for (const nested of nestedDecls) {
              const nCalls = new Set<string>(bodyLinks.get(nested.name) ?? []);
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
                      !namespaceObjects.has(topRef)
                    ) {
                      if (entries.get(topRef)?.kind !== "type") {
                        nCalls.add(topRef);
                      } else if (!exportedTypes.has(topRef)) {
                        const users = privateTypeUsers.get(topRef) ?? new Set<string>();
                        users.add(nested.name);
                        privateTypeUsers.set(topRef, users);
                      }
                    } else if (localVars.has(symbol)) {
                      const users = nestedByLocalVar.get(symbol) ?? [];
                      if (!users.includes(nested.name)) users.push(nested.name);
                      nestedByLocalVar.set(symbol, users);
                    } else if (!isInTypePosition(node)) {
                      const imp = importBindings.get(symbol);
                      if (imp !== undefined) {
                        if (imp.targetFile !== null) nImports.add(imp.targetFile);
                        else nExternal = true;
                      }
                    }
                  }
                }
                ts.forEachChild(node, walkNested);
              };
              walkNested(nested.node);
              pendingNested.push({ name: nested.name, calls: nCalls, imports: nImports, externalEffect: nExternal });
            }
            const nestedByName = new Map(pendingNested.map((item) => [item.name, item] as const));
            for (const users of nestedByLocalVar.values()) {
              const [first, ...rest] = users;
              if (first === undefined) continue;
              const firstItem = nestedByName.get(first);
              for (const other of rest) firstItem?.calls.add(other);
            }
            allPendingNested.push(...pendingNested);
          }
        }
      }
      const callsByPrivateName = new Map<string, Set<string>>();
      for (const item of pendingInternals) callsByPrivateName.set(item.entry.name, item.calls);
      for (const item of allPendingNested) callsByPrivateName.set(item.name, item.calls);
      for (const [from, targets] of pipelineLinks) {
        const calls = callsByPrivateName.get(from);
        if (calls !== undefined) for (const t of targets) calls.add(t);
      }
      for (const users of privateTypeUsers.values()) {
        const [first, ...rest] = [...users];
        if (first === undefined) continue;
        const calls = callsByPrivateName.get(first);
        if (calls !== undefined) for (const other of rest) calls.add(other);
      }
      for (const item of allPendingNested) {
        internalNodes.push({
          file: path,
          name: item.name,
          kind: "function",
          nested: true,
          calls: [...item.calls].sort(),
          imports: [...item.imports].sort(),
          ...(item.externalEffect ? { externalEffect: true as const } : {}),
        });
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
