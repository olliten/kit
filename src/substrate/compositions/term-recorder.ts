import ts from "typescript";
import type { CompilerFacts, ParameterConstantFact } from "../../core/primitives/compiler-facts.js";
import type { ProgramScope } from "../primitives/program-scope.js";
import type { FileScope } from "./file-scope.js";
import type { SyntaxReading } from "./syntax-reading.js";

type TermFacts = NonNullable<CompilerFacts["projects"][number]["termFacts"]>;

const TRIVIAL_PARAMETERS = new Set([0, 1, -1, 2]);

export function termRecorder({ checker, config }: ProgramScope, { literal, annotation }: SyntaxReading) {
  const sources: TermFacts["sources"][number][] = [];
  const types: TermFacts["types"][number][] = [];
  const parameterConstants: ParameterConstantFact[] = [];
  const collectParameters = config.proofs?.parameters === true;

  const unwrap = (expr: ts.Expression): ts.Expression => {
    let current = expr;
    for (;;) {
      if (
        ts.isParenthesizedExpression(current) ||
        ts.isAsExpression(current) ||
        ts.isSatisfiesExpression(current) ||
        ts.isTypeAssertionExpression(current)
      ) {
        current = current.expression;
        continue;
      }
      if (
        ts.isCallExpression(current) &&
        ts.isPropertyAccessExpression(current.expression) &&
        ts.isIdentifier(current.expression.expression) &&
        current.expression.expression.text === "Object" &&
        current.expression.name.text === "freeze" &&
        current.arguments.length === 1 &&
        current.arguments[0] !== undefined
      ) {
        current = current.arguments[0];
        continue;
      }
      return current;
    }
  };

  const numericValue = (expr: ts.Expression): number | undefined => {
    const node = unwrap(expr);
    if (ts.isNumericLiteral(node)) {
      const n = Number(node.text.replaceAll("_", ""));
      return Number.isFinite(n) ? n : undefined;
    }
    if (ts.isPrefixUnaryExpression(node)) {
      const inner = numericValue(node.operand);
      if (inner === undefined) return undefined;
      if (node.operator === ts.SyntaxKind.MinusToken) return inner === 0 ? 0 : -inner;
      if (node.operator === ts.SyntaxKind.PlusToken) return inner;
      return undefined;
    }
    if (ts.isBinaryExpression(node)) {
      const left = numericValue(node.left);
      const right = numericValue(node.right);
      if (left === undefined || right === undefined) return undefined;
      let result: number | undefined;
      if (node.operatorToken.kind === ts.SyntaxKind.AsteriskToken) result = left * right;
      else if (node.operatorToken.kind === ts.SyntaxKind.SlashToken && right !== 0) result = left / right;
      else if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) result = left + right;
      else if (node.operatorToken.kind === ts.SyntaxKind.MinusToken) result = left - right;
      else if (node.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskToken) result = left ** right;
      return result !== undefined && Number.isFinite(result) ? result : undefined;
    }
    return undefined;
  };

  const collectNumeric = (file: string, prefix: string, expr: ts.Expression): void => {
    const node = unwrap(expr);
    const scalar = numericValue(node);
    if (scalar !== undefined) {
      if (!TRIVIAL_PARAMETERS.has(scalar)) parameterConstants.push({ file, name: prefix, value: scalar });
      return;
    }
    if (ts.isArrayLiteralExpression(node)) {
      node.elements.forEach((element, index) => {
        if (!ts.isSpreadElement(element) && !ts.isOmittedExpression(element))
          collectNumeric(file, `${prefix}[${index}]`, element);
      });
      return;
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const key =
          ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) || ts.isNumericLiteral(prop.name)
            ? prop.name.text
            : undefined;
        if (key !== undefined) collectNumeric(file, `${prefix}.${key}`, prop.initializer);
      }
    }
  };

  return {
    sources,
    types,
    parameterConstants,
    end({ sf, path }: FileScope): void {
      sources.push({
        file: path,
        factOnly: sf.statements.every(
          (statement) =>
            ts.isInterfaceDeclaration(statement) ||
            ts.isTypeAliasDeclaration(statement) ||
            ts.isImportDeclaration(statement) ||
            ts.isExportDeclaration(statement) ||
            (ts.isVariableStatement(statement) &&
              (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
              statement.declarationList.declarations.every(
                (declaration) => declaration.initializer !== undefined && literal(declaration.initializer),
              )),
        ),
      });
      for (const statement of sf.statements) {
        if (
          collectParameters &&
          ts.isVariableStatement(statement) &&
          (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
          (ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false)
        ) {
          for (const declaration of statement.declarationList.declarations) {
            if (ts.isIdentifier(declaration.name) && declaration.initializer !== undefined)
              collectNumeric(path, declaration.name.text, declaration.initializer);
          }
          continue;
        }
        if (ts.isEnumDeclaration(statement)) {
          types.push({ file: path, name: statement.name.text, properties: [] });
          continue;
        }
        if (!ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)) continue;
        const type = checker.getTypeAtLocation(statement);
        const properties = checker.getPropertiesOfType(type).map((property) => {
          const declaration = property.declarations?.find(ts.isPropertySignature);
          const facts = declaration?.type
            ? annotation(declaration.type)
            : { types: [], absence: [], other: false, unsupported: true };
          const absence: ("undefined" | "null")[] = [...facts.absence];
          if (declaration?.questionToken && !absence.includes("undefined")) absence.push("undefined");
          return { name: property.name, ...facts, absence };
        });
        types.push({ file: path, name: statement.name.text, properties });
      }
    },
  };
}
