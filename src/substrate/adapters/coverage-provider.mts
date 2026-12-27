import fs from "node:fs";
import { join, normalize, relative } from "node:path";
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

const fileJsonOf = (map: unknown, file: string): string | undefined => {
  const lookup: unknown = isRecord(map) ? Reflect.get(map, "fileCoverageFor") : undefined;
  const entry: unknown = typeof lookup === "function" ? Reflect.apply(lookup, map, [file]) : undefined;
  const toJson: unknown = isRecord(entry) ? Reflect.get(entry, "toJSON") : undefined;
  return typeof toJson === "function" ? JSON.stringify(Reflect.apply(toJson, entry, [])) : undefined;
};

const addFileJson = (map: unknown, json: string): void => {
  const add: unknown = isRecord(map) ? Reflect.get(map, "addFileCoverage") : undefined;
  if (typeof add === "function") Reflect.apply(add, map, [JSON.parse(json)]);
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
    const entryCache = new Map<string, string | null>();
    let activeScope = "";
    let emptyMap: unknown;
    // platform: Vitest calls getSources and convertCoverage per test; cache pure per-file results
    if (typeof rawGetSources === "function") {
      Reflect.set(provider, "getSources", async (url: unknown, transformResults: unknown, functions: unknown) => {
        const key = typeof url === "string" ? `${activeScope}${url}` : undefined;
        if (key !== undefined && sourceCache.has(key)) return sourceCache.get(key);
        const sources: unknown = await Reflect.apply(rawGetSources, provider, [url, transformResults, functions]);
        if (key !== undefined) sourceCache.set(key, sources);
        return sources;
      });
    }
    if (typeof rawConvert === "function") {
      Reflect.set(provider, "convertCoverage", async (coverage: unknown, projectName: unknown, transformMode: unknown) => {
        const results = isRecord(coverage) && Array.isArray(coverage["result"]) ? coverage["result"] : [];
        if (results.length === 0) {
          if (emptyMap === undefined) emptyMap = await Reflect.apply(rawConvert, provider, [coverage, projectName, transformMode]);
          return emptyMap;
        }
        activeScope = `${String(projectName ?? "")}\u0000${String(transformMode ?? "")}\u0000`;
        const hits: string[] = [];
        const missed: unknown[] = [];
        const missedByPath = new Map<string, string>();
        for (const entry of results) {
          const url = isRecord(entry) ? entry["url"] : undefined;
          const fns = isRecord(entry) ? entry["functions"] : undefined;
          if (typeof url !== "string" || !url.startsWith("file://")) {
            missed.push(entry);
            continue;
          }
          const key = `${activeScope}${url}\u0000${JSON.stringify(fns)}`;
          const cached = entryCache.get(key);
          if (cached !== undefined) {
            if (cached !== null) hits.push(cached);
          } else {
            missed.push(entry);
            missedByPath.set(normalize(fileURLToPath(url)), key);
          }
        }
        const converted: unknown = await Reflect.apply(rawConvert, provider, [{ result: missed }, projectName, transformMode]);
        const produced = new Set<string>();
        for (const file of coverageFilesOf(converted)) {
          produced.add(file);
          const key = missedByPath.get(file);
          const json = key === undefined ? undefined : fileJsonOf(converted, file);
          if (key !== undefined && json !== undefined) entryCache.set(key, json);
        }
        for (const [file, key] of missedByPath) if (!produced.has(file)) entryCache.set(key, null);
        for (const json of hits) addFileJson(converted, json);
        return converted;
      });
    }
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
    provider.reportCoverage = async (options: Parameters<typeof report>[0]) => {
      const root = provider.ctx.config.root;
      const all = provider.options;
      const reports = all.reportsDirectory;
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
        fs.writeFileSync(join(directory, "execution.json"), JSON.stringify(single.coverage));
        provider.coverageFiles = new Map();
        provider.pendingPromises = [];
        fs.mkdirSync(provider.coverageFilesDirectory, { recursive: true });
        provider.options = { ...all, reportsDirectory: directory };
        keep(single);
        await report(options);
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
