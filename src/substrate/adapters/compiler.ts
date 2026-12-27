import * as nodeModule from "node:module";
import { dirname, join } from "node:path";
import ts from "typescript";
import type { CodeToken } from "../../core/primitives/code-token.js";
import type { FunctionSpan } from "../../core/primitives/function-span.js";

interface WorkerHost {
  readonly types: readonly string[];
  readonly globals: readonly string[];
}

export interface CompilerWorkspace {
  workerHost(): WorkerHost;
  parse(path: string): {
    readonly parsed: ts.ParsedCommandLine;
    readonly readError: ts.Diagnostic | undefined;
    readonly configs: readonly (readonly [string, string])[];
    readonly compiled: ReadonlyMap<string, ts.ResolutionMode>;
  };
  load(path: string): {
    readonly parsed: ts.ParsedCommandLine;
    readonly readError: ts.Diagnostic | undefined;
    readonly program: ts.Program;
    readonly configs: readonly (readonly [string, string])[];
  };
  resolve(
    specifier: string,
    containingFile: string,
    options: ts.CompilerOptions,
    mode?: ts.ResolutionMode,
  ): ts.ResolvedModuleFull | undefined;
  outermostFunctions(path: string, text: string): FunctionSpan[];
  code(path: string, text: string): CodeToken[];
  strip(text: string): string;
}

let lastScript: { readonly path: string; readonly text: string; readonly file: ts.SourceFile } | undefined;
function scriptOf(path: string, text: string): ts.SourceFile {
  if (lastScript?.path === path && lastScript.text === text) return lastScript.file;
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  lastScript = { path, text, file };
  return file;
}

let workerHostCache: { readonly text: string; readonly host: WorkerHost } | undefined;

const declarations = new Map<string, { readonly text: string; readonly file: ts.SourceFile }>();
function sourceOf(
  fileName: string,
  text: string,
  options: ts.ScriptTarget | ts.CreateSourceFileOptions,
): ts.SourceFile {
  if (!/\.d\.[mc]?ts$/.test(fileName)) return ts.createSourceFile(fileName, text, options);
  const key = `${fileName}\u0000${JSON.stringify(options)}`;
  const known = declarations.get(key);
  if (known !== undefined && known.text === text) return known.file;
  const file = ts.createSourceFile(fileName, text, options);
  declarations.set(key, { text, file });
  return file;
}

