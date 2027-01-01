import { basename, dirname, join, posix, resolve } from "node:path";
import ts from "typescript";
import type { CompilerFacts, ExportReachFact, ParameterConstantFact } from "../../core/primitives/compiler-facts.js";
import type { KitConfig } from "../../core/primitives/default-config.js";
import type { FileFacts, StoredProof, StoredReach } from "../../core/primitives/file-facts.js";
import type { SourceSize } from "../../core/primitives/file.js";
import { digest, factsKey, importClosures, projectKey } from "../../core/readings/fact-keys.js";
import { ignoredImport } from "../../core/readings/ignored-import.js";
import { withRoot, withoutRoot } from "../../core/readings/root-token.js";
import { compilerWorkspace } from "../adapters/compiler.js";
import { authorityRecorder } from "./authority-recorder.js";
import { behaviourReading } from "./behaviour-reading.js";
import { cohesionRecorder } from "./cohesion-recorder.js";
import { contractReading } from "./contract-reading.js";
import { contractRecorder } from "./contract-recorder.js";
import { escapeRecorder } from "./escape-recorder.js";
import { exportReachRecorder } from "./export-reach-recorder.js";
import { factWalk } from "./fact-walk.js";
import { functionRecorder } from "./function-recorder.js";
import { importRecorder } from "./import-recorder.js";
import { nativeReading } from "./native-reading.js";
import { propertyRecorder } from "./property-recorder.js";
import { sourceSize } from "./source-size.js";
import { syntaxReading } from "./syntax-reading.js";
import { termRecorder } from "./term-recorder.js";
import { testReach } from "./test-reach.js";
import { heldKey, holding } from "../../core/readings/verdict-reuse.js";

type Project = CompilerFacts["projects"][number];
type Diagnostic = Project["diagnostics"][number];

export interface Scope {
  readonly directory: string;
  readonly file: string;
  readonly options: ts.CompilerOptions;
  readonly compiled: ReadonlyMap<string, ts.ResolutionMode>;
  readonly sizes: ReadonlyMap<string, SourceSize>;
}

export interface AppContext {
  readonly appRoot: string;
  readonly config: KitConfig;
  readonly engine: string;
  readonly source: ReadonlySet<string>;
  readonly tests: ReadonlySet<string>;
  readonly escaped?: ReadonlySet<string>;
  readonly sources: ReadonlyMap<string, string>;
  readonly known: ReadonlySet<string>;
  readonly digests: ReadonlyMap<string, string>;
  readonly ignored: (path: string) => boolean;
  readonly local: (file: string) => string;
  readonly workerTypes: ReadonlySet<string>;
  readonly workerGlobals: ReadonlySet<string>;
  readonly specifiers?: ReadonlyMap<string, readonly { readonly specifier: string; readonly dynamic: boolean }[]>;
}

export interface FactReuse {
  read(kind: string, key: string): string | undefined;
  write(kind: string, key: string, text: string): void;
  entries(kind: string): readonly string[];
}

export interface ProjectRead {
  readonly project: Project;
  readonly scope: Scope;
  readonly files: { readonly reused: number; readonly computed: number };
  readonly proofs: { readonly reused: number; readonly computed: number };
}

const declarationDigests = new WeakMap<ts.SourceFile, string>();
const textDigest = (sf: ts.SourceFile): string => {
  const known = declarationDigests.get(sf);
  if (known !== undefined) return known;
  const value = digest(sf.text);
  declarationDigests.set(sf, value);
  return value;
};

const category = (diagnostic: ts.Diagnostic): Diagnostic["category"] =>
  diagnostic.category === ts.DiagnosticCategory.Error
    ? "error"
    : diagnostic.category === ts.DiagnosticCategory.Warning
      ? "warning"
      : diagnostic.category === ts.DiagnosticCategory.Suggestion
        ? "suggestion"
        : "message";

