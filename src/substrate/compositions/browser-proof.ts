import type { BrowserCapturedScript, BrowserContextRecord } from "../../core/primitives/browser-execution.js";
import { type BrowserSourceMap, browserEvidenceOf, browserSourceMapOf } from "../../core/readings/browser-function-evidence.js";
import { browserMapOf } from "../../core/readings/browser-map.js";
import { normalizedPath } from "../../core/readings/config-values.js";
import { digest } from "../../core/readings/fact-keys.js";
import type { BrowserCaptureSession } from "../adapters/browser-capture.js";
import { processes } from "../adapters/processes.js";
import { textFiles } from "../adapters/text-files.js";

export interface BrowserProof {
  readonly done: () => Promise<void>;
}

export interface BrowserProofEnvironment {
  readonly coverage: string | undefined;
  readonly test: string | undefined;
  readonly runtime: string | undefined;
  readonly functions?: string | undefined;
  readonly root?: string | undefined;
}

export function browserProofEnvironment(): BrowserProofEnvironment {
  return {
    coverage: processes.environment("KIT_COVERAGE"),
    test: processes.environment("KIT_TEST"),
    runtime: processes.environment("KIT_RUNTIME"),
    functions: processes.environment("KIT_FUNCTIONS"),
    root: processes.environment("KIT_ROOT"),
  };
}

export function recordBrowserProof(
  session: BrowserCaptureSession | undefined,
  options: { readonly maps: string },
  environment: BrowserProofEnvironment = browserProofEnvironment(),
): BrowserProof {
  const { coverage, test, runtime, functions, root } = environment;
  if (!coverage || !test || !runtime || session === undefined) return { done: async () => {} };
  return {
    async done() {
      const captured = await session.take();
      let complete = captured.complete;
      const mapsPath = options.maps.startsWith("/") || !root ? options.maps : normalizedPath(`${root}/${options.maps}`);
      let maps: ReturnType<typeof browserMapOf>;
      try {
        maps = textFiles.exists(mapsPath) ? browserMapOf(JSON.parse(textFiles.read(mapsPath))) : undefined;
      } catch {
        maps = undefined;
      }
      let inventory: unknown;
      try {
        inventory = functions && textFiles.exists(functions) ? JSON.parse(textFiles.read(functions)) : undefined;
      } catch {
        inventory = undefined;
      }
      let loaded: readonly string[] = [];
      let lcov = "";
      if (maps === undefined || inventory === undefined || !root) {
        complete = false;
      } else {
        const byHash = new Map(maps.scripts.map((entry) => [entry.scriptHash, entry]));
        const parsedMaps = new Map<string, BrowserSourceMap | undefined>();
        const fileTexts = new Map<string, string>();
        const probedPackages = new Set<string>();
        const matched: { readonly script: BrowserCapturedScript; readonly map: BrowserSourceMap }[] = [];
        for (const script of captured.scripts) {
          const entry = byHash.get(digest(script.source));
          if (entry === undefined) {
            if (script.url === "" || maps.external.some((prefix) => script.url.startsWith(prefix))) continue;
            complete = false;
            continue;
          }
          const cacheKey = `${entry.base}\u0000${entry.map}`;
          if (!parsedMaps.has(cacheKey)) {
            const mapPath = `${root}/${entry.map}`;
            let parsed: BrowserSourceMap | undefined;
            try {
              parsed = textFiles.exists(mapPath)
                ? browserSourceMapOf(JSON.parse(textFiles.read(mapPath)), entry.base)
                : undefined;
            } catch {
              parsed = undefined;
            }
            parsedMaps.set(cacheKey, parsed);
          }
          const sourceMap = parsedMaps.get(cacheKey);
          if (sourceMap === undefined) {
            complete = false;
            continue;
          }
          for (const pkg of sourceMap.packages) {
            if (probedPackages.has(pkg)) continue;
            probedPackages.add(pkg);
            textFiles.exists(`${root}/${pkg}`);
          }
          for (const file of sourceMap.files) {
            if (fileTexts.has(file)) continue;
            const filePath = `${root}/${file}`;
            if (textFiles.exists(filePath)) fileTexts.set(file, textFiles.read(filePath));
          }
          matched.push({ script, map: sourceMap });
        }
        const evidence = browserEvidenceOf(matched, inventory, fileTexts);
        complete = complete && evidence.complete;
        loaded = evidence.loaded;
        lcov = evidence.lcov;
      }
      const record: BrowserContextRecord = { complete, loaded, runtime };
      const directory = `${coverage}/${encodeURIComponent(test)}`;
      textFiles.directory(directory);
      textFiles.write(`${directory}/browser.lcov`, lcov);
      textFiles.write(`${directory}/browser-context.json`, JSON.stringify(record));
    },
  };
}
