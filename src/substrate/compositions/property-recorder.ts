import ts from "typescript";
import type { CompilerFacts } from "../../core/primitives/compiler-facts.js";
import type { FileScope } from "./file-scope.js";

type Project = CompilerFacts["projects"][number];

function testCallInfo(node: ts.CallExpression): { readonly title: string; readonly callback: ts.Expression } | null {
  const callee = node.expression;
  const isTestName = (name: string): boolean => name === "it" || name === "test";
  const matched =
    (ts.isIdentifier(callee) && isTestName(callee.text)) ||
    (ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      isTestName(callee.expression.text) &&
      (callee.name.text === "only" || callee.name.text === "concurrent" || callee.name.text === "sequential"));
  if (!matched) return null;
  const [first, second] = node.arguments;
  if (first === undefined || second === undefined) return null;
  if (!ts.isStringLiteralLike(first)) return null;
  if (!ts.isArrowFunction(second) && !ts.isFunctionExpression(second)) return null;
  return { title: first.text, callback: second };
}

function isTrivialArbitrary(expr: ts.Expression): boolean {
  if (!ts.isCallExpression(expr)) return false;
  const name = ts.isPropertyAccessExpression(expr.expression)
    ? expr.expression.name.text
    : ts.isIdentifier(expr.expression)
      ? expr.expression.text
      : "";
  if (name === "constant") return true;
  if (name === "constantFrom") {
    const args = expr.arguments;
    return args.length === 0 || (args.length === 1 && args[0] !== undefined && !ts.isSpreadElement(args[0]));
  }
  return false;
}

function isSingleRunOptions(expr: ts.Expression | undefined): boolean {
  if (expr === undefined || !ts.isObjectLiteralExpression(expr)) return false;
  for (const prop of expr.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : "";
    if (key !== "numRuns") continue;
    if (ts.isNumericLiteral(prop.initializer) && Number(prop.initializer.text) < 2) return true;
  }
  return false;
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  const out: string[] = [];
  for (const el of name.elements) if (ts.isBindingElement(el)) out.push(...bindingNames(el.name));
  return out;
}

function isVoidDiscard(id: ts.Identifier): boolean {
  let current: ts.Node = id;
  while (ts.isParenthesizedExpression(current.parent)) current = current.parent;
  if (!ts.isVoidExpression(current.parent)) return false;
  let outer: ts.Node = current.parent;
  while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
  return ts.isExpressionStatement(outer.parent);
}

function isNonReferenceIdentifier(id: ts.Identifier): boolean {
  const p = id.parent;
  return (
    (ts.isPropertyAccessExpression(p) && p.name === id) ||
    (ts.isPropertyAssignment(p) && p.name === id) ||
    ((ts.isMethodDeclaration(p) ||
      ts.isPropertyDeclaration(p) ||
      ts.isGetAccessorDeclaration(p) ||
      ts.isSetAccessorDeclaration(p) ||
      ts.isPropertySignature(p) ||
      ts.isMethodSignature(p)) &&
      p.name === id) ||
    (ts.isBindingElement(p) && (p.propertyName === id || p.name === id)) ||
    (ts.isParameter(p) && p.name === id) ||
    (ts.isVariableDeclaration(p) && p.name === id) ||
    ((ts.isFunctionDeclaration(p) ||
      ts.isFunctionExpression(p) ||
      ts.isClassDeclaration(p) ||
      ts.isClassExpression(p) ||
      ts.isInterfaceDeclaration(p) ||
      ts.isTypeAliasDeclaration(p) ||
      ts.isEnumDeclaration(p) ||
      ts.isEnumMember(p) ||
      ts.isTypeParameterDeclaration(p)) &&
      p.name === id) ||
    ((ts.isLabeledStatement(p) || ts.isBreakStatement(p) || ts.isContinueStatement(p)) && p.label === id)
  );
}