export const compilerWorkspace: CompilerWorkspace = {
  outermostFunctions(path, text) {
    const sf = scriptOf(path, text);
    const spans: FunctionSpan[] = [];
    const line = (offset: number): number => sf.getLineAndCharacterOfPosition(offset).line + 1;
    const visit = (node: ts.Node): void => {
      const body =
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isConstructorDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) ||
        ts.isSetAccessorDeclaration(node)
          ? node.body
          : undefined;
      if (body !== undefined) {
        spans.push({ body: [body.getStart(sf), body.getEnd()], lines: [line(node.getStart(sf)), line(node.getEnd())] });
        return;
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    return spans;
  },
  strip(text) {
    const warn = process.emitWarning;
    // platform: Node warns that stripTypeScriptTypes is experimental on its first call
    process.emitWarning = () => undefined;
    try {
      const strip: unknown = Reflect.get(nodeModule, "stripTypeScriptTypes");
      const stripped: unknown = typeof strip === "function" ? Reflect.apply(strip, nodeModule, [text, { mode: "strip" }]) : undefined;
      if (typeof stripped !== "string") throw new Error("Stripping types needs Node 22.18 or later.");
      return stripped;
    } finally {
      process.emitWarning = warn;
    }
  },
  code(path, text) {
    const sf = scriptOf(path, text);
    const pieces: CodeToken[] = [];
    let after = 0;
    let lastToken = 0;
    const piece = (from: number, to: number, comment: boolean): void => {
      pieces.push({ at: [from, to], text: text.slice(from, to), comment, line: /[\n\r\u2028\u2029]/.test(text.slice(lastToken, from)) });
      if (!comment) lastToken = to;
    };
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, sf.languageVariant);
    const trivia = (from: number, to: number): void => {
      if (to <= from) return;
      scanner.setText(text, from, to - from);
      for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
        if (kind === ts.SyntaxKind.WhitespaceTrivia || kind === ts.SyntaxKind.NewLineTrivia) continue;
        const comment = kind === ts.SyntaxKind.SingleLineCommentTrivia || kind === ts.SyntaxKind.MultiLineCommentTrivia;
        piece(scanner.getTokenStart(), scanner.getTokenEnd(), comment);
      }
    };
    const visit = (node: ts.Node): void => {
      if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
      if (ts.isJsxText(node) && node.containsOnlyTriviaWhiteSpaces) return;
      const children = node.getChildren(sf);
      if (children.length > 0) {
        children.forEach(visit);
        return;
      }
      const start = node.getStart(sf);
      trivia(after, start);
      if (node.getEnd() > start) piece(start, node.getEnd(), false);
      after = Math.max(after, node.getEnd());
    };
    visit(sf);
    trivia(after, text.length);
    return pieces;
  },
  workerHost() {
    const path = join(dirname(ts.getDefaultLibFilePath({})), "lib.webworker.d.ts");
    const text = ts.sys.readFile(path);
    if (text === undefined) throw new Error("The compiler's worker host declarations are missing.");
    if (workerHostCache?.text === text) return workerHostCache.host;
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
    const host: WorkerHost = {
      types: source.statements.flatMap((node) =>
        (ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) && node.name !== undefined
          ? [node.name.text]
          : []),
      globals: source.statements.flatMap((node) =>
        ts.isVariableStatement(node)
          ? node.declarationList.declarations.flatMap((item) =>
              ts.isIdentifier(item.name) ? [item.name.text] : [])
          : ts.isFunctionDeclaration(node) && node.name !== undefined ? [node.name.text] : []),
    };
    workerHostCache = { text, host };
    return host;
  },
  parse(path) {
    const configs: [string, string][] = [];
    const readConfig = (file: string): string | undefined => {
      const text = ts.sys.readFile(file);
      configs.push([file, text ?? ""]);
      return text;
    };
    const read = ts.readConfigFile(path, readConfig);
    const parsed = ts.parseJsonConfigFileContent(read.config ?? {}, { ...ts.sys, readFile: readConfig }, dirname(path), undefined, path);
    const compiled = new Map<string, ts.ResolutionMode>();
    for (const fileName of parsed.fileNames) {
      if (/\.d\.[mc]?ts$/.test(fileName)) continue;
      compiled.set(fileName, ts.getImpliedNodeFormatForFile(fileName, undefined, ts.sys, parsed.options));
    }
    return { parsed, readError: read.error, configs, compiled };
  },
  load(path) {
    const { parsed, readError, configs } = compilerWorkspace.parse(path);
    const host = {
      ...ts.createCompilerHost(parsed.options),
      getSourceFile: (
        fileName: string,
        languageVersionOrOptions: ts.ScriptTarget | ts.CreateSourceFileOptions,
        onError?: (message: string) => void,
      ) => {
        let source: string | undefined;
        try {
          source = ts.sys.readFile(fileName);
        } catch (error) {
          onError?.(error instanceof Error ? error.message : String(error));
          source = "";
        }
        return source === undefined ? undefined : sourceOf(fileName, source, languageVersionOrOptions);
      },
      useSourceOfProjectReferenceRedirect: () => true,
    };
    const program = ts.createProgram({
      rootNames: parsed.fileNames,
      options: parsed.options,
      host,
      ...(parsed.projectReferences === undefined ? {} : { projectReferences: parsed.projectReferences }),
    });
    return { parsed, readError, program, configs };
  },
  resolve: (specifier, containingFile, options, mode) =>
    ts.resolveModuleName(specifier, containingFile, options, ts.sys, undefined, undefined, mode)
      .resolvedModule,
};
