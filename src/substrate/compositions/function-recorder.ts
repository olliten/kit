import ts from "typescript";
import type { CompilerFacts } from "../../core/primitives/compiler-facts.js";
import type { FileScope } from "./file-scope.js";

type Project = CompilerFacts["projects"][number];

function nameOf(node: ts.Node): string | null {
  if (!ts.isFunctionLike(node) || !("body" in node) || node.body === undefined) return null;
  if (ts.isConstructorDeclaration(node)) return null;
  const own = (name: ts.PropertyName | ts.BindingName | undefined): string | null =>
    name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isPrivateIdentifier(name))
      ? name.text
      : null;
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) return own(node.name);
  if (ts.isGetAccessorDeclaration(node)) return own(node.name) === null ? null : `get ${own(node.name)}`;
  if (ts.isSetAccessorDeclaration(node)) return own(node.name) === null ? null : `set ${own(node.name)}`;
  if (ts.isFunctionExpression(node) && node.name !== undefined) return node.name.text;
  if (ts.isFunctionExpression(node) || ts.isArrowFunction(node)) {
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) && parent.initializer === node) return own(parent.name);
    if ((ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) && parent.initializer === node)
      return own(parent.name);
  }
  return null;
}

export function functionRecorder() {
  const functions: NonNullable<Project["functions"]>[number][] = [];
  let ids = new Map<ts.Node, string>();
  let seen = new Map<string, number>();
  return {
    functions,
    visit({ sf, path }: Pick<FileScope, "sf" | "path">, node: ts.Node): void {
      const name = nameOf(node);
      if (name === null) return;
      let holder: string | null = null;
      for (let parent = node.parent; parent !== undefined; parent = parent.parent) {
        const known = ids.get(parent);
        if (known !== undefined) {
          holder = known;
          break;
        }
      }
      const base = holder === null ? name : `${holder}.${name}`;
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      const id = count === 1 ? base : `${base}#${count}`;
      ids.set(node, id);
      const body =
        (ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isAccessor(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node)
          ? node.body
          : undefined) ?? node;
      const opens = sf.getLineAndCharacterOfPosition(body.getStart(sf)).line;
      const closes = sf.getLineAndCharacterOfPosition(body.getEnd()).line;
      functions.push({
        file: path,
        name,
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        id,
        holder,
        lines: closes - opens + 1,
        start: node.getStart(sf),
        end: node.getEnd(),
      });
    },
    end(): void {
      ids = new Map();
      seen = new Map();
    },
  };
}