function usedParamNames(body: ts.ConciseBody, targets: ReadonlySet<string>): Set<string> {
  const used = new Set<string>();
  const visit = (node: ts.Node, shadowed: ReadonlySet<string>): void => {
    if (ts.isTypeNode(node)) return;
    if (ts.isIdentifier(node)) {
      if (targets.has(node.text) && !shadowed.has(node.text) && !isNonReferenceIdentifier(node) && !isVoidDiscard(node))
        used.add(node.text);
      return;
    }
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node) ||
      ts.isConstructorDeclaration(node)
    ) {
      const next = new Set(shadowed);
      if (node.name !== undefined && ts.isIdentifier(node.name)) next.add(node.name.text);
      for (const param of node.parameters) {
        if (param.initializer !== undefined) visit(param.initializer, next);
        for (const name of bindingNames(param.name)) next.add(name);
      }
      if (node.body !== undefined) visit(node.body, next);
      return;
    }
    if (ts.isCatchClause(node)) {
      const next = new Set(shadowed);
      if (node.variableDeclaration !== undefined)
        for (const name of bindingNames(node.variableDeclaration.name)) next.add(name);
      visit(node.block, next);
      return;
    }
    if (ts.isBlock(node)) {
      const blockShadowed = new Set(shadowed);
      for (const st of node.statements) {
        if (ts.isVariableStatement(st)) {
          for (const decl of st.declarationList.declarations) {
            if (decl.initializer !== undefined) visit(decl.initializer, blockShadowed);
            for (const name of bindingNames(decl.name)) blockShadowed.add(name);
          }
          continue;
        }
        if (ts.isFunctionDeclaration(st) && st.name !== undefined) blockShadowed.add(st.name.text);
        if (ts.isClassDeclaration(st) && st.name !== undefined) blockShadowed.add(st.name.text);
        visit(st, blockShadowed);
      }
      return;
    }
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      visit(node.expression, shadowed);
      const next = new Set(shadowed);
      if (ts.isVariableDeclarationList(node.initializer))
        for (const decl of node.initializer.declarations) for (const name of bindingNames(decl.name)) next.add(name);
      visit(node.statement, next);
      return;
    }
    if (ts.isForStatement(node)) {
      const next = new Set(shadowed);
      if (node.initializer !== undefined) {
        if (ts.isVariableDeclarationList(node.initializer)) {
          for (const decl of node.initializer.declarations) {
            if (decl.initializer !== undefined) visit(decl.initializer, next);
            for (const name of bindingNames(decl.name)) next.add(name);
          }
        } else {
          visit(node.initializer, next);
        }
      }
      if (node.condition !== undefined) visit(node.condition, next);
      if (node.incrementor !== undefined) visit(node.incrementor, next);
      visit(node.statement, next);
      return;
    }
    ts.forEachChild(node, (child) => visit(child, shadowed));
  };
  visit(body, new Set());
  return used;
}

function hasUnusedArbitrary(propCall: ts.CallExpression): boolean {
  const arbitraries = propCall.arguments.slice(0, -1);
  const predicate = propCall.arguments[propCall.arguments.length - 1];
  if (arbitraries.length === 0 || predicate === undefined) return false;
  if (!ts.isArrowFunction(predicate) && !ts.isFunctionExpression(predicate)) return false;
  const hasRest = predicate.parameters.some((p) => p.dotDotDotToken !== undefined);
  if (!hasRest && predicate.parameters.length < arbitraries.length) return true;
  const checkedParams = predicate.parameters.slice(0, hasRest ? predicate.parameters.length : arbitraries.length);
  const paramGroups = checkedParams.map((p) => bindingNames(p.name));
  if (paramGroups.some((names) => names.length === 0)) return true;
  const used = usedParamNames(predicate.body, new Set(paramGroups.flat()));
  return paramGroups.some((names) => names.every((name) => !used.has(name)));
}

