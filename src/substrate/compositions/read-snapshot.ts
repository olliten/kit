import { basename, join, posix, relative, sep } from "node:path";
import ts from "typescript";
import type { SnapshotComment } from "../../core/primitives/comment.js";
import type { CompilerFacts } from "../../core/primitives/compiler-facts.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../core/primitives/default-config.js";
import type { ExportedSymbol } from "../../core/primitives/exported-symbol.js";
import type { FileType, SnapshotFile, SpecProse } from "../../core/primitives/file.js";
import type { ImportEdge } from "../../core/primitives/import.js";
import type { Snapshot } from "../../core/primitives/snapshot.js";
import type { SpecTerm } from "../../core/primitives/term.js";
import { claimInventory } from "../../core/readings/claim-inventory.js";
import { ignoredImport } from "../../core/readings/ignored-import.js";
import { entrypointOf, legacyCodeOf, rootOf } from "../../core/readings/placement-of.js";
import { relativeImport } from "../../core/readings/relative-import.js";
import { semanticReferenceInventory } from "../../core/readings/semantic-references.js";
import { digest as digestOf } from "../../core/readings/fact-keys.js";
import { twinOf } from "../../core/readings/stripped-check.js";
import { termInventory } from "../../core/readings/term-inventory.js";
import { compilerWorkspace } from "../adapters/compiler.js";
import { type FilesystemRead, filesystem } from "../adapters/filesystem.js";
import { type FactReuse, type Scope, projectFacts } from "./project-facts.js";
import { sourceSize } from "./source-size.js";

const SKIP_DIR = /^(?:node_modules|\..*)$/;
const IMPORT = /\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
const EXPORT =
  /^export\s+(?:async\s+)?(?:function\*?|const|class|type|interface)\s+([A-Za-z_$][\w$]*)/gm;
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const STYLE = /\.css$/;

export interface StoredFacts {
  readonly reuse: FactReuse;
  readonly engine: string;
}

export interface ExtractionReceipt {
  readonly files: { readonly reused: number; readonly computed: number };
  readonly proofs: { readonly reused: number; readonly computed: number };
}

export function readSnapshot(
  appRoot: string,
  config: KitConfig = DEFAULT_CONFIG,
  trace: { readonly filesystem: FilesystemRead[] } = { filesystem: [] },
): Snapshot {
  return readStoredSnapshot(appRoot, config, undefined, trace).snapshot;
}

