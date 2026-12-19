import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getHeapStatistics } from "node:v8";

/** @typedef {(name: string) => Promise<Record<string, unknown>>} Load */
/** @typedef {{ isMain(moduleUrl: string, entry?: string): boolean; load(engineRoot: string, modules: readonly string[]): Promise<Record<string, unknown>>; run(launcherUrl: string, module: string, name: string): Promise<void>; heapFlag(execArgv: readonly string[], nodeOptions: string, limitBytes: number): string | null }} SourceLoader */

// cost: a first read of a large app holds near 2 GB in the compiler's checked program
const HEAP_MB = 4096;

// platform: Node runs no TypeScript, so the loader that reaches Kit's modules is JavaScript
/**
 * @template T
 * @param {string} engineRoot
 * @param {(load: Load) => Promise<T>} use
 * @returns {Promise<T>}
 */
async function withKit(engineRoot, use) {
  const { createServer } = await import("vite");
  const { ViteNodeServer } = await import("vite-node/server");
  const { ViteNodeRunner } = await import("vite-node/client");
  const server = await createServer({
    root: engineRoot,
    configFile: false,
    envFile: false,
    css: { postcss: { plugins: [] } },
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  try {
    const loader = new ViteNodeServer(server, {
      deps: { external: ["typescript", "mdast-util-from-markdown"] },
    });
    const runner = new ViteNodeRunner({
      root: engineRoot,
      base: server.config.base,
      fetchModule: (id) => loader.fetchModule(id),
      resolveId: (id, importer) => loader.resolveId(id, importer),
    });
    return await use((name) => runner.executeFile(join(engineRoot, name)));
  } finally {
    await server.close();
  }
}

/** @type {SourceLoader} */
export const sourceLoader = {
  isMain(moduleUrl, entry = process.argv[1]) {
    if (entry === undefined) return false;
    return realpathSync(entry) === realpathSync(fileURLToPath(moduleUrl));
  },
  load(engineRoot, modules) {
    return withKit(engineRoot, async (load) => {
      /** @type {Record<string, unknown>} */
      const exports = {};
      for (const module of modules) Object.assign(exports, await load(module));
      return exports;
    });
  },
  heapFlag(execArgv, nodeOptions, limitBytes) {
    if ([...execArgv, ...nodeOptions.split(/\s+/)].some((each) => each.startsWith("--max-old-space-size"))) return null;
    return limitBytes >= HEAP_MB * 1024 * 1024 ? null : `--max-old-space-size=${HEAP_MB}`;
  },
  async run(launcherUrl, module, name) {
    const flag = sourceLoader.heapFlag(process.execArgv, process.env["NODE_OPTIONS"] ?? "", getHeapStatistics().heap_size_limit);
    if (flag !== null) {
      const child = spawnSync(process.execPath, [flag, ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
      process.exitCode = child.status ?? 1;
      return;
    }
    const engineRoot = decodeURIComponent(new URL("..", launcherUrl).pathname).replace(/\/$/, "");
    await withKit(engineRoot, async (load) => {
      const command = Reflect.get(await load(module), name);
      if (typeof command !== "function") throw new Error(`${module} exports no ${name}.`);
      const { terminalInput } = await load("src/substrate/adapters/terminal-input.ts");
      const response = await command({ engineRoot, args: process.argv.slice(2), cwd: process.cwd() }, terminalInput);
      process.stdout.write(String(Reflect.get(response, "stdout")));
      process.stderr.write(String(Reflect.get(response, "stderr")));
      process.exitCode = Number(Reflect.get(response, "exitCode"));
    });
  },
};
