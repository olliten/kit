import fs from "node:fs";
import * as nodeModule from "node:module";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { threadId } from "node:worker_threads";
import { Buffer } from "node:buffer";

export const readRecorder = {
  location: fileURLToPath(import.meta.url),
};

const directory = process.env["KIT_READS"];
const root = process.env["KIT_ROOT"];
if (directory && root) {
  const out = `${directory}/${process.pid}-${threadId}.txt`;
  const prefix = `${root}/`;
  const own = root.split("/").filter(Boolean);
  const ROOT_MARK = "#root";
  const append = fs.appendFileSync;
  const listing = fs.readdirSync;
  const statOf = fs.statSync;
  const readText = fs.readFileSync;
  // order: read the tests a started process may run before reads are recorded
  const inherited = process.env["KIT_TEST"];
  const listed = process.env["KIT_TESTS"];
  const tests = new Map(
    (listed && !inherited ? fs.readFileSync(listed, "utf8") : "")
      .split("\n")
      .filter(Boolean)
      .map((test) => [`${prefix}${test}`, test]),
  );
  /** @type {Set<string>} */
  const seen = new Set();
  const engine = process.env["KIT_ENGINE"];
  /** @type {string[]} */
  const given = [];
  if (engine) {
    given.push(`${resolve(engine)}/`);
    try {
      given.push(`${fs.realpathSync(engine)}/`);
    } catch {
    }
  }
  const engines = given.filter((at) => !at.startsWith(prefix));
  const installed = new Set(
    given
      .filter((at) => at.startsWith(prefix))
      .map((at) => at.slice(prefix.length, -1))
      .filter((local) => local.split("/").includes("node_modules")),
  );
  const MACHINERY = new Set(["src/substrate/adapters/read-recorder.mjs", "src/substrate/adapters/coverage-provider.mjs"]);
  let loadedKit = false;
  /** @param {string} text */
  const noteKit = (text) => {
    if (loadedKit) return;
    for (const at of engines) {
      if (!text.startsWith(at)) continue;
      const inside = text.slice(at.length);
      if (MACHINERY.has(inside) || inside.split("/").includes("node_modules") || !/\.[cm]?[jt]sx?$/.test(inside)) return;
      loadedKit = true;
      append(out, "load #kit\n");
      return;
    }
  };
  const caller = () => {
    const { stackTraceLimit, prepareStackTrace } = Error;
    Error.stackTraceLimit = 64;
    Error.prepareStackTrace = (_, sites) => sites;
    /** @type {{ stack?: unknown }} */
    const holder = {};
    Error.captureStackTrace(holder);
    const sites = holder.stack;
    Error.stackTraceLimit = stackTraceLimit;
    Error.prepareStackTrace = prepareStackTrace;
    if (!Array.isArray(sites)) return undefined;
    for (const site of sites) {
      const file = typeof site?.getFileName === "function" ? site.getFileName() : undefined;
      if (typeof file === "string" && file !== "" && !file.startsWith("node:") && !file.includes("read-recorder.mjs"))
        return { file, name: typeof site?.getFunctionName === "function" ? site.getFunctionName() : undefined };
    }
    return undefined;
  };
  const LOADERS = /\/node_modules\/(?:vite|vite-node|vitest|@vitest\/[^/]+)\//;
  const PROBES = new Set(["statSync", "lstatSync", "existsSync", "accessSync", "realpathSync", "native", "statfsSync", "stat", "lstat", "access", "realpath", "statfs"]);
  const LISTINGS = new Set(["readdirSync", "opendirSync", "opendir", "readdir"]);
  const COPIES = new Set(["copyFileSync", "copyFile", "cpSync", "cp"]);
  const GLOBS = new Set(["globSync", "glob"]);
  const NPM = /\/node_modules\/npm\//;
  /** @param {string} operation @param {string | undefined} path @returns {string | undefined} */
  const useOf = (operation, path = undefined) => {
    if (PROBES.has(operation)) return "probe";
    const frame = caller();
    const manifest = path !== undefined && /(?:^|\/)package\.json$/.test(path);
    if (frame !== undefined && manifest && NPM.test(frame.file) && !LISTINGS.has(operation)) return "load";
    if (frame !== undefined && LOADERS.test(frame.file)) {
      if (LISTINGS.has(operation) || GLOBS.has(operation)) return undefined;
      const metadata = frame.name === "loadPackageData" || frame.name === "findNearestPackageData" ||
        (/\/node_modules\/vite\//.test(frame.file) && frame.name === "hasWorkspacePackageJSON");
      if (manifest && !metadata) return "read";
      return "load";
    }
    if (LISTINGS.has(operation) || GLOBS.has(operation)) return "list";
    return frame === undefined && !manifest ? "load" : "read";
  };
  /** @param {unknown} path @returns {string | undefined} */
  const resolved = (path) => {
    const given =
      typeof path === "string"
        ? path
        : path instanceof URL
          ? fileURLToPath(path)
          : path instanceof Uint8Array
            ? new TextDecoder().decode(path)
            : undefined;
    if (given === undefined) return undefined;
    return isAbsolute(given) ? resolve(given) : resolve(process.cwd(), given);
  };
  /** @param {unknown} path @returns {string | undefined} */
  const absolute = (path) => {
    const text = resolved(path);
    return text !== undefined && (text === root || text.startsWith(prefix)) ? text : undefined;
  };
  /** @param {string[]} parts @returns {string | undefined} */
  const packageOf = (parts) => {
    const last = parts.lastIndexOf("node_modules");
    const name = parts[last + 1];
    if (name === undefined || name.startsWith(".")) return undefined;
    const end = name.startsWith("@") ? last + 3 : last + 2;
    return parts.length < end ? undefined : parts.slice(0, end).join("/");
  };
  /** @param {string} line */
  const once = (line) => {
    if (seen.has(line)) return;
    seen.add(line);
    append(out, `${line}\n`);
  };
  /** @param {string} use @param {string} text */
  const record = (use, text) => {
    const given = text === root ? "." : text.slice(prefix.length);
    if (given.split("/")[0] === ".git") return;
    /** @type {string[]} */
    const parts = [];
    const spelled = given.split("/");
    for (let at = 0; at < spelled.length; ) {
      if (own.length > 0 && own.every((segment, index) => spelled[at + index] === segment)) {
        parts.push(ROOT_MARK);
        at += own.length;
      } else parts.push(spelled[at++] ?? "");
    }
    const local = parts.join("/");
    if (parts.includes("node_modules")) {
      const at = packageOf(parts);
      if (at === undefined) return;
      if (!installed.has(at)) return once(`package ${at}`);
      if (MACHINERY.has(local.slice(at.length + 1))) return;
    }
    once(`${use} ${local}`);
  };
  /** @param {string} url @param {unknown} result */
  const mappedSources = (url, result) => {
    if (!url.startsWith("file:") || typeof result !== "object" || result === null) return;
    const generated = absolute(new URL(url));
    if (generated === undefined) return;
    const source = Reflect.get(result, "source");
    const text = typeof source === "string" ? source : source instanceof Uint8Array ? new TextDecoder().decode(source) : undefined;
    if (text === undefined) return;
    const maps = [...text.matchAll(/(?:\/\/[#@]|\/\*[#@])\s*sourceMappingURL=data:application\/json(?:;charset=[^;,]+)?;base64,([A-Za-z0-9+/=]+)/g)];
    const encoded = maps.length === 1 ? maps[0]?.[1] : undefined;
    if (encoded === undefined) return;
    try {
      /** @type {unknown} */
      const map = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
      if (typeof map !== "object" || map === null) return;
      const version = Reflect.get(map, "version");
      const sources = Reflect.get(map, "sources");
      const contents = Reflect.get(map, "sourcesContent");
      const mappings = Reflect.get(map, "mappings");
      const sourceRoot = Reflect.get(map, "sourceRoot");
      if (version !== 3 || !Array.isArray(sources) || sources.length === 0 || !Array.isArray(contents) ||
        sources.length !== contents.length || typeof mappings !== "string" || !mappings ||
        (sourceRoot !== undefined && typeof sourceRoot !== "string")) return;
      /** @type {string[]} */
      const originals = [];
      for (let index = 0; index < sources.length; index++) {
        if (typeof sources[index] !== "string" || typeof contents[index] !== "string") return;
        const original = absolute(new URL(sources[index], sourceRoot ? new URL(`${sourceRoot.replace(/\/$/, "")}/`, url) : url));
        if (original === undefined || original === generated || readText(original, "utf8") !== contents[index]) return;
        originals.push(original);
      }
      for (const original of originals) record("read", original);
      record(`source:${encodeURIComponent(JSON.stringify([...new Set(originals.map((path) => path.slice(prefix.length)))].sort()))}`, generated);
    } catch {
    }
  };
  const registerHooks = Reflect.get(nodeModule, "registerHooks");
  if (typeof registerHooks === "function") registerHooks({
    /** @param {string} url @param {unknown} context @param {(url: string, context: unknown) => unknown} nextLoad */
    load(url, context, nextLoad) {
      if (url.startsWith("file:") && new URL(url).pathname.endsWith("/package.json")) {
        const path = absolute(new URL(url));
        if (path !== undefined) record("read", path);
      }
      const result = nextLoad(url, context);
      mappedSources(url, result);
      return result;
    },
  });
  /** @param {string} at @param {string | undefined} files */
  const walk = (at, files) => {
    let entries;
    try {
      entries = listing(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const child = `${at}/${entry.name}`;
      if (entry.isDirectory()) {
        record("list", child);
        walk(child, files);
      } else if (files !== undefined) record(files, child);
    }
  };
  /** @param {string} at */
  const isDirectory = (at) => {
    try {
      return statOf(at).isDirectory();
    } catch {
      return false;
    }
  };
  /** @param {unknown} patterns @param {unknown} options */
  const noteGlob = (patterns, options) => {
    const cwd = typeof options === "object" && options !== null ? Reflect.get(options, "cwd") : undefined;
    const base = typeof cwd === "string" ? resolve(process.cwd(), cwd) : process.cwd();
    for (const pattern of Array.isArray(patterns) ? patterns : [patterns]) {
      if (typeof pattern !== "string") continue;
      const segments = pattern.split("/");
      const magic = segments.findIndex((segment) => /[*?[\]{}!]/.test(segment));
      const fixed = absolute(resolve(base, ...(magic < 0 ? segments : segments.slice(0, magic))));
      if (fixed === undefined) continue;
      if (magic < 0) record("probe", fixed);
      else {
        record("list", fixed);
        walk(fixed, undefined);
      }
    }
  };
  /** @param {unknown} path @param {string} operation @param {unknown[]} rest */
  const note = (path, operation, rest) => {
    if (GLOBS.has(operation)) {
      if (useOf(operation) !== undefined) noteGlob(path, rest[0]);
      return;
    }
    if (engines.length > 0 && !PROBES.has(operation) && !LISTINGS.has(operation) && !operation.startsWith("readlink")) {
      const full = resolved(path);
      if (full !== undefined) noteKit(full);
    }
    const text = absolute(path);
    if (text === undefined) return;
    const use = useOf(operation, text);
    if (use === undefined) return;
    if (COPIES.has(operation) && isDirectory(text)) {
      record("list", text);
      walk(text, use);
      return;
    }
    record(use, text);
    const options = rest[0];
    if (LISTINGS.has(operation) && typeof options === "object" && options !== null && Reflect.get(options, "recursive") === true) walk(text, undefined);
  };
  /**
   * @param {object} target
   * @param {readonly string[]} names
   */
  const wrap = (target, names) => {
    for (const name of names) {
      const original = Reflect.get(target, name);
      if (typeof original !== "function") continue;
      /** @this {unknown} @param {unknown} path @param {unknown[]} rest */
      const wrapped = function (path, ...rest) {
        note(path, name, rest);
        return Reflect.apply(original, this, [path, ...rest]);
      };
      Object.defineProperty(wrapped, "name", { value: original.name });
      Reflect.set(target, name, Object.assign(wrapped, original));
    }
  };
  wrap(fs, [
    "readFileSync", "readdirSync", "opendirSync", "opendir", "statSync", "lstatSync", "existsSync", "accessSync", "openSync", "realpathSync",
    "readlinkSync", "copyFileSync", "cpSync", "statfsSync", "globSync",
    "readFile", "readdir", "stat", "lstat", "access", "open", "createReadStream", "realpath", "readlink", "copyFile", "cp", "statfs", "glob",
  ]);
  wrap(fs.realpathSync, ["native"]);
  wrap(fs.realpath, ["native"]);
  wrap(fs.promises, ["readFile", "readdir", "stat", "lstat", "access", "open", "opendir", "realpath", "readlink", "copyFile", "cp", "statfs", "glob"]);
  nodeModule.syncBuiltinESMExports();

  /** @param {string} test */
  const belongs = (test) => {
    append(out, `test ${test}\n`);
    process.env["KIT_TEST"] = test;
    const coverage = process.env["NODE_V8_COVERAGE"];
    if (coverage) process.env["NODE_V8_COVERAGE"] = `${coverage}/${encodeURIComponent(test)}`;
  };
  if (inherited) append(out, `under ${inherited}\n`);
  else if (tests.size > 0 && process.channel) {
    /** @param {unknown} message */
    const heard = (message) => {
      /** @type {Set<string>} */
      const named = new Set();
      /** @type {Set<unknown>} */
      const visited = new Set();
      /** @type {unknown[]} */
      const pending = [message];
      while (pending.length > 0) {
        const value = pending.pop();
        if (typeof value !== "object" || value === null || visited.has(value)) continue;
        visited.add(value);
        for (const [key, held] of Object.entries(value)) {
          if (key === "files" && Array.isArray(held))
            for (const file of held) {
              const test = typeof file === "string" ? tests.get(file) : undefined;
              if (test !== undefined) named.add(test);
            }
          pending.push(held);
        }
      }
      if (named.size === 0) return;
      process.off("message", heard);
      if (named.size === 1) for (const test of named) belongs(test);
      else for (const test of named) append(out, `test ${test}\n`);
    };
    process.on("message", heard);
  }
}
