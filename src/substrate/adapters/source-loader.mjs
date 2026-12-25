import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getHeapStatistics } from "node:v8";

                                                               
                               
                                                     
                                                                                         
                                                                        
                                                                           
                                                                                                
 

// cost: a first read of a large app holds near 2 GB in the compiler's checked program
const HEAP_MB = 4096;

// platform: Node strips no types under node_modules, so consumers run this module's .mjs twin
async function withKit   (engineRoot        , use                            )             {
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

export const sourceLoader               = {
  isMain(moduleUrl, entry = process.argv[1]) {
    if (entry === undefined) return false;
    return realpathSync(entry) === realpathSync(fileURLToPath(moduleUrl));
  },
  load(engineRoot, modules) {
    return withKit(engineRoot, async (load) => {
      const exports                          = {};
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
  async dispatch(launcherUrl, argv) {
    if (argv === undefined) {
      const flag = sourceLoader.heapFlag(process.execArgv, process.env["NODE_OPTIONS"] ?? "", getHeapStatistics().heap_size_limit);
      if (flag !== null) {
        const child = spawnSync(process.execPath, [flag, ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
        const code = child.status ?? 1;
        process.exitCode = code;
        return code;
      }
    }
    const engineRoot = decodeURIComponent(new URL("..", launcherUrl).pathname).replace(/\/$/, "");
    const code = await withKit(engineRoot, async (load) => {
      const { cliDispatch } = await load("src/core/readings/cli-dispatch.ts");
      if (typeof cliDispatch !== "function") throw new Error("cli-dispatch exports no cliDispatch.");
      const cwd = process.cwd();
      const plan                          = cliDispatch(argv ?? process.argv.slice(2), existsSync(join(cwd, "kit/config.md")));
      if (plan["kind"] === "help") {
        process.stdout.write(String(plan["text"]));
        return 0;
      }
      if (plan["kind"] === "error") {
        process.stderr.write(String(plan["message"]));
        return 2;
      }
      const module = String(plan["module"]);
      const name = String(plan["export"]);
      const command = Reflect.get(await load(module), name);
      if (typeof command !== "function") throw new Error(`${module} exports no ${name}.`);
      const { terminalInput } = await load("src/substrate/adapters/terminal-input.ts");
      const response = await command({ engineRoot, args: plan["args"], cwd }, terminalInput);
      process.stdout.write(String(Reflect.get(response, "stdout")));
      process.stderr.write(String(Reflect.get(response, "stderr")));
      return Number(Reflect.get(response, "exitCode"));
    });
    if (argv === undefined) process.exitCode = code;
    return code;
  },
};
