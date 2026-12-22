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

function inspectAssertCall(
  call: ts.CallExpression,
  fcAliases: ReadonlySet<string>,
  assertAliases: ReadonlySet<string>,
): { readonly matched: boolean; readonly trivialArbitrary: boolean; readonly singleRun: boolean } {
  const callee = call.expression;
  const isFcAssert =
    (ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      fcAliases.has(callee.expression.text) &&
      callee.name.text === "assert") ||
    (ts.isIdentifier(callee) && assertAliases.has(callee.text));
  if (!isFcAssert) return { matched: false, trivialArbitrary: false, singleRun: false };
  const [first, second] = call.arguments;
  let trivialArbitrary = false;
  if (first !== undefined && ts.isCallExpression(first)) {
    const propName = ts.isPropertyAccessExpression(first.expression)
      ? first.expression.name.text
      : ts.isIdentifier(first.expression)
        ? first.expression.text
        : "";
    if (propName === "property" || propName === "asyncProperty") {
      const arbitraries = first.arguments.slice(0, -1);
      if (arbitraries.length === 0 || arbitraries.every(isTrivialArbitrary)) trivialArbitrary = true;
    }
  }
  return { matched: true, trivialArbitrary, singleRun: isSingleRunOptions(second) };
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
            const visitedHelpers = new Set<string>();
            const inspectBody = (current: ts.Node, depth: number): void => {
              if (ts.isCallExpression(current)) {
                const check = inspectAssertCall(current, fcAliases, assertAliases);
                if (check.matched) {
                  hasAssert = true;
                  if (check.trivialArbitrary) trivialArbitrary = true;
                  if (check.singleRun) singleRun = true;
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
            propertyTests.push({ file: path, title: info.title, hasAssert, trivialArbitrary, singleRun });
            return;
          }
        }
        ts.forEachChild(node, visitTest);
      };
      visitTest(sf);
    },
  };
}
