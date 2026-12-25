import type {
  BrowserCapturedScript,
  BrowserFunction,
  BrowserFunctionSite,
  BrowserProofEvidence,
  BrowserSource,
  MappedPosition,
} from "../primitives/browser-execution.js";
import { normalizedPath } from "./config-values.js";
import { digest } from "./fact-keys.js";

export interface BrowserSourceMap {
  readonly mappings: string;
  readonly names: readonly string[];
  readonly sources: readonly (string | null)[];
  readonly files: readonly string[];
  readonly packages: readonly string[];
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function vlq(segment: string, cursor: number): readonly [number, number] {
  let value = 0;
  let factor = 1;
  for (;;) {
    const character = segment[cursor++];
    const digit = character === undefined ? -1 : ALPHABET.indexOf(character);
    if (digit < 0) throw new Error("browser mapping has an invalid or unfinished VLQ field");
    value += (digit & 31) * factor;
    if (!Number.isSafeInteger(value)) throw new Error("browser mapping VLQ field is too large");
    if ((digit & 32) === 0) return [(value % 2 === 0 ? 1 : -1) * Math.floor(value / 2), cursor];
    factor *= 32;
    if (!Number.isSafeInteger(factor)) throw new Error("browser mapping VLQ field is too large");
  }
}

export function decodeMappings(
  text: string,
  mappings: string,
  sources: readonly (string | null)[],
  names: readonly string[] = [],
): MappedPosition[] {
  const out: MappedPosition[] = [];
  let lineStart = 0;
  let source = 0;
  let sourceLine = 0;
  let sourceColumn = 0;
  let name = 0;
  for (const line of mappings.split(";")) {
    let column = 0;
    const end = text.indexOf("\n", lineStart);
    const lineEnd = end < 0 ? text.length : end;
    for (const segment of line.split(",")) {
      if (segment === "") continue;
      const fields: number[] = [];
      for (let cursor = 0; cursor < segment.length; ) {
        const [field, next] = vlq(segment, cursor);
        fields.push(field);
        cursor = next;
      }
      if (fields.length !== 1 && fields.length !== 4 && fields.length !== 5)
        throw new Error("browser mapping segment has an invalid field count");
      if ((fields[0] ?? 0) < 0)
        throw new Error("browser mapping generated positions are not ordered");
      column += fields[0] ?? 0;
      if (column < 0 || lineStart + column > lineEnd)
        throw new Error("browser mapping generated position is outside its script");
      if (fields.length === 1) {
        out.push({ offset: lineStart + column, source: undefined, line: 0, col: 0, name: null });
        continue;
      }
      source += fields[1] ?? 0;
      sourceLine += fields[2] ?? 0;
      sourceColumn += fields[3] ?? 0;
      if (source < 0 || source >= sources.length || sourceLine < 0 || sourceColumn < 0)
        throw new Error("browser mapping original position is outside its source inventory");
      let identifier: string | null = null;
      if (fields.length === 5) {
        name += fields[4] ?? 0;
        identifier = names[name] ?? null;
        if (identifier === null) throw new Error("browser mapping names an unknown identifier");
      }
      out.push({
        offset: lineStart + column,
        source: sources[source] ?? null,
        line: sourceLine,
        col: sourceColumn,
        name: identifier,
      });
    }
    if (end < 0) {
      lineStart = text.length + 1;
    } else {
      lineStart = end + 1;
      if (lineStart < text.length)
        out.push({ offset: lineStart, source: undefined, line: 0, col: 0, name: null });
    }
  }
  return out;
}

export function mappedPositionAt(
  positions: readonly MappedPosition[],
  offset: number,
): MappedPosition | undefined {
  let left = 0;
  let right = positions.length - 1;
  let result: MappedPosition | undefined;
  while (left <= right) {
    const index = Math.floor((left + right) / 2);
    const position = positions[index];
    if (position !== undefined && position.offset <= offset) {
      result = position;
      left = index + 1;
    } else right = index - 1;
  }
  return result;
}

function sourceOffset(source: BrowserSource, position: MappedPosition): number | undefined {
  const lines = source.text.split("\n");
  const line = lines[position.line];
  if (
    !Number.isSafeInteger(position.line) ||
    !Number.isSafeInteger(position.col) ||
    line === undefined ||
    position.col < 0 ||
    position.col > line.length
  )
    return undefined;
  return (
    lines.slice(0, position.line).reduce((sum, text) => sum + text.length + 1, 0) + position.col
  );
}

function functionAt(
  source: BrowserSource,
  position: MappedPosition,
): BrowserFunctionSite | undefined {
  const offset = sourceOffset(source, position);
  if (offset === undefined) return undefined;
  return source.functions
    .filter((site) => site.file === source.file && site.start <= offset && offset < site.end)
    .sort((a, b) => a.end - a.start - (b.end - b.start))[0];
}

export function browserFunctionEvidence(
  functions: readonly BrowserFunction[],
  positions: readonly MappedPosition[],
  scriptLength: number,
  sources: readonly BrowserSource[],
): BrowserProofEvidence {
  const inventory = new Map(sources.map((source) => [source.file, source]));
  const loaded = new Set(
    positions.flatMap((position) => (typeof position.source === "string" ? [position.source] : [])),
  );
  const counts = new Map<BrowserFunctionSite, number>();
  let complete = [...loaded].every((file) => inventory.has(file));
  for (const file of loaded) {
    const identities = new Map<string, Set<string>>();
    for (const site of inventory.get(file)?.functions ?? []) {
      const identity = `${site.name}@${site.line}`;
      const spans = identities.get(identity) ?? new Set<string>();
      spans.add(`${site.start}:${site.end}`);
      identities.set(identity, spans);
      if (spans.size > 1) complete = false;
    }
  }
  for (const position of positions) {
    if (position.source === null || position.source === undefined) continue;
    const source = inventory.get(position.source);
    if (source === undefined || sourceOffset(source, position) === undefined) complete = false;
  }
  for (const fn of functions) {
    const range = fn.ranges[0];
    if (range === undefined || range.count === 0) continue;
    if (
      ![range.startOffset, range.endOffset, range.count].every(Number.isSafeInteger) ||
      range.startOffset < 0 ||
      range.endOffset > scriptLength ||
      range.endOffset <= range.startOffset ||
      range.count < 0
    ) {
      complete = false;
      continue;
    }
    if (range.startOffset === 0 && range.endOffset === scriptLength) continue;
    const position = mappedPositionAt(positions, range.startOffset);
    if (position?.source === null) continue;
    const source = position?.source === undefined ? undefined : inventory.get(position.source);
    const site =
      source === undefined || position === undefined ? undefined : functionAt(source, position);
    if (site === undefined) complete = false;
    else counts.set(site, (counts.get(site) ?? 0) + range.count);
  }
  const records = [...loaded].sort().flatMap((file) => {
    const source = inventory.get(file);
    if (source === undefined) return [];
    return [
      `SF:${file}`,
      ...source.functions.map((site) => `FN:${site.line},${site.name}`),
      ...source.functions.map((site) => `FNDA:${counts.get(site) ?? 0},${site.name}`),
      "end_of_record",
    ];
  });
  return {
    complete,
    loaded: [...loaded].sort(),
    lcov: records.length === 0 ? "" : `${records.join("\n")}\n`,
  };
}

export function browserSourceMapOf(value: unknown, base: string): BrowserSourceMap | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const version = Reflect.get(value, "version");
  const mappings = Reflect.get(value, "mappings");
  const rawSources = Reflect.get(value, "sources");
  const rawNames = Reflect.get(value, "names");
  const rawRoot = Reflect.get(value, "sourceRoot");
  if (version !== 3 || typeof mappings !== "string" || !Array.isArray(rawSources)) return undefined;
  if (rawNames !== undefined && (!Array.isArray(rawNames) || !rawNames.every((name) => typeof name === "string")))
    return undefined;
  if (rawRoot !== undefined && typeof rawRoot !== "string") return undefined;
  const sourceRoot = rawRoot ?? "";
  const sources: (string | null)[] = [];
  const files = new Set<string>();
  const packages = new Set<string>();
  for (const entry of rawSources) {
    if (entry === null) {
      sources.push(null);
      continue;
    }
    if (typeof entry !== "string") return undefined;
    const raw = sourceRoot === "" ? entry : sourceRoot.endsWith("/") ? `${sourceRoot}${entry}` : `${sourceRoot}/${entry}`;
    if (raw === "" || raw.startsWith("/") || raw.includes("\\") || raw.includes("\0") || raw.includes("://") || /^[a-z]:/i.test(raw))
      return undefined;
    const norm = normalizedPath(base === "" ? raw : `${base}/${raw}`);
    if (norm === "." || norm === ".." || norm.startsWith("../") || norm.startsWith("/")) return undefined;
    if (norm.split("/").includes("node_modules")) {
      packages.add(norm);
      sources.push(null);
    } else {
      files.add(norm);
      sources.push(norm);
    }
  }
  return {
    mappings,
    names: rawNames === undefined ? [] : [...rawNames],
    sources,
    files: [...files].sort(),
    packages: [...packages].sort(),
  };
}