export function readStoredSnapshot(
  appRoot: string,
  config: KitConfig,
  store: StoredFacts | undefined,
  trace: { readonly filesystem: FilesystemRead[] } = { filesystem: [] },
  syntaxOnly?: "imports" | "functions",
): { readonly snapshot: Snapshot; readonly receipt: ExtractionReceipt } {
  rootOf("", config.srcRoot);
  const ignored = (path: string): boolean =>
    (config.ignore ?? []).some((root) => path === root || path.startsWith(`${root}/`));
  const paths = walk(appRoot, appRoot, ignored, trace.filesystem).map((abs) =>
    relative(appRoot, abs).split(sep).join("/"),
  );
  const twins = new Set((config.stripped ?? []).flatMap((module) => twinOf(module) ?? []));
  const files: SnapshotFile[] = paths.sort().map((path) => ({ path, type: twins.has(path) ? "other" : typeOf(path, config) }));
  const known = new Set(paths);
  const imports: ImportEdge[] = [];
  const specifiers: {
    readonly path: string;
    readonly found: readonly { readonly specifier: string; readonly dynamic: boolean }[];
  }[] = [];
  const terms: SpecTerm[] = [];
  const termSyntax: NonNullable<Snapshot["termSyntax"]>[number][] = [];
  const termOrder: NonNullable<Snapshot["termOrder"]>[number][] = [];
  const prose: SpecProse[] = [];
  const symbols: ExportedSymbol[] = [];
  const comments: SnapshotComment[] = [];
  const claims: NonNullable<Snapshot["claims"]>[number][] = [];
  const claimReferences: NonNullable<Snapshot["claimReferences"]>[number][] = [];
  const semanticReferences: NonNullable<Snapshot["semanticReferences"]>[number][] = [];
  const sources = new Map<string, string>();
  const digests = new Map<string, string>();
  const stripped = new Map<string, string>();
  for (const { path, type } of files) {
    if (syntaxOnly !== undefined) {
      if (type === "other" || type === "spec") continue;
      const text = filesystem.readText(join(appRoot, path), trace.filesystem);
      sources.set(path, text);
      specifiers.push({
        path,
        found: [...text.matchAll(IMPORT)].map((m) => ({
          specifier: m[1] ?? "",
          dynamic: /^import\s*\(/.test(m[0]),
        })),
      });
      continue;
    }
    if (type === "other") {
      if (STYLE.test(path)) comments.push(...commentsOf(path, filesystem.readText(join(appRoot, path), trace.filesystem)));
      if (twins.has(path)) {
        filesystem.readText(join(appRoot, path), trace.filesystem);
        const read = trace.filesystem[trace.filesystem.length - 1]?.result;
        if (typeof read === "string") digests.set(path, read);
      }
      continue;
    }
    const text = filesystem.readText(join(appRoot, path), trace.filesystem);
    const read = trace.filesystem[trace.filesystem.length - 1]?.result;
    if (typeof read === "string") digests.set(path, read);
    if ((config.stripped ?? []).includes(path)) stripped.set(path, digestOf(compilerWorkspace.strip(text)));
    if (type === "spec") {
      const inventory = semanticReferenceInventory(text);
      semanticReferences.push(
        ...inventory.references.map((reference) => ({ ...reference, file: path })),
      );
    }
    if (type === "spec" && path === config.termsFile) {
      const inventory = termInventory(text);
      terms.push(...inventory.terms);
      termSyntax.push(...inventory.issues);
      termOrder.push(...inventory.order);
      prose.push({ file: path, text: inventory.prose });
      continue;
    }
    if (type === "spec") {
      const inventory = claimInventory(text, {
        anchor: config.anchor,
        specRoot: config.specRoot,
        legacy: config.legacyAreas?.includes(path) ?? false,
        ...(config.claimSeparator === undefined ? {} : { separator: config.claimSeparator }),
      });
      claims.push(...inventory.declarations.map((claim) => ({ ...claim, file: path })));
      claimReferences.push(...inventory.references.map((claim) => ({ ...claim, file: path })));
      prose.push({ file: path, text });
      continue;
    }
    if (type === "source") {
      for (const m of text.matchAll(EXPORT)) symbols.push({ file: path, name: m[1] ?? "" });
      if (rootOf(path, config.srcRoot) !== undefined || legacyCodeOf(path, config.layout?.legacy))
        sources.set(path, text);
    }
    comments.push(...commentsOf(path, text));
    specifiers.push({
      path,
      found: [...text.matchAll(IMPORT)].map((m) => ({
        specifier: m[1] ?? "",
        dynamic: /^import\s*\(/.test(m[0]),
      })),
    });
  }
  const { facts: compiler, scopes, receipt } = readCompiler(
    appRoot,
    paths,
    files.map((file) => {
      const digest = digests.get(file.path);
      return digest === undefined ? file : { ...file, digest };
    }),
    config,
    ignored,
    sources,
    known,
    store,
    syntaxOnly,
    syntaxOnly === undefined ? undefined : new Map(specifiers.map((item) => [item.path, item.found])),
  );
  if (syntaxOnly !== "functions") {
    for (const { path, found } of specifiers) {
      const seen = new Set<string>();
      const scope = scopeOf(path, scopes, appRoot);
      for (const { specifier, dynamic } of found) {
        if (specifier.startsWith(".")) {
          const target = posix.normalize(posix.join(posix.dirname(path), specifier));
          if (ignored(target)) throw ignoredImport(path, target);
        }
        const to = scope === undefined && specifier.startsWith(".")
          ? relativeImport(path, specifier, known)
          : aliasTarget(appRoot, path, specifier, dynamic, scope, ignored, known);
        if (to !== undefined && !seen.has(to)) {
          seen.add(to);
          imports.push({ from: path, to });
        }
      }
    }
  }
  const sizes = syntaxOnly !== undefined
    ? []
    : [...sources].map(
        ([path, text]) => scopeOf(path, scopes, appRoot)?.sizes.get(path) ?? sourceSize(path, text, undefined, appRoot, known),
      );
  const snapshot: Snapshot = {
    files: files.map((file) => {
      const digest = digests.get(file.path);
      const twin = stripped.get(file.path);
      return { ...file, ...(digest === undefined ? {} : { digest }), ...(twin === undefined ? {} : { stripped: twin }) };
    }),
    sizes,
    imports,
    terms,
    termSyntax,
    termOrder,
    prose,
    symbols,
    comments,
    config,
    compiler,
    claims,
    claimReferences,
    semanticReferences,
  };
  return { snapshot, receipt };
}

function scopeOf(path: string, scopes: readonly Scope[], appRoot: string): Scope | undefined {
  const absolute = join(appRoot, path);
  const depth = (scope: Scope): number => scope.directory.split("/").length;
  return scopes
    .filter((scope) => scope.compiled.has(absolute) && (scope.directory === "." || path.startsWith(`${scope.directory}/`)))
    .sort(
      (a, b) =>
        depth(b) - depth(a) ||
        Number(basename(b.file) === "tsconfig.json") - Number(basename(a.file) === "tsconfig.json") ||
        a.file.localeCompare(b.file),
    )[0];
}

function aliasTarget(
  appRoot: string,
  path: string,
  specifier: string,
  dynamic: boolean,
  scope: Scope | undefined,
  ignored: (path: string) => boolean,
  known: ReadonlySet<string>,
): string | undefined {
  if (scope === undefined) return undefined;
  const containing = join(appRoot, path);
  const mode = dynamic ? ts.ModuleKind.ESNext : scope.compiled.get(containing);
  const resolved = compilerWorkspace.resolve(specifier, containing, scope.options, mode);
  if (resolved === undefined) return undefined;
  const target = relative(appRoot, resolved.resolvedFileName).split(sep).join("/");
  if (target.startsWith("../")) return undefined;
  if (ignored(target)) throw ignoredImport(path, target);
  return known.has(target) ? target : undefined;
}

function readCompiler(
  appRoot: string,
  paths: readonly string[],
  files: readonly SnapshotFile[],
  config: KitConfig,
  ignored: (path: string) => boolean,
  sources: ReadonlyMap<string, string>,
  known: ReadonlySet<string>,
  store: StoredFacts | undefined,
  syntaxOnly?: "imports" | "functions",
  specifiers?: ReadonlyMap<string, readonly { readonly specifier: string; readonly dynamic: boolean }[]>,
): { readonly facts: CompilerFacts; readonly scopes: readonly Scope[]; readonly receipt: ExtractionReceipt } {
  const workerHost = syntaxOnly === undefined ? compilerWorkspace.workerHost() : { types: [], globals: [] };
  const source = new Set(
    files
      .filter(
        (file) => file.type === "source" ||
          (file.type === "test" && entrypointOf(file.path, config.exceptions ?? [], config.oracleRoot)),
      )
      .map((file) => file.path),
  );
  const localPaths = new Map<string, string>();
  const local = (file: string): string => {
    let path = localPaths.get(file);
    if (path === undefined) {
      path = relative(appRoot, file).split(sep).join("/");
      localPaths.set(file, path);
    }
    return path;
  };
  const digests = new Map<string, string>();
  for (const file of files) if (file.digest !== undefined) digests.set(file.path, file.digest);
  const context = {
    appRoot,
    config,
    engine: store?.engine ?? "",
    source,
    tests: new Set(files.filter((file) => file.type === "test").map((file) => file.path)),
    ...(config.escapes?.scope === "all"
      ? { escaped: new Set(files.filter((file) => file.type === "test").map((file) => file.path)) }
      : {}),
    sources,
    known,
    digests,
    ignored,
    local,
    workerTypes: new Set(workerHost.types),
    workerGlobals: new Set(workerHost.globals),
    ...(specifiers === undefined ? {} : { specifiers }),
  };
  const reads = paths
    .filter((path) => /^tsconfig(?:\.[\w-]+)*\.json$/.test(basename(path)))
    .map((file) => projectFacts(context, file, store?.reuse, syntaxOnly));
  const sum = (pick: (read: (typeof reads)[number]) => { readonly reused: number; readonly computed: number }) => ({
    reused: reads.reduce((total, read) => total + pick(read).reused, 0),
    computed: reads.reduce((total, read) => total + pick(read).computed, 0),
  });
  return {
    facts: { version: ts.version, projects: reads.map((read) => read.project) },
    scopes: reads.map((read) => read.scope),
    receipt: { files: sum((read) => read.files), proofs: sum((read) => read.proofs) },
  };
}

function commentsOf(file: string, text: string): SnapshotComment[] {
  const pieces = STYLE.test(file) ? styleComments(text) : compilerWorkspace.code(file, text).filter((piece) => piece.comment);
  return pieces.map(({ at: [from, to] }) => ({
    file,
    line: text.slice(0, from).split("\n").length,
    text: text.slice(from, to),
    alone: /^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", from - 1) + 1, from)),
  }));
}

function styleComments(text: string): { readonly at: readonly [number, number] }[] {
  const found: { readonly at: readonly [number, number] }[] = [];
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (char === '"' || char === "'") {
      for (at += 1; at < text.length && text[at] !== char; at += text[at] === "\\" ? 2 : 1);
    } else if (char === "/" && text[at + 1] === "*") {
      const end = text.indexOf("*/", at + 2);
      const to = end === -1 ? text.length : end + 2;
      found.push({ at: [at, to] });
      at = to - 1;
    }
  }
  return found;
}

function walk(
  root: string,
  dir: string,
  ignored: (path: string) => boolean,
  trace: FilesystemRead[],
): string[] {
  return filesystem.entries(dir, trace).flatMap((entry) => {
    const abs = join(dir, entry.name);
    if (ignored(relative(root, abs).split(sep).join("/"))) return [];
    if (entry.directory) return SKIP_DIR.test(entry.name) ? [] : walk(root, abs, ignored, trace);
    return entry.file ? [abs] : [];
  });
}

function typeOf(path: string, config: KitConfig): FileType {
  if (path.startsWith(`${config.specRoot}/`) && path.endsWith(".md")) return "spec";
  if (/\.test\.[mc]?[jt]sx?$/.test(path)) return "test";
  return SOURCE.test(path) ? "source" : "other";
}

