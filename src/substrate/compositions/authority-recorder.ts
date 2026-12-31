import ts from "typescript";
import type { CompilerFacts } from "../../core/primitives/compiler-facts.js";
import type { ProgramScope } from "../primitives/program-scope.js";
import type { BehaviourReading } from "./behaviour-reading.js";
import type { FileScope } from "./file-scope.js";
import { type NativeAuthority, type NativeReading, VALUE_STATICS } from "./native-reading.js";
import type { SyntaxReading } from "./syntax-reading.js";

type Project = CompilerFacts["projects"][number];

export function authorityRecorder(
  { checker, local, source }: ProgramScope,
  workerGlobals: ReadonlySet<string>,
  { globalName, rawAccess }: SyntaxReading,
  { nativeLibrary, hostValue, nativeMember, nativeAuthorityOf, nativeMemberAuthority }: NativeReading,
  { parameterFacts }: BehaviourReading,
) {
  const parameters = new Map<ts.ParameterDeclaration, Project["parameters"][number]>();
  const accesses: Project["accesses"][number][] = [];
  const globals: Project["globals"][number][] = [];
  const selectionOf = (node: ts.Expression): string | undefined => {
    let selected = node;
    while (ts.isPropertyAccessExpression(selected.parent) && selected.parent.expression === selected)
      selected = selected.parent;
    if (ts.isElementAccessExpression(selected.parent) && selected.parent.expression === selected) return undefined;
    const parts: string[] = [];
    let root = selected;
    while (ts.isPropertyAccessExpression(root)) {
      parts.unshift(root.name.text);
      root = root.expression;
    }
    if (!ts.isIdentifier(root) || parts.length === 0) return undefined;
    const declaration = checker.getSymbolAtLocation(root)?.declarations?.find((d) => d.getSourceFile().isDeclarationFile);
    return declaration === undefined ? undefined : [root.text, ...parts].join(".");
  };
  const recordParameter = (parameter: ts.ParameterDeclaration): void => {
    const sf = parameter.getSourceFile();
    const file = local(sf.fileName);
    if (sf.isDeclarationFile || !source.has(file)) return;
    parameters.set(parameter, {
      file,
      start: parameter.getStart(sf),
      name: parameter.name.getText(sf),
      ...parameterFacts(checker.getTypeAtLocation(parameter)),
    });
  };
  const windowRoot = (declaration: ts.Declaration): NativeAuthority => ({
    root: { file: local(declaration.getSourceFile().fileName), name: "Window" },
    bases: [],
    windowOnly: true,
  });
  const isStrictString = (type: ts.Type): boolean => {
    if ((type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) !== 0) return false;
    if (type.isUnion()) return type.types.length > 0 && type.types.every(isStrictString);
    return (type.flags & (ts.TypeFlags.String | ts.TypeFlags.StringLiteral | ts.TypeFlags.TemplateLiteral)) !== 0;
  };
  const hasRequiredStringTimeZone = (args: ts.NodeArray<ts.Expression> | undefined): boolean => {
    if (args === undefined || args.length < 2) return false;
    if (args.slice(0, 2).some(ts.isSpreadElement)) return false;
    const optionArg = args[1];
    if (optionArg === undefined) return false;
    const memberHasTimeZone = (type: ts.Type): boolean => {
      if (
        (type.flags &
          (ts.TypeFlags.Any |
            ts.TypeFlags.Unknown |
            ts.TypeFlags.Undefined |
            ts.TypeFlags.Null |
            ts.TypeFlags.Void |
            ts.TypeFlags.Never)) !==
        0
      )
        return false;
      const prop = type.getProperty("timeZone");
      if (prop === undefined || (prop.flags & ts.SymbolFlags.Optional) !== 0) return false;
      return isStrictString(checker.getTypeOfSymbolAtLocation(prop, optionArg));
    };
    const optType = checker.getTypeAtLocation(optionArg);
    return optType.isUnion()
      ? optType.types.length > 0 && optType.types.every(memberHasTimeZone)
      : memberHasTimeZone(optType);
  };
  const isDateTimeFormatConstructor = (expr: ts.Expression): boolean => {
    if (ts.isPropertyAccessExpression(expr) && globalName(expr.expression) === "Intl" && expr.name.text === "DateTimeFormat")
      return true;
    const type = checker.getTypeAtLocation(expr);
    const symbol = type.symbol ?? type.aliasSymbol;
    return (
      symbol?.name === "DateTimeFormatConstructor" &&
      (symbol.declarations?.some((decl) => decl.getSourceFile().isDeclarationFile) ?? false)
    );
  };
  const isDateTimezoneOffset = (expr: ts.PropertyAccessExpression): boolean => {
    if (expr.name.text !== "getTimezoneOffset") return false;
    const receiver = checker.getTypeAtLocation(expr.expression);
    const checkDate = (type: ts.Type): boolean =>
      type.symbol?.name === "Date" &&
      (type.symbol.declarations?.some((decl) => decl.getSourceFile().isDeclarationFile) ?? false);
    return receiver.isUnion() ? receiver.types.some(checkDate) : checkDate(receiver);
  };
  return {
    parameters,
    accesses,
    globals,
    visit({ sf, path, site }: FileScope, node: ts.Node, runtime: boolean): void {
      const access = (at: ts.Node, kind: "clock" | "randomness" | "dynamic"): void => {
        accesses.push({ file: path, start: at.getStart(sf), kind, site: site(at, kind) });
      };
      const native = (at: ts.Node, nativeAuthority: readonly NativeAuthority[]): void => {
        accesses.push({ file: path, start: at.getStart(sf), kind: "native", site: site(at, "native"), nativeAuthority });
      };
      if (
        ts.isFunctionDeclaration(node) &&
        node.name !== undefined &&
        node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
      )
        for (const parameter of node.parameters) recordParameter(parameter);
      if (
        (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
        ts.isVariableDeclaration(node.parent) &&
        ts.isVariableDeclarationList(node.parent.parent) &&
        ts.isVariableStatement(node.parent.parent.parent) &&
        node.parent.parent.parent.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
      )
        for (const parameter of node.parameters) recordParameter(parameter);
      if (ts.isCallExpression(node)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          const specifier = node.arguments[0];
          if (specifier === undefined || !ts.isStringLiteralLike(specifier)) access(node, "dynamic");
        }
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          globalName(node.expression.expression) === "Reflect" &&
          node.expression.name.text === "get" &&
          node.arguments[0] !== undefined &&
          globalName(node.arguments[0]) === "globalThis"
        )
          access(node, "dynamic");
        const raw = rawAccess(node.expression);
        if (raw !== null) access(node, raw);
        if (isDateTimeFormatConstructor(node.expression) && !hasRequiredStringTimeZone(node.arguments))
          access(node, "clock");
      }
      if (ts.isPropertyAccessExpression(node)) {
        const raw = runtime ? rawAccess(node) : null;
        if (raw !== null) access(node, raw);
        if (runtime && isDateTimezoneOffset(node)) access(node, "clock");
      }
      const isReactEventDataRead = (expr: ts.PropertyAccessExpression, member: ts.Symbol): boolean => {
        if (!/\.[jt]sx$/.test(sf.fileName) || nativeMember(member)) return false;
        const parent = expr.parent;
        if (
          (ts.isBinaryExpression(parent) &&
            parent.left === expr &&
            parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
            parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
          ((ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) &&
            (parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken))
        )
          return false;
        if (
          !ts.isPropertyAccessExpression(expr.expression) ||
          (expr.expression.name.text !== "target" && expr.expression.name.text !== "currentTarget")
        )
          return false;
        const eventType = checker.getTypeAtLocation(expr.expression.expression);
        const eventSymbol = eventType.aliasSymbol ?? eventType.symbol;
        return (
          eventSymbol?.declarations?.some((decl) =>
            /(?:^|\/)node_modules\/@types\/react\//.test(decl.getSourceFile().fileName),
          ) === true
        );
      };
      if (runtime && ts.isPropertyAccessExpression(node)) {
        const member = checker.getSymbolAtLocation(node.name);
        if (member !== undefined && !isReactEventDataRead(node, member)) {
          const receiver = checker.getTypeAtLocation(node.expression);
          const authority = nativeMemberAuthority(member, receiver, node);
          if (nativeMember(member) || authority.length > 0) native(node, authority);
        }
      } else if (runtime && ts.isElementAccessExpression(node)) {
        const key = checker.getTypeAtLocation(node.argumentExpression);
        if (key.isStringLiteral()) {
          const receiver = checker.getTypeAtLocation(node.expression);
          const member = receiver.getProperty(key.value);
          const authority = member === undefined ? [] : nativeMemberAuthority(member, receiver, node);
          if (member !== undefined && (nativeMember(member) || authority.length > 0)) native(node, authority);
        }
      }
      if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) {
        const raw = rawAccess(node.name);
        if (raw !== null) access(node, raw);
        const owner = node.parent.parent;
        const key = node.propertyName ?? node.name;
        if (
          runtime &&
          ts.isObjectBindingPattern(node.parent) &&
          ts.isVariableDeclaration(owner) &&
          owner.initializer !== undefined &&
          (ts.isIdentifier(key) || ts.isStringLiteralLike(key))
        ) {
          const receiver = checker.getTypeAtLocation(owner.initializer);
          const member = receiver.getProperty(key.text);
          const authority = member === undefined ? [] : nativeMemberAuthority(member, receiver, node);
          if (member !== undefined && (nativeMember(member) || authority.length > 0)) native(node, authority);
        }
      }
      if ((ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) && globalName(node.expression) === "globalThis")
        access(node, "dynamic");
      if (ts.isNewExpression(node)) {
        const name = globalName(node.expression);
        const kind =
          (name === "Date" && (node.arguments?.length ?? 0) === 0) ||
          (isDateTimeFormatConstructor(node.expression) && !hasRequiredStringTimeZone(node.arguments))
            ? "clock"
            : name === "Function"
              ? "dynamic"
              : null;
        if (kind !== null) access(node, kind);
      }
      if (
        ts.isElementAccessExpression(node) &&
        (node.expression.getText(sf) === "globalThis" ||
          ["Date", "Math", "Reflect"].includes(globalName(node.expression) ?? ""))
      )
        access(node, "dynamic");
      const nonGlobalIdentifier = (id: ts.Identifier): boolean =>
        (ts.isPropertyAccessExpression(id.parent) && id.parent.name === id) ||
        (ts.isPropertyAssignment(id.parent) && id.parent.name === id) ||
        (ts.isBindingElement(id.parent) && id.parent.propertyName === id) ||
        (ts.isJsxAttribute(id.parent) && id.parent.name === id) ||
        (ts.isJsxClosingElement(id.parent) && id.parent.tagName === id) ||
        ((ts.isJsxOpeningElement(id.parent) || ts.isJsxSelfClosingElement(id.parent)) &&
          id.parent.tagName === id &&
          /^[a-z]/.test(id.text));
      if (ts.isIdentifier(node)) {
        if (
          runtime &&
          !(ts.isVariableDeclaration(node.parent) && node.parent.name === node) &&
          rawAccess(node) === "dynamic"
        )
          access(node, "dynamic");
        if (!nonGlobalIdentifier(node)) {
          const symbol = checker.getSymbolAtLocation(node);
          const declaration = symbol?.declarations?.find((d) => d.getSourceFile().isDeclarationFile);
          if (declaration !== undefined) {
            const type = checker.getTypeAtLocation(node);
            const returned =
              ts.isFunctionDeclaration(declaration) && nativeLibrary(declaration)
                ? type
                    .getCallSignatures()
                    .flatMap((signature) => nativeAuthorityOf(checker.getReturnTypeOfSignature(signature)))
                : [];
            const reached =
              ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node ? node.parent.name.text : null;
            const windowAuthority =
              nativeLibrary(declaration) && !workerGlobals.has(node.text) ? [windowRoot(declaration)] : [];
            const selection = selectionOf(node);
            globals.push({
              file: path,
              name: node.text,
              start: node.getStart(sf),
              declarationFile: local(declaration.getSourceFile().fileName),
              runtime,
              ...(selection === undefined ? {} : { selection }),
              nativeAuthority: [
                ...new Map(
                  [...nativeAuthorityOf(type), ...returned, ...windowAuthority].map((authority) => [
                    `${authority.root.file}:${authority.root.name}`,
                    authority,
                  ]),
                ).values(),
              ],
              ...(hostValue(symbol) && (reached === null || reached === "prototype" || VALUE_STATICS.includes(reached))
                ? { value: true }
                : {}),
            });
          }
        }
      }
      if (ts.isPropertyAccessExpression(node)) {
        const symbol = checker.getSymbolAtLocation(node.name);
        const declaration = symbol?.declarations?.find((d) => d.getSourceFile().isDeclarationFile);
        if (declaration !== undefined) {
          const selection = selectionOf(node);
          globals.push({
            file: path,
            name: node.getText(sf),
            start: node.getStart(sf),
            declarationFile: local(declaration.getSourceFile().fileName),
            runtime,
            ...(selection === undefined ? {} : { selection }),
            ...(globalName(node.expression) === "globalThis" &&
            nativeLibrary(declaration) &&
            !workerGlobals.has(node.name.text)
              ? { nativeAuthority: [windowRoot(declaration)] }
              : {}),
          });
        }
      }
    },
  };
}