function inspectAssertCall(
  call: ts.CallExpression,
  fcAliases: ReadonlySet<string>,
  assertAliases: ReadonlySet<string>,
): {
  readonly matched: boolean;
  readonly trivialArbitrary: boolean;
  readonly singleRun: boolean;
  readonly unusedArbitrary: boolean;
} {
  const callee = call.expression;
  const isFcAssert =
    (ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      fcAliases.has(callee.expression.text) &&
      callee.name.text === "assert") ||
    (ts.isIdentifier(callee) && assertAliases.has(callee.text));
  if (!isFcAssert) return { matched: false, trivialArbitrary: false, singleRun: false, unusedArbitrary: false };
  const [first, second] = call.arguments;
  let trivialArbitrary = false;
  let unusedArbitrary = false;
  if (first !== undefined && ts.isCallExpression(first)) {
    const propName = ts.isPropertyAccessExpression(first.expression)
      ? first.expression.name.text
      : ts.isIdentifier(first.expression)
        ? first.expression.text
        : "";
    if (propName === "property" || propName === "asyncProperty") {
      const arbitraries = first.arguments.slice(0, -1);
      if (arbitraries.length === 0 || arbitraries.every(isTrivialArbitrary)) trivialArbitrary = true;
      else if (hasUnusedArbitrary(first)) unusedArbitrary = true;
    }
  }
  return { matched: true, trivialArbitrary, singleRun: isSingleRunOptions(second), unusedArbitrary };
}

export function propertyRecorder() {
  const propertyTests: NonNullable<Project["propertyTests"]>[number][] = [];
  return {
    propertyTests,
    end({ sf, path }: FileScope): void {
      const fcAliases = new Set<string>();
      const assertAliases = new Set<string>();
      const localHelpers = new Map<string, ts.Node>();
      for (const st of sf.statements) {
        if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && st.moduleSpecifier.text === "fast-check") {
          const clause = st.importClause;
          if (clause?.name !== undefined) fcAliases.add(clause.name.text);
          if (clause?.namedBindings !== undefined && ts.isNamespaceImport(clause.namedBindings))
            fcAliases.add(clause.namedBindings.name.text);
          if (clause?.namedBindings !== undefined && ts.isNamedImports(clause.namedBindings))
            for (const el of clause.namedBindings.elements) {
              const imported = (el.propertyName ?? el.name).text;
              if (imported === "assert") assertAliases.add(el.name.text);
            }
        }
        if (ts.isFunctionDeclaration(st) && st.name !== undefined) localHelpers.set(st.name.text, st);
        if (ts.isVariableStatement(st))
          for (const decl of st.declarationList.declarations)
            if (ts.isIdentifier(decl.name) && decl.initializer !== undefined) localHelpers.set(decl.name.text, decl.initializer);
      }
      const visitTest = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
          const info = testCallInfo(node);
          if (info !== null) {
            let hasAssert = false;
            let trivialArbitrary = false;
            let singleRun = false;
            let unusedArbitrary = false;
            const visitedHelpers = new Set<string>();
            const inspectBody = (current: ts.Node, depth: number): void => {
              if (ts.isCallExpression(current)) {
                const check = inspectAssertCall(current, fcAliases, assertAliases);
                if (check.matched) {
                  hasAssert = true;
                  if (check.trivialArbitrary) trivialArbitrary = true;
                  if (check.singleRun) singleRun = true;
                  if (check.unusedArbitrary) unusedArbitrary = true;
                } else if (depth < 3 && ts.isIdentifier(current.expression)) {
                  const helperName = current.expression.text;
                  const helperNode = localHelpers.get(helperName);
                  if (helperNode !== undefined && !visitedHelpers.has(helperName)) {
                    visitedHelpers.add(helperName);
                    inspectBody(helperNode, depth + 1);
                  }
                }
              }
              ts.forEachChild(current, (child) => inspectBody(child, depth));
            };
            inspectBody(info.callback, 0);
            propertyTests.push({
              file: path,
              title: info.title,
              hasAssert,
              trivialArbitrary,
              singleRun,
              ...(unusedArbitrary ? { unusedArbitrary: true } : {}),
            });
            return;
          }
        }
        ts.forEachChild(node, visitTest);
      };
      visitTest(sf);
    },
  };
}