export function browserEvidenceOf(
  scripts: readonly { readonly script: BrowserCapturedScript; readonly map: BrowserSourceMap }[],
  inventory: unknown,
  files: ReadonlyMap<string, string>,
): BrowserProofEvidence {
  if (typeof inventory !== "object" || inventory === null || Array.isArray(inventory))
    return { complete: false, loaded: [], lcov: "" };
  const version = Reflect.get(inventory, "version");
  const rawFunctions = Reflect.get(inventory, "functions");
  const rawHashes = Reflect.get(inventory, "sourceHashes");
  if (
    version !== 1 ||
    !Array.isArray(rawFunctions) ||
    typeof rawHashes !== "object" ||
    rawHashes === null ||
    Array.isArray(rawHashes)
  )
    return { complete: false, loaded: [], lcov: "" };
  const sourceHashes = new Map<string, string>();
  for (const [file, hash] of Object.entries(rawHashes)) {
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash))
      return { complete: false, loaded: [], lcov: "" };
    sourceHashes.set(file, hash);
  }
  const functionsByFile = new Map<string, BrowserFunctionSite[]>();
  let complete = true;
  for (const entry of rawFunctions) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      complete = false;
      continue;
    }
    const file = Reflect.get(entry, "file");
    const name = Reflect.get(entry, "name");
    const line = Reflect.get(entry, "line");
    const start = Reflect.get(entry, "start");
    const end = Reflect.get(entry, "end");
    if (
      typeof file !== "string" ||
      typeof name !== "string" ||
      typeof line !== "number" ||
      typeof start !== "number" ||
      typeof end !== "number"
    ) {
      complete = false;
      continue;
    }
    const list = functionsByFile.get(file) ?? [];
    list.push({ file, name, line, start, end });
    functionsByFile.set(file, list);
  }
  const sourcesByFile = new Map<string, BrowserSource>();
  for (const { map } of scripts) {
    for (const file of map.files) {
      if (sourcesByFile.has(file)) continue;
      const text = files.get(file);
      const expected = sourceHashes.get(file);
      if (text === undefined || expected === undefined || digest(text) !== expected) {
        complete = false;
      } else {
        sourcesByFile.set(file, { file, text, functions: functionsByFile.get(file) ?? [] });
      }
    }
  }
  const loaded = new Set<string>();
  const countsByFile = new Map<string, number[]>();
  for (const { script, map } of scripts) {
    let positions: MappedPosition[];
    try {
      positions = decodeMappings(script.source, map.mappings, map.sources, map.names);
    } catch {
      complete = false;
      continue;
    }
    const scriptSources: BrowserSource[] = [];
    for (const file of map.files) {
      const source = sourcesByFile.get(file);
      if (source !== undefined) scriptSources.push(source);
    }
    const evidence = browserFunctionEvidence(script.functions, positions, script.source.length, scriptSources);
    if (!evidence.complete) complete = false;
    for (const file of evidence.loaded) loaded.add(file);
    let currentFile: string | undefined;
    let index = 0;
    for (const line of evidence.lcov.split("\n")) {
      if (line.startsWith("SF:")) {
        currentFile = line.slice(3);
        index = 0;
        if (!countsByFile.has(currentFile)) {
          const siteCount = sourcesByFile.get(currentFile)?.functions.length ?? 0;
          countsByFile.set(currentFile, Array.from({ length: siteCount }, () => 0));
        }
      } else if (line.startsWith("FNDA:") && currentFile !== undefined) {
        const comma = line.indexOf(",");
        const count = comma < 0 ? 0 : Number(line.slice(5, comma));
        const counts = countsByFile.get(currentFile);
        if (counts !== undefined && index < counts.length) counts[index] = (counts[index] ?? 0) + count;
        index += 1;
      } else if (line === "end_of_record") {
        currentFile = undefined;
      }
    }
  }
  const records = [...loaded].sort().flatMap((file) => {
    const source = sourcesByFile.get(file);
    if (source === undefined) return [];
    const counts = countsByFile.get(file) ?? [];
    return [
      `SF:${file}`,
      ...source.functions.map((site) => `FN:${site.line},${site.name}`),
      ...source.functions.map((site, at) => `FNDA:${counts[at] ?? 0},${site.name}`),
      "end_of_record",
    ];
  });
  return {
    complete,
    loaded: [...loaded].sort(),
    lcov: records.length === 0 ? "" : `${records.join("\n")}\n`,
  };
}
