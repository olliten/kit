import fs from "node:fs";
import { isAbsolute, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";

const installed = async () => (await import("@vitest/coverage-v8")).default;

const forwarded = (name: "startCoverage" | "takeCoverage" | "stopCoverage") => async () => (await installed())[name]?.();

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const scriptsOf = (coverage: unknown): string[] => {
  const results = isRecord(coverage) && Array.isArray(coverage["result"]) ? coverage["result"] : [];
  const files: string[] = [];
  for (const result of results) {
    const url = isRecord(result) ? result["url"] : undefined;
    if (typeof url === "string" && url.startsWith("file://")) files.push(fileURLToPath(url.replace(/[?#].*$/, "")));
  }
  return [...new Set(files)].sort();
};

const compactExecution = (coverage: unknown): unknown => {
  const results = isRecord(coverage) && Array.isArray(coverage["result"]) ? coverage["result"] : [];
  return {
    result: results.map((entry) => {
      if (!isRecord(entry)) return entry;
      const url = entry["url"];
      const fns = Array.isArray(entry["functions"]) ? entry["functions"] : [];
      const kept: unknown[] = [];
      for (const fn of fns) {
        if (!isRecord(fn)) continue;
        const name = fn["functionName"];
        const ranges = Array.isArray(fn["ranges"]) ? fn["ranges"] : [];
        const first: unknown = ranges[0];
        const count = isRecord(first) ? first["count"] : undefined;
        const startOffset = isRecord(first) ? first["startOffset"] : undefined;
        if (typeof name === "string" && name !== "" && typeof startOffset === "number" && typeof count === "number" && count > 0) {
          kept.push({ functionName: name, ranges: [{ startOffset, count: 1 }] });
        }
      }
      return { url, functions: kept };
    }),
  };
};

// platform: V8 coverage only depends on zero vs positive count rank per function
const normalizeFunctions = (fns: unknown): unknown => {
  if (!Array.isArray(fns)) return fns;
  return fns.map((fn) => {
    if (!isRecord(fn) || !Array.isArray(fn["ranges"])) return fn;
    const positives = new Set<number>();
    for (const range of fn["ranges"]) {
      const count = isRecord(range) ? range["count"] : undefined;
      if (typeof count === "number" && count > 0) positives.add(count);
    }
    if (positives.size === 0) return fn;
    const ranks = new Map([...positives].sort((a, b) => a - b).map((count, index) => [count, index + 1]));
    return {
      ...fn,
      ranges: fn["ranges"].map((range) => {
        if (!isRecord(range) || typeof range["count"] !== "number" || range["count"] <= 0) return range;
        return { ...range, count: ranks.get(range["count"]) ?? 1 };
      }),
    };
  });
};

// platform: Vitest sends each task's meta back from the test's process, as data
const recordedMeasures = (task: unknown): unknown[] => {
  if (!isRecord(task)) return [];
  const meta = task["meta"];
  const own = isRecord(meta) && meta["kitMeasures"] !== undefined ? [meta["kitMeasures"]] : [];
  const tasks = task["tasks"];
  return [...own, ...(Array.isArray(tasks) ? tasks.flatMap(recordedMeasures) : [])];
};

const coverageFilesOf = (map: unknown): string[] => {
  const files: unknown = isRecord(map) ? Reflect.get(map, "files") : undefined;
  const list: unknown = typeof files === "function" ? Reflect.apply(files, map, []) : [];
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
};

const fileEntryOf = (map: unknown, file: string): unknown => {
  const lookup: unknown = isRecord(map) ? Reflect.get(map, "fileCoverageFor") : undefined;
  return typeof lookup === "function" ? Reflect.apply(lookup, map, [file]) : undefined;
};

const startLineOf = (loc: unknown): number | undefined => {
  const start = isRecord(loc) ? loc["start"] : undefined;
  const line = isRecord(start) ? start["line"] : undefined;
  return typeof line === "number" ? line : undefined;
};

const formatFileLcov = (root: string, entry: unknown): string | undefined => {
  if (!isRecord(entry)) return undefined;
  const toJson: unknown = Reflect.get(entry, "toJSON");
  const getLines: unknown = Reflect.get(entry, "getLineCoverage");
  if (typeof toJson !== "function") return undefined;
  const data: unknown = Reflect.apply(toJson, entry, []);
  if (!isRecord(data) || typeof data["path"] !== "string") return undefined;
  const filePath = isAbsolute(data["path"]) ? relative(root, data["path"]) : data["path"];
  const fnMap = isRecord(data["fnMap"]) ? data["fnMap"] : {};
  const f = isRecord(data["f"]) ? data["f"] : {};
  const branchMap = isRecord(data["branchMap"]) ? data["branchMap"] : {};
  const b = isRecord(data["b"]) ? data["b"] : {};
  const lineCov: unknown = typeof getLines === "function" ? Reflect.apply(getLines, entry, []) : {};
  const lines = isRecord(lineCov) ? lineCov : {};
  const out: string[] = ["TN:", `SF:${filePath}`];
  let fnHit = 0;
  const fnEntries = Object.entries(fnMap);
  for (const [, meta] of fnEntries) {
    if (!isRecord(meta)) continue;
    const line = startLineOf(meta["decl"] ?? meta["loc"]) ?? 0;
    out.push(`FN:${line},${String(meta["name"] ?? "")}`);
  }
  for (const [key, meta] of fnEntries) {
    if (!isRecord(meta)) continue;
    const count = Number(f[key] ?? 0);
    if (count > 0) fnHit++;
    out.push(`FNDA:${count},${String(meta["name"] ?? "")}`);
  }
  out.push(`FNF:${fnEntries.length}`, `FNH:${fnHit}`);
  const lineEntries = Object.entries(lines);
  let lineHit = 0;
  for (const [line, count] of lineEntries) {
    const n = Number(count ?? 0);
    if (n > 0) lineHit++;
    out.push(`DA:${line},${n}`);
  }
  out.push(`LF:${lineEntries.length}`, `LH:${lineHit}`);
  let brTotal = 0;
  let brHit = 0;
  for (const [key, rawCounts] of Object.entries(b)) {
    const meta = branchMap[key];
    const line = isRecord(meta) ? startLineOf(meta["loc"]) : undefined;
    if (line === undefined || !Array.isArray(rawCounts)) continue;
    rawCounts.forEach((hits, index) => {
      brTotal++;
      if (typeof hits === "number" && hits > 0) brHit++;
      out.push(`BRDA:${line},${key},${index},${String(hits)}`);
    });
  }
  out.push(`BRF:${brTotal}`, `BRH:${brHit}`, "end_of_record", "");
  return out.join("\n");
};

const lcovOnlyFile = (options: unknown): string | undefined => {
  if (!isRecord(options) || options["all"] === true || options["thresholds"] !== undefined) return undefined;
  const reporter = options["reporter"];
  if (!Array.isArray(reporter) || reporter.length !== 1) return undefined;
  const [only] = reporter;
  if (only === "lcovonly") return "lcov.info";
  if (Array.isArray(only) && only[0] === "lcovonly") {
    const opts = only[1];
    return isRecord(opts) && typeof opts["file"] === "string" ? opts["file"] : "lcov.info";
  }
  return undefined;
};

export interface CoverageProvider {
  readonly location: string;
  getProvider(): Promise<{
    initialize(context: unknown): void;
    onAfterSuiteRun(meta: unknown): void;
    reportCoverage(options?: unknown): Promise<void>;
  }>;
}
export const coverageProvider: CoverageProvider = {
  location: fileURLToPath(import.meta.url),
  async getProvider() {
    const provider = await (await installed()).getProvider();
    const keep = provider.onAfterSuiteRun.bind(provider);
    const report = provider.reportCoverage.bind(provider);
    const rawGetSources: unknown = Reflect.get(provider, "getSources");
    const rawConvert: unknown = Reflect.get(provider, "convertCoverage");
    const sourceCache = new Map<string, unknown>();
    const lcovCache = new Map<string, string | null>();
    let activeScope = "";
    // platform: Vitest calls getSources per test; cache pure per-file results across the batch
    if (typeof rawGetSources === "function") {
      Reflect.set(provider, "getSources", async (url: unknown, transformResults: unknown, functions: unknown) => {
        const key = typeof url === "string" ? `${activeScope}${url}` : undefined;
        if (key !== undefined && sourceCache.has(key)) return sourceCache.get(key);
        const sources: unknown = await Reflect.apply(rawGetSources, provider, [url, transformResults, functions]);
        if (key !== undefined) sourceCache.set(key, sources);
        return sources;
      });
    }
    const splitCached = (results: readonly unknown[]) => {
      const hits: string[] = [];
      const missed: unknown[] = [];
      const missedByPath = new Map<string, string>();
      for (const entry of results) {
        const url = isRecord(entry) ? entry["url"] : undefined;
        const fns = isRecord(entry) ? normalizeFunctions(entry["functions"]) : undefined;
        if (typeof url !== "string" || !url.startsWith("file://")) {
          missed.push(entry);
          continue;
        }
        const key = `${activeScope}${url}\u0000${JSON.stringify(fns)}`;
        const cached = lcovCache.get(key);
        if (cached !== undefined) {
          if (cached !== null) hits.push(cached);
        } else {
          missed.push(isRecord(entry) ? { ...entry, functions: fns } : entry);
          missedByPath.set(normalize(fileURLToPath(url)), key);
        }
      }
      return { hits, missed, missedByPath };
    };
    type Meta = Parameters<typeof keep>[0];
    const files = () => provider.ctx.state.getFiles().map((task) => ({
      file: task.filepath,
      state: task.result?.state,
      measures: recordedMeasures(task),
      seconds: ((task.collectDuration ?? 0) + (task.setupDuration ?? 0) + (task.result?.duration ?? 0)) / 1000,
    }));
    const runs = new Map<string, Meta[]>();
    provider.onAfterSuiteRun = (meta: Meta) => {
      const tests = new Set(files().map(({ file }) => file));
      const own = scriptsOf(meta.coverage).filter((file) => tests.has(file));
      const test = own.length === 1 ? own[0] : undefined;
      if (test !== undefined) runs.set(test, [...(runs.get(test) ?? []), meta]);
    };
    const writeDirectLcov = async (root: string, directory: string, filename: string, single: Meta): Promise<void> => {
      const results = isRecord(single.coverage) && Array.isArray(single.coverage["result"]) ? single.coverage["result"] : [];
      activeScope = `${String(single.projectName ?? "")}\u0000${String(single.transformMode ?? "")}\u0000`;
      const { hits, missed, missedByPath } = splitCached(results);
      const records = [...hits];
      if (missed.length > 0 && typeof rawConvert === "function") {
        const converted: unknown = await Reflect.apply(rawConvert, provider, [{ result: missed }, single.projectName, single.transformMode]);
        const produced = new Set<string>();
        for (const file of coverageFilesOf(converted)) {
          produced.add(file);
          const lcov = formatFileLcov(root, fileEntryOf(converted, file));
          if (lcov !== undefined) records.push(lcov);
          const key = missedByPath.get(file);
          if (key !== undefined) lcovCache.set(key, lcov ?? null);
        }
        for (const [file, key] of missedByPath) if (!produced.has(file)) lcovCache.set(key, null);
      }
      fs.writeFileSync(join(directory, filename), records.join(""));
    };
    provider.reportCoverage = async (options: Parameters<typeof report>[0]) => {
      const root = provider.ctx.config.root;
      const all = provider.options;
      const reports = all.reportsDirectory;
      const directFile = typeof rawConvert === "function" ? lcovOnlyFile(all) : undefined;
      fs.mkdirSync(reports, { recursive: true });
      fs.writeFileSync(join(reports, "batch.json"), JSON.stringify({ errors: provider.ctx.state.getUnhandledErrors().length }));
      for (const { file, state, measures, seconds } of files()) {
        const test = relative(root, file);
        const directory = join(reports, encodeURIComponent(test));
        fs.mkdirSync(directory, { recursive: true });
        if (measures.length > 0) fs.writeFileSync(join(directory, "measures.json"), JSON.stringify(measures));
        const [meta, ...more] = runs.get(file) ?? [];
        const single = more.length === 0 ? meta : undefined;
        fs.writeFileSync(join(directory, "run.json"), JSON.stringify({ test, state: state ?? null, seconds, scripts: single === undefined ? null : scriptsOf(single.coverage) }));
        if (single === undefined) continue;
        fs.writeFileSync(join(directory, "execution.json"), JSON.stringify(compactExecution(single.coverage)));
        if (directFile !== undefined) {
          await writeDirectLcov(root, directory, directFile, single);
        } else {
          provider.coverageFiles = new Map();
          provider.pendingPromises = [];
          fs.mkdirSync(provider.coverageFilesDirectory, { recursive: true });
          provider.options = { ...all, reportsDirectory: directory };
          keep(single);
          await report(options);
        }
      }
      provider.options = all;
    };
    return provider;
  },
};

export default {
  startCoverage: forwarded("startCoverage"),
  takeCoverage: forwarded("takeCoverage"),
  stopCoverage: forwarded("stopCoverage"),
  getProvider: coverageProvider.getProvider,
};