function specifiersOf(sf: ts.SourceFile): ts.StringLiteralLike[] {
  const found: ts.StringLiteralLike[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined) {
      if (ts.isStringLiteralLike(node.moduleSpecifier)) found.push(node.moduleSpecifier);
    } else if (ts.isExternalModuleReference(node) && ts.isStringLiteralLike(node.expression)) found.push(node.expression);
    else if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const [first] = node.arguments;
      const loads =
        node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require");
      if (loads && first !== undefined && ts.isStringLiteralLike(first)) found.push(first);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal))
      found.push(node.argument.literal);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function outlineOf(sf: ts.SourceFile): string {
  const cuts: (readonly [number, number])[] = [];
  const visit = (node: ts.Node): void => {
    const typed =
      ((ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isGetAccessorDeclaration(node)) &&
        node.type !== undefined) ||
      ts.isSetAccessorDeclaration(node);
    if (typed && node.body !== undefined) {
      cuts.push([node.body.getStart(sf), node.body.getEnd()]);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  let outline = "";
  let at = 0;
  for (const [start, end] of cuts) {
    outline += `${sf.text.slice(at, start)}{}`;
    at = end;
  }
  return digest(outline + sf.text.slice(at));
}

const declaresGlobals = (sf: ts.SourceFile): boolean =>
  !ts.isExternalModule(sf) ||
  sf.statements.some(
    (statement) =>
      ts.isModuleDeclaration(statement) &&
      ((statement.flags & ts.NodeFlags.GlobalAugmentation) !== 0 || ts.isStringLiteral(statement.name)),
  );

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byIdentity = (a: { readonly file: string; readonly name: string }, b: { readonly file: string; readonly name: string }): number =>
  byText(a.file, b.file) || byText(a.name, b.name);
const byExportReach = (a: ExportReachFact, b: ExportReachFact): number =>
  byText(a.file, b.file) ||
  byText(a.holder, b.holder) ||
  byText(a.targetFile, b.targetFile) ||
  byText(a.targetExport, b.targetExport) ||
  byText(a.property ?? "", b.property ?? "");

function canonical(facts: FileFacts): FileFacts {
  return {
    ...facts,
    parameters: facts.parameters.map((parameter) => ({ ...parameter, types: [...parameter.types].sort(byIdentity) })),
    contracts: facts.contracts.map((contract) => ({
      ...contract,
      operations: [...contract.operations].sort(byText),
      ...(contract.ports === undefined ? {} : { ports: [...contract.ports].sort(byIdentity) }),
    })),
    constructions: facts.constructions.map((construction) => ({ ...construction, types: [...construction.types].sort(byIdentity) })),
    termTypes: facts.termTypes.map((type) => ({
      ...type,
      properties: [...type.properties]
        .map((property) => ({ ...property, types: [...property.types].sort(byIdentity) }))
        .sort((a, b) => byText(a.name, b.name)),
    })),
    ...(facts.exportTypeFields === undefined
      ? {}
      : {
          exportTypeFields: [...facts.exportTypeFields].sort(
            (a, b) =>
              byText(a.file, b.file) ||
              byText(a.export, b.export) ||
              byText(a.type, b.type) ||
              byText(a.field, b.field),
          ),
        }),
    ...(facts.internalNodes === undefined
      ? {}
      : {
          internalNodes: [...facts.internalNodes].sort(
            (a, b) => byText(a.file, b.file) || byText(a.name, b.name),
          ),
        }),
    ...(facts.exportReach === undefined ? {} : { exportReach: [...facts.exportReach].sort(byExportReach) }),
    ...(facts.portTypes === undefined ? {} : { portTypes: [...facts.portTypes].sort(byIdentity) }),
    ...(facts.parameterConstants === undefined
      ? {}
      : {
          parameterConstants: [...facts.parameterConstants].sort(
            (a, b) => byText(a.file, b.file) || byText(a.name, b.name) || a.value - b.value,
          ),
        }),
    ...(facts.forwardingExports === undefined
      ? {}
      : {
          forwardingExports: [...facts.forwardingExports].sort(
            (a, b) =>
              byText(a.file, b.file) ||
              byText(a.name, b.name) ||
              byText(a.targetFile, b.targetFile) ||
              byText(a.targetExport, b.targetExport) ||
              byText(a.kind, b.kind),
          ),
        }),
    ...(facts.protocolTags === undefined
      ? {}
      : {
          protocolTags: [...facts.protocolTags].sort(
            (a, b) => byText(a.file, b.file) || byText(a.kind, b.kind) || byText(a.prefix, b.prefix),
          ),
        }),
    ...(facts.unparsedEdges === undefined
      ? {}
      : {
          unparsedEdges: [...facts.unparsedEdges].sort(
            (a, b) =>
              byText(a.file, b.file) ||
              byText(a.export, b.export) ||
              byText(a.position, b.position) ||
              byText(a.detail, b.detail),
          ),
        }),
    ...(facts.taggedBagTypes === undefined
      ? {}
      : {
          taggedBagTypes: [...facts.taggedBagTypes].sort(
            (a, b) => byText(a.file, b.file) || byText(a.name, b.name),
          ),
        }),
    ...(facts.taggedFieldAccesses === undefined
      ? {}
      : {
          taggedFieldAccesses: [...facts.taggedFieldAccesses].sort(
            (a, b) =>
              byText(a.file, b.file) ||
              byText(a.type, b.type) ||
              byText(a.field, b.field) ||
              byText(a.narrowedTags === null ? "" : a.narrowedTags.join(","), b.narrowedTags === null ? "" : b.narrowedTags.join(",")),
          ),
        }),
    ...(facts.helperFingerprints === undefined
      ? {}
      : {
          helperFingerprints: [...facts.helperFingerprints].sort(
            (a, b) => byText(a.file, b.file) || byText(a.name, b.name) || byText(a.fingerprint, b.fingerprint),
          ),
        }),
  };
}

function compareDiagnostics(a: Diagnostic, b: Diagnostic): number {
  const order: readonly (readonly [string | number | null, string | number | null])[] = [
    [a.file, b.file],
    [a.start, b.start],
    [a.length, b.length],
    [a.code, b.code],
    [a.message, b.message],
  ];
  for (const [x, y] of order) {
    if (x === y) continue;
    if (x === null) return -1;
    if (y === null) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function projectFacts(context: AppContext, file: string, reuse?: FactReuse, syntaxOnly?: "imports" | "functions"): ProjectRead {
  const { appRoot, config, source, tests, local, ignored } = context;
  const absolute = join(appRoot, file);
  if (syntaxOnly !== undefined) {
    const { parsed, compiled: initial } = compilerWorkspace.parse(absolute);
    const compiled = new Map<string, ts.ResolutionMode>(initial);
    const queue = [...compiled.keys()];
    for (let at = 0; at < queue.length; at++) {
      const containing = queue[at];
      if (containing === undefined) continue;
      const found = context.specifiers?.get(local(containing));
      if (found === undefined) continue;
      const mode = compiled.get(containing);
      for (const { specifier, dynamic } of found) {
        const resolved = compilerWorkspace.resolve(specifier, containing, parsed.options, dynamic ? ts.ModuleKind.ESNext : mode);
        if (resolved === undefined || /\.d\.[mc]?ts$/.test(resolved.resolvedFileName)) continue;
        const target = local(resolved.resolvedFileName);
        if (target.startsWith("../") || ignored(target) || !context.known.has(target)) continue;
        if (!compiled.has(resolved.resolvedFileName)) {
          compiled.set(resolved.resolvedFileName, mode);
          queue.push(resolved.resolvedFileName);
        }
      }
    }
    const functions: NonNullable<Project["functions"]>[number][] = [];
    if (syntaxOnly === "functions") {
      const recorder = functionRecorder();
      for (const fileName of compiled.keys()) {
        const path = local(fileName);
        if (!source.has(path)) continue;
        const text = context.sources.get(path);
        if (text === undefined) continue;
        const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
        const stack: ts.Node[] = [sf];
        while (stack.length > 0) {
          const node = stack.pop();
          if (node === undefined) continue;
          recorder.visit({ sf, path }, node);
          const children: ts.Node[] = [];
          ts.forEachChild(node, (child) => {
            children.push(child);
          });
          for (let index = children.length - 1; index >= 0; index--) {
            const child = children[index];
            if (child !== undefined) stack.push(child);
          }
        }
        recorder.end();
      }
      functions.push(...recorder.functions);
    }
    return {
      project: {
        file,
        zone: null,
        settings: { lib: [], types: null, strict: false, noImplicitAny: false, strictNullChecks: false, isolatedDeclarations: false },
        files: [...compiled.keys()].map(local),
        ambientFiles: [],
        diagnostics: [],
        imports: [],
        exports: [],
        globals: [],
        escapes: [],
        parameters: [],
        contracts: [],
        accesses: [],
        constructions: [],
        proofs: [],
        termFacts: { sources: [], types: [] },
        functions,
      },
      scope: { directory: posix.dirname(file), file, options: parsed.options, compiled, sizes: new Map() },
      files: { reused: 0, computed: 0 },
      proofs: { reused: 0, computed: 0 },
    };
  }
  const { parsed, readError, program, configs } = compilerWorkspace.load(absolute);
  const checker = program.getTypeChecker();
  const programFiles = program.getSourceFiles();
  const own = programFiles.filter((sf) => !sf.isDeclarationFile);
  const compiled = new Map<string, ts.ResolutionMode>();
  for (const sf of own) compiled.set(sf.fileName, sf.impliedNodeFormat);

  const digests = new Map(context.digests);
  for (const sf of own) if (!digests.has(local(sf.fileName))) digests.set(local(sf.fileName), digest(sf.text));
  const edges = new Map<string, string[]>();
  for (const sf of own) {
    const targets = new Set<string>();
    for (const specifier of specifiersOf(sf))
      for (const declaration of checker.getSymbolAtLocation(specifier)?.declarations ?? [])
        if (ts.isSourceFile(declaration) && !declaration.isDeclarationFile) targets.add(local(declaration.fileName));
    for (const reference of sf.referencedFiles) {
      const named = resolve(dirname(sf.fileName), reference.fileName);
      const target = [named, `${named}.ts`, `${named}.tsx`, `${named}.d.ts`].map((path) => program.getSourceFile(path)).find((each) => each !== undefined);
      if (target !== undefined && !target.isDeclarationFile) targets.add(local(target.fileName));
    }
    edges.set(local(sf.fileName), [...targets]);
  }
  const walked = programFiles.filter((sf) => source.has(local(sf.fileName)));
  const proofFiles = own.filter((sf) => tests.has(local(sf.fileName)));
  const closures = importClosures(
    [...new Set([...own, ...walked].map((sf) => local(sf.fileName)))],
    edges,
  );
  const adapterFiles = (config.adapters ?? []).flatMap((adapter) =>
    [...closures.keys()].filter((path) => path === adapter.module || path.replace(/\.[^./]+$/, "") === adapter.module),
  );
  const portSet = new Set(config.proofs?.ports ?? []);
  const extracted = {
    srcRoot: config.srcRoot,
    layerNames: config.layerNames,
    adapters: config.adapters,
    ignore: config.ignore,
    escapes: config.escapes,
    ...(config.proofs?.ports === undefined ? {} : { ports: config.proofs.ports }),
    ...(config.proofs?.parameters === true ? { parameters: "all-layers" } : {}),
  };
  const project = projectKey({
    engine: context.engine,
    typescript: ts.version,
    config: extracted,
    options: withoutRoot(JSON.stringify(parsed.options), appRoot),
    declarations: programFiles.filter((sf) => sf.isDeclarationFile).map((sf) => [local(sf.fileName), textDigest(sf)]),
    globals: own.filter(declaresGlobals).map((sf) => [local(sf.fileName), digests.get(local(sf.fileName)) ?? ""]),
    adapters: [...new Set(adapterFiles)].map((path) => [path, digests.get(path) ?? ""]),
  });
  const roles = new Map<string, string>();
  for (const path of closures.keys()) roles.set(path, source.has(path) ? "source" : tests.has(path) ? "test" : "other");
  const outlines = new Map<string, string>();
  for (const sf of own) outlines.set(local(sf.fileName), outlineOf(sf));
  const keyOf = (path: string): string => factsKey(project, path, closures.get(path) ?? [path], digests, outlines, roles);
  const reachesOf = (path: string): string => `reaches/${digest(`reach-uses\u0000${keyOf(path)}`)}`;

  const stored = <T>(kind: string, key: string): T | undefined => {
    const text = reuse?.read(kind, key);
    if (text === undefined) return undefined;
    try {
      const value: T = JSON.parse(withRoot(text, appRoot));
      return value;
    } catch {
      return undefined;
    }
  };
  const fileKeys = new Map(own.concat(walked.filter((sf) => sf.isDeclarationFile)).map((sf) => [local(sf.fileName), keyOf(local(sf.fileName))]));
  const facts = new Map<string, FileFacts>();
  for (const [path, key] of fileKeys) {
    const found = stored<FileFacts>("facts", key);
    if (found !== undefined) facts.set(path, found);
  }
  const proofs = new Map<string, StoredProof>();
  for (const sf of proofFiles) {
    const kept = (reuse?.entries(reachesOf(local(sf.fileName))) ?? []).flatMap((text) => {
      try {
        const value: StoredReach = JSON.parse(withRoot(text, appRoot));
        return [value];
      } catch {
        return [];
      }
    });
    const found = holding(kept, digests);
    if (found !== undefined) proofs.set(local(sf.fileName), found.proof);
  }
  const wideKey = digest(
    JSON.stringify([project, configs.map(([path, text]) => [local(path), digest(text)]), parsed.fileNames.map(local).sort()]),
  );
  const projectWide = stored<{ readonly diagnostics: Diagnostic[] }>("project", wideKey);

  const toDiagnostic = (diagnostic: ts.Diagnostic): Diagnostic => ({
    file: diagnostic.file === undefined ? null : local(diagnostic.file.fileName),
    code: diagnostic.code,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
    start: diagnostic.start ?? null,
    length: diagnostic.length ?? null,
    category: category(diagnostic),
  });
  const ambientTargets = new Map<string, { readonly declarationTarget: string }>(
    checker.getAmbientModules().flatMap((symbol) => {
      const homes = [...new Set((symbol.declarations ?? []).map((node) => local(node.getSourceFile().fileName)))];
      return homes.length === 1 && homes[0] !== undefined ? [[symbol.name, { declarationTarget: homes[0] }] as const] : [];
    }),
  );
  const importTarget = (specifier: string, containingFile: string): string | null => {
    const resolved = compilerWorkspace.resolve(specifier, containingFile, parsed.options);
    if (resolved === undefined) return null;
    const target = local(resolved.resolvedFileName);
    if (ignored(target)) throw ignoredImport(local(containingFile), target);
    return target;
  };

  const dirty = new Set([...fileKeys.keys()].filter((path) => !facts.has(path)));
  const computedFiles = dirty.size;
  if (dirty.size > 0) {
    const scope = { appRoot, config, program, checker, local, source, workerTypes: context.workerTypes };
    const syntax = syntaxReading(scope);
    const natives = nativeReading(scope);
    const contractTypes = contractReading(scope);
    const behaviour = behaviourReading(scope, natives, contractTypes);
    const importFacts = importRecorder(scope, importTarget, ambientTargets, syntax, contractTypes, behaviour);
    const authorityFacts = authorityRecorder(scope, context.workerGlobals, syntax, natives, behaviour);
    const contractFacts = contractRecorder(scope, natives, contractTypes, behaviour);
    const escapeFacts = escapeRecorder(scope);
    const termFacts = termRecorder(scope, syntax);
    const functionFacts = functionRecorder();
    const authorityPositions = (p: string): readonly number[] => [
      ...authorityFacts.accesses.filter((a) => a.file === p).map((a) => a.start),
      ...authorityFacts.globals.filter((g) => g.file === p && g.runtime).map((g) => g.start),
    ];
    const cohesionFacts = cohesionRecorder(scope, importTarget, authorityPositions);
    const exportReachFacts = exportReachRecorder(scope, importTarget);
    const propertyFacts = propertyRecorder();
    factWalk(scope, [escapeFacts, importFacts, contractFacts, authorityFacts, termFacts, functionFacts, cohesionFacts, exportReachFacts], dirty);
    const testOnly = new Set([...(context.escaped ?? [])].filter((path) => !source.has(path)));
    if (testOnly.size > 0) factWalk({ ...scope, source: testOnly }, [escapeFacts], dirty);
    if (tests.size > 0) factWalk({ ...scope, source: tests }, [propertyFacts], dirty);
    const trivialParameters = new Set([0, 1, -1, 2]);
    const collectParameterConstants = (entrySf: ts.SourceFile, file: string): ParameterConstantFact[] => {
      const out: ParameterConstantFact[] = [];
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
      const collectNumeric = (prefix: string, expr: ts.Expression): void => {
        const node = unwrap(expr);
        const scalar = numericValue(node);
        if (scalar !== undefined) {
          if (!trivialParameters.has(scalar)) out.push({ file, name: prefix, value: scalar });
          return;
        }
        if (ts.isArrayLiteralExpression(node)) {
          node.elements.forEach((element, index) => {
            if (!ts.isSpreadElement(element) && !ts.isOmittedExpression(element))
              collectNumeric(`${prefix}[${index}]`, element);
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
            if (key !== undefined) collectNumeric(`${prefix}.${key}`, prop.initializer);
          }
        }
      };
      for (const statement of entrySf.statements) {
        if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const) !== 0) {
          for (const declaration of statement.declarationList.declarations) {
            if (ts.isIdentifier(declaration.name) && declaration.initializer !== undefined)
              collectNumeric(declaration.name.text, declaration.initializer);
          }
        }
      }
      return out;
    };
    const collectPortTypes = (entrySf: ts.SourceFile): { readonly file: string; readonly name: string }[] => {
      const moduleSymbol = checker.getSymbolAtLocation(entrySf);
      if (moduleSymbol === undefined) return [];
      const found = new Map<string, { readonly file: string; readonly name: string }>();
      const visitedTypes = new Set<ts.Type>();
      const visitedSymbols = new Set<ts.Symbol>();
      const visitedNodes = new Set<ts.Node>();

      const isProjectFile = (file: ts.SourceFile): boolean => {
        if (file.isDeclarationFile) return false;
        const rel = local(file.fileName);
        return !rel.startsWith("../") && !rel.includes("node_modules/");
      };
      const isTypeRef = (type: ts.Type): type is ts.TypeReference =>
        "objectFlags" in type &&
        typeof type.objectFlags === "number" &&
        (type.objectFlags & ts.ObjectFlags.Reference) !== 0;
      const isIndexType = (type: ts.Type): type is ts.IndexType =>
        (type.flags & ts.TypeFlags.Index) !== 0 && "type" in type;
      const isIndexedAccess = (type: ts.Type): type is ts.IndexedAccessType =>
        (type.flags & ts.TypeFlags.IndexedAccess) !== 0 && "objectType" in type && "indexType" in type;
      const isConditional = (type: ts.Type): type is ts.ConditionalType =>
        (type.flags & ts.TypeFlags.Conditional) !== 0 && "checkType" in type && "extendsType" in type;
      const isMappedOrAnonymous = (type: ts.Type): boolean =>
        "objectFlags" in type &&
        typeof type.objectFlags === "number" &&
        (type.objectFlags & (ts.ObjectFlags.Mapped | ts.ObjectFlags.Anonymous)) !== 0;

      const recordDeclaration = (decl: ts.Declaration): void => {
        const target = ts.isEnumMember(decl) && ts.isEnumDeclaration(decl.parent) ? decl.parent : decl;
        if (!ts.isInterfaceDeclaration(target) && !ts.isTypeAliasDeclaration(target) && !ts.isEnumDeclaration(target)) return;
        const declSf = target.getSourceFile();
        if (!isProjectFile(declSf)) return;
        const rel = local(declSf.fileName);
        const name = target.name.text;
        found.set(`${rel}\u0000${name}`, { file: rel, name });
      };

      const visitTypeNode = (node: ts.Node | undefined): void => {
        if (node === undefined || visitedNodes.has(node)) return;
        visitedNodes.add(node);
        if (ts.isTypeReferenceNode(node)) {
          const sym = checker.getSymbolAtLocation(node.typeName);
          if (sym !== undefined) visitSymbol(sym, node);
        } else if (ts.isExpressionWithTypeArguments(node)) {
          const sym = checker.getSymbolAtLocation(node.expression);
          if (sym !== undefined) visitSymbol(sym, node);
        } else if (ts.isTypeQueryNode(node)) {
          const sym = checker.getSymbolAtLocation(node.exprName);
          if (sym !== undefined) visitSymbol(sym, node);
        } else if (ts.isImportTypeNode(node)) {
          visitType(checker.getTypeFromTypeNode(node), node);
        }
        ts.forEachChild(node, visitTypeNode);
      };

      const visitSignatureAst = (decl: ts.Declaration): void => {
        if (ts.isInterfaceDeclaration(decl) || ts.isTypeAliasDeclaration(decl)) {
          visitTypeNode(decl);
          return;
        }
        if (visitedNodes.has(decl)) return;
        visitedNodes.add(decl);
        if (ts.isFunctionLike(decl)) {
          for (const tp of decl.typeParameters ?? []) visitTypeNode(tp);
          for (const param of decl.parameters) visitTypeNode(param.type);
          visitTypeNode(decl.type);
          return;
        }
        if (
          ts.isVariableDeclaration(decl) ||
          ts.isPropertySignature(decl) ||
          ts.isPropertyDeclaration(decl) ||
          ts.isParameter(decl)
        ) {
          visitTypeNode(decl.type);
          return;
        }
        if (ts.isClassDeclaration(decl)) {
          for (const tp of decl.typeParameters ?? []) visitTypeNode(tp);
          for (const clause of decl.heritageClauses ?? []) visitTypeNode(clause);
          for (const member of decl.members) {
            const mods = ts.canHaveModifiers(member) ? ts.getModifiers(member) : undefined;
            const hidden =
              mods?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.ProtectedKeyword) ?? false;
            if (!hidden) visitSignatureAst(member);
          }
        }
      };

      const visitSymbol = (rawSymbol: ts.Symbol, location?: ts.Node): void => {
        const symbol =
          (rawSymbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(rawSymbol) : rawSymbol;
        if (symbol.flags === 0 || visitedSymbols.has(symbol)) return;
        visitedSymbols.add(symbol);
        const decls = symbol.declarations ?? [];
        for (const decl of decls) {
          recordDeclaration(decl);
          if (isProjectFile(decl.getSourceFile())) visitSignatureAst(decl);
        }
        if ((symbol.flags & ts.SymbolFlags.Module) !== 0) {
          for (const member of checker.getExportsOfModule(symbol)) visitSymbol(member, location);
        }
        const isTypeDecl = decls.some(
          (d) =>
            ts.isInterfaceDeclaration(d) ||
            ts.isTypeAliasDeclaration(d) ||
            ts.isEnumDeclaration(d) ||
            ts.isClassDeclaration(d),
        );
        if (isTypeDecl) visitType(checker.getDeclaredTypeOfSymbol(symbol), decls[0] ?? location);
        const anchor = symbol.valueDeclaration ?? decls[0] ?? location;
        if (anchor !== undefined && (symbol.flags & (ts.SymbolFlags.Value | ts.SymbolFlags.Property | ts.SymbolFlags.Method)) !== 0) {
          visitType(checker.getTypeOfSymbolAtLocation(symbol, anchor), anchor);
        }
      };

      const visitType = (type: ts.Type | undefined, location?: ts.Node): void => {
        if (type === undefined || visitedTypes.has(type)) return;
        visitedTypes.add(type);
        if (type.aliasSymbol !== undefined) visitSymbol(type.aliasSymbol, location);
        for (const arg of type.aliasTypeArguments ?? []) visitType(arg, location);
        const symbolDecls = type.symbol?.declarations ?? [];
        if (type.symbol !== undefined) {
          for (const decl of symbolDecls) recordDeclaration(decl);
          if (symbolDecls.some((d) => isProjectFile(d.getSourceFile()))) visitSymbol(type.symbol, location);
        }
        if (type.isUnionOrIntersection()) {
          for (const member of type.types) visitType(member, location);
        }
        if (isTypeRef(type)) {
          for (const arg of checker.getTypeArguments(type)) visitType(arg, location);
        }
        if (isIndexType(type)) visitType(type.type, location);
        if (isIndexedAccess(type)) {
          visitType(type.objectType, location);
          visitType(type.indexType, location);
        }
        if (isConditional(type)) {
          visitType(type.checkType, location);
          visitType(type.extendsType, location);
          visitType(type.resolvedTrueType, location);
          visitType(type.resolvedFalseType, location);
        }
        if ((type.flags & ts.TypeFlags.TypeParameter) !== 0) {
          visitType(checker.getBaseConstraintOfType(type), location);
          const paramDecl = type.symbol?.declarations?.[0];
          if (paramDecl !== undefined && ts.isTypeParameterDeclaration(paramDecl) && paramDecl.default !== undefined) {
            visitType(checker.getTypeFromTypeNode(paramDecl.default), paramDecl.default);
          }
        }
        const isExternalLib =
          symbolDecls.length > 0 &&
          !isMappedOrAnonymous(type) &&
          symbolDecls.every((d) => !isProjectFile(d.getSourceFile()) && !ts.isMappedTypeNode(d) && !ts.isTypeLiteralNode(d));
        if (isExternalLib) return;
        for (const base of type.getBaseTypes() ?? []) visitType(base, location);
        for (const prop of checker.getPropertiesOfType(type)) {
          const decl = prop.valueDeclaration ?? prop.declarations?.[0];
          if (decl !== undefined && isProjectFile(decl.getSourceFile())) visitSignatureAst(decl);
          const propLoc = decl ?? location;
          if (propLoc !== undefined) visitType(checker.getTypeOfSymbolAtLocation(prop, propLoc), propLoc);
        }
        for (const sig of [
          ...checker.getSignaturesOfType(type, ts.SignatureKind.Call),
          ...checker.getSignaturesOfType(type, ts.SignatureKind.Construct),
        ]) {
          for (const tp of sig.getTypeParameters() ?? []) visitType(tp, location);
          for (const param of sig.getParameters()) {
            const decl = param.valueDeclaration ?? param.declarations?.[0];
            if (decl !== undefined && isProjectFile(decl.getSourceFile())) visitSignatureAst(decl);
            const paramLoc = decl ?? location;
            if (paramLoc !== undefined) visitType(checker.getTypeOfSymbolAtLocation(param, paramLoc), paramLoc);
          }
          visitType(checker.getReturnTypeOfSignature(sig), location);
        }
        for (const info of checker.getIndexInfosOfType(type)) {
          visitType(info.keyType, location);
          visitType(info.type, location);
        }
      };

      for (const exported of checker.getExportsOfModule(moduleSymbol)) visitSymbol(exported, entrySf);
      return [...found.values()].sort(byIdentity);
    };
    const of = <T extends { readonly file: string }>(entries: Iterable<T>, path: string): T[] =>
      [...entries].filter((entry) => entry.file === path);
    for (const path of dirty) {
      const sf = program.getSourceFile(join(appRoot, path));
      const text = context.sources.get(path);
      const read: FileFacts = canonical({
        diagnostics:
          sf === undefined || sf.isDeclarationFile
            ? []
            : [
                ...program.getSyntacticDiagnostics(sf),
                ...program.getSemanticDiagnostics(sf),
                ...program.getDeclarationDiagnostics(sf),
              ].map(toDiagnostic),
        imports: of(importFacts.imports, path),
        exports: of(importFacts.exports, path),
        globals: of(authorityFacts.globals, path),
        escapes: of(escapeFacts.escapes, path),
        parameters: of(authorityFacts.parameters.values(), path),
        contracts: of(contractFacts.contracts, path),
        accesses: of(authorityFacts.accesses, path),
        constructions: of(contractFacts.constructions, path),
        termSources: of(termFacts.sources, path),
        termTypes: of(termFacts.types, path),
        functions: of(functionFacts.functions, path),
        moduleLinks: of(cohesionFacts.moduleLinks, path),
        exportTypes: of(cohesionFacts.exportTypes, path),
        exportTypeFields: of(cohesionFacts.exportTypeFields, path),
        internalNodes: of(cohesionFacts.internalNodes, path),
        exportReach: of(exportReachFacts.exportReach, path),
        forwardingExports: of(cohesionFacts.forwardingExports, path),
        protocolTags: of(cohesionFacts.protocolTags, path),
        unparsedEdges: of(cohesionFacts.unparsedEdges, path),
        taggedBagTypes: of(cohesionFacts.taggedBagTypes, path),
        taggedFieldAccesses: of(cohesionFacts.taggedFieldAccesses, path),
        helperFingerprints: of(cohesionFacts.helperFingerprints, path),
        propertyTests: of(propertyFacts.propertyTests, path),
        ...(portSet.has(path) && sf !== undefined && !sf.isDeclarationFile ? { portTypes: collectPortTypes(sf) } : {}),
        ...(config.proofs?.parameters === true && sf !== undefined ? { parameterConstants: collectParameterConstants(sf, path) } : {}),
        size: text === undefined ? null : sourceSize(path, text, program, appRoot, context.known),
      });
      facts.set(path, read);
      reuse?.write("facts", fileKeys.get(path) ?? "", withoutRoot(JSON.stringify(read), appRoot));
    }
  }

  const dirtyProofs = proofFiles.filter((sf) => !proofs.has(local(sf.fileName)));
  if (dirtyProofs.length > 0) {
    const proofOf = testReach(checker, new Set([...source, ...tests]), local, importTarget);
    for (const sf of dirtyProofs) {
      const path = local(sf.fileName);
      const { reached, whole, declarations, uses, read } = proofOf(sf);
      const run = sf.statements.flatMap((statement) =>
        ts.isImportDeclaration(statement) && statement.importClause === undefined && ts.isStringLiteral(statement.moduleSpecifier)
          ? [importTarget(statement.moduleSpecifier.text, sf.fileName) ?? []].flat()
          : [],
      );
      const proof: StoredProof = {
        file: path,
        reached,
        whole: [...new Set([...whole, ...run])].sort(),
        declarations: declarations.filter((declaration) => declaration.file !== path),
        uses,
      };
      proofs.set(path, proof);
      const kept: StoredReach = { proof, states: Object.fromEntries(read.map((each) => [each, digests.get(each) ?? ""])) };
      reuse?.write(reachesOf(path), heldKey(kept), withoutRoot(JSON.stringify(kept), appRoot));
    }
  }

  const wide =
    projectWide?.diagnostics ??
    (() => {
      const computed = [
        ...(readError === undefined ? [] : [readError]),
        ...parsed.errors,
        ...program.getConfigFileParsingDiagnostics(),
        ...program.getOptionsDiagnostics(),
        ...program.getGlobalDiagnostics(),
        ...programFiles
          .filter((sf) => sf.isDeclarationFile)
          .flatMap((sf) => [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)]),
      ].map(toDiagnostic);
      reuse?.write("project", wideKey, withoutRoot(JSON.stringify({ diagnostics: computed }), appRoot));
      return computed;
    })();
  const diagnostics = [...wide, ...[...facts.values()].flatMap((each) => each.diagnostics)]
    .sort(compareDiagnostics)
    .filter((diagnostic, index, all) => index === 0 || compareDiagnostics(all[index - 1] ?? diagnostic, diagnostic) !== 0);

  const inOrder = walked.flatMap((sf) => {
    const found = facts.get(local(sf.fileName));
    return found === undefined ? [] : [found];
  });
  const escapedTests = own.flatMap((sf) => {
    const path = local(sf.fileName);
    const found = context.escaped?.has(path) && !source.has(path) ? facts.get(path) : undefined;
    return found === undefined ? [] : [found];
  });
  const sizes = new Map<string, SourceSize>();
  for (const [path, each] of facts) if (each.size !== null && context.sources.has(path)) sizes.set(path, each.size);
  const zone = /^tsconfig\.(core|shell|substrate)\.json$/.exec(basename(file))?.[1];
  return {
    project: {
      file,
      zone: zone === "core" || zone === "shell" || zone === "substrate" ? zone : null,
      settings: {
        lib: parsed.options.lib ?? (parsed.options.noLib ? [] : [ts.getDefaultLibFileName(parsed.options)]),
        types: parsed.options.types ?? null,
        strict: parsed.options.strict ?? false,
        noImplicitAny: parsed.options.noImplicitAny ?? parsed.options.strict ?? false,
        strictNullChecks: parsed.options.strictNullChecks ?? parsed.options.strict ?? false,
        isolatedDeclarations: parsed.options.isolatedDeclarations ?? false,
      },
      files: own.map((sf) => local(sf.fileName)),
      ambientFiles: programFiles.filter((sf) => sf.isDeclarationFile).map((sf) => local(sf.fileName)),
      diagnostics,
      imports: inOrder.flatMap((each) => each.imports),
      exports: inOrder.flatMap((each) => each.exports),
      globals: inOrder.flatMap((each) => each.globals),
      escapes: [...inOrder, ...escapedTests].flatMap((each) => each.escapes),
      parameters: inOrder.flatMap((each) => each.parameters),
      contracts: inOrder.flatMap((each) => each.contracts),
      accesses: inOrder.flatMap((each) => each.accesses),
      constructions: inOrder.flatMap((each) => each.constructions),
      proofs: proofFiles.flatMap((sf) => {
        const found = proofs.get(local(sf.fileName));
        return found === undefined ? [] : [found];
      }),
      termFacts: { sources: inOrder.flatMap((each) => each.termSources), types: inOrder.flatMap((each) => each.termTypes) },
      functions: inOrder.flatMap((each) => each.functions),
      moduleLinks: inOrder.flatMap((each) => each.moduleLinks ?? []),
      exportTypes: inOrder.flatMap((each) => each.exportTypes ?? []),
      exportTypeFields: inOrder.flatMap((each) => each.exportTypeFields ?? []),
      internalNodes: inOrder.flatMap((each) => each.internalNodes ?? []),
      exportReach: inOrder.flatMap((each) => each.exportReach ?? []),
      forwardingExports: inOrder.flatMap((each) => each.forwardingExports ?? []),
      protocolTags: inOrder.flatMap((each) => each.protocolTags ?? []),
      unparsedEdges: inOrder.flatMap((each) => each.unparsedEdges ?? []),
      taggedBagTypes: inOrder.flatMap((each) => each.taggedBagTypes ?? []),
      taggedFieldAccesses: inOrder.flatMap((each) => each.taggedFieldAccesses ?? []),
      helperFingerprints: inOrder.flatMap((each) => each.helperFingerprints ?? []),
      propertyTests: proofFiles.flatMap((sf) => facts.get(local(sf.fileName))?.propertyTests ?? []),
      ...(portSet.size === 0
        ? {}
        : {
            portTypes: [
              ...new Map(
                own
                  .filter((sf) => portSet.has(local(sf.fileName)))
                  .flatMap((sf) => facts.get(local(sf.fileName))?.portTypes ?? [])
                  .map((entry) => [`${entry.file}\u0000${entry.name}`, entry] as const),
              ).values(),
            ].sort(byIdentity),
          }),
      ...(config.proofs?.parameters === true
        ? { parameterConstants: inOrder.flatMap((each) => each.parameterConstants ?? []) }
        : {}),
    },
    scope: { directory: posix.dirname(file), file, options: parsed.options, compiled, sizes },
    files: { reused: fileKeys.size - computedFiles, computed: computedFiles },
    proofs: { reused: proofFiles.length - dirtyProofs.length, computed: dirtyProofs.length },
  };
}

