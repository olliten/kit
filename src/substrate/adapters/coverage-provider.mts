import fs from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const installed = async () => (await import("@vitest/coverage-v8")).default;

/** @param {"startCoverage" | "takeCoverage" | "stopCoverage"} name */
const forwarded = (name) => async () => (await installed())[name]?.();

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** @param {unknown} coverage */
const scriptsOf = (coverage) => {
  const results = isRecord(coverage) && Array.isArray(coverage["result"]) ? coverage["result"] : [];
  /** @type {string[]} */
  const files = [];
  for (const result of results) {
    const url = isRecord(result) ? result["url"] : undefined;
    if (typeof url === "string" && url.startsWith("file://")) files.push(fileURLToPath(url.replace(/[?#].*$/, "")));
  }
  return [...new Set(files)].sort();
};

// platform: Vitest sends each task's meta back from the test's process, as data
/** @param {unknown} task @returns {unknown[]} */
const recordedMeasures = (task) => {
  if (!isRecord(task)) return [];
  const meta = task["meta"];
  const own = isRecord(meta) && meta["kitMeasures"] !== undefined ? [meta["kitMeasures"]] : [];
  const tasks = task["tasks"];
  return [...own, ...(Array.isArray(tasks) ? tasks.flatMap(recordedMeasures) : [])];
};

/**
 * @typedef {{
 *   readonly location: string,
 *   getProvider(): Promise<{
 *     initialize(context: unknown): void,
 *     onAfterSuiteRun(meta: unknown): void,
 *     reportCoverage(options?: unknown): Promise<void>,
 *   }>,
 * }} CoverageProvider
 */
/** @type {CoverageProvider} */
export const coverageProvider = {
  location: fileURLToPath(import.meta.url),
  async getProvider() {
    const provider = await (await installed()).getProvider();
    const keep = provider.onAfterSuiteRun.bind(provider);
    const report = provider.reportCoverage.bind(provider);
    /** @typedef {Parameters<typeof keep>[0]} Meta */
    const files = () => provider.ctx.state.getFiles().map((task) => ({ file: task.filepath, state: task.result?.state, measures: recordedMeasures(task) }));
    /** @type {Map<string, Meta[]>} */
    const runs = new Map();
    /** @param {Meta} meta */
    provider.onAfterSuiteRun = (meta) => {
      const tests = new Set(files().map(({ file }) => file));
      const own = scriptsOf(meta.coverage).filter((file) => tests.has(file));
      const test = own.length === 1 ? own[0] : undefined;
      if (test !== undefined) runs.set(test, [...(runs.get(test) ?? []), meta]);
    };
    /** @param {Parameters<typeof report>[0]} options */
    provider.reportCoverage = async (options) => {
      const root = provider.ctx.config.root;
      const all = provider.options;
      const reports = all.reportsDirectory;
      fs.mkdirSync(reports, { recursive: true });
      fs.writeFileSync(join(reports, "batch.json"), JSON.stringify({ errors: provider.ctx.state.getUnhandledErrors().length }));
      for (const { file, state, measures } of files()) {
        const test = relative(root, file);
        const directory = join(reports, encodeURIComponent(test));
        fs.mkdirSync(directory, { recursive: true });
        if (measures.length > 0) fs.writeFileSync(join(directory, "measures.json"), JSON.stringify(measures));
        const [meta, ...more] = runs.get(file) ?? [];
        const single = more.length === 0 ? meta : undefined;
        fs.writeFileSync(join(directory, "run.json"), JSON.stringify({ test, state: state ?? null, scripts: single === undefined ? null : scriptsOf(single.coverage) }));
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
