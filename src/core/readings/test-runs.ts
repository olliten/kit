import type { CompilerFacts } from "../primitives/compiler-facts.js";
import type { KitConfig } from "../primitives/default-config.js";
import type { SnapshotFile } from "../primitives/file.js";
import { coverageReport } from "./coverage-report.js";
import { placementOf } from "./placement-of.js";
import { twinOf } from "./stripped-check.js";

type NamedFunction = NonNullable<CompilerFacts["projects"][number]["functions"]>[number];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// platform: V8 counts raw offsets in the code as it ran, so transformed code is left to LCOV
function rawRuns(
  text: string,
  local: (file: string) => string,
  texts: ReadonlyMap<string, string>,
  named: ReadonlySet<string>,
): Map<string, Set<string>> {
  const ran = new Map<string, Set<string>>();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return ran;
  }
  const results = isRecord(parsed) && Array.isArray(parsed["result"]) ? parsed["result"] : [];
  for (const result of results) {
    const url = isRecord(result) ? result["url"] : undefined;
    const functions = isRecord(result) ? result["functions"] : undefined;
    if (typeof url !== "string" || !url.startsWith("file://") || !Array.isArray(functions)) continue;
    const module = local(decodeURIComponent(new URL(url).pathname));
    const source = texts.get(module);
    if (source === undefined) continue;
    for (const fn of functions) {
      const name = isRecord(fn) ? fn["functionName"] : undefined;
      const ranges = isRecord(fn) ? fn["ranges"] : undefined;
      const first: unknown = Array.isArray(ranges) ? ranges[0] : undefined;
      const start = isRecord(first) ? first["startOffset"] : undefined;
      const count = isRecord(first) ? first["count"] : undefined;
      if (typeof name !== "string" || !name || typeof start !== "number" || typeof count !== "number" || count === 0) continue;
      const key = `${name}@${source.slice(0, start).split("\n").length}`;
      if (named.has(`${module}:${key}`)) ran.set(module, new Set([...(ran.get(module) ?? []), key]));
    }
  }
  return ran;
}

export function testRuns(
  reports: readonly { readonly test: string; readonly lcov: readonly string[]; readonly v8: readonly string[] }[],
  files: readonly SnapshotFile[],
  root: string,
  { srcRoot, layerNames, stripped = [] }: Pick<KitConfig, "srcRoot" | "layerNames" | "stripped">,
  functions: readonly NamedFunction[] = [],
  texts: ReadonlyMap<string, string> = new Map(),
): { readonly test: string; readonly ran: Readonly<Record<string, readonly string[]>> }[] {
  const placed = new Set(
    files.filter((file) => file.type === "source" && placementOf(file.path, srcRoot, layerNames).placed).map((file) => file.path),
  );
  const named = new Set(functions.map((fn) => `${fn.file}:${fn.name}@${fn.line}`));
  const twins = new Map(stripped.flatMap((module) => {
    const twin = twinOf(module);
    return twin === undefined ? [] : [[twin, module] as const];
  }));
  const local = (file: string): string => {
    const path = file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file;
    return twins.get(path) ?? path;
  };
  return [...reports]
    .sort((a, b) => (a.test < b.test ? -1 : a.test > b.test ? 1 : 0))
    .map(({ test, lcov, v8 }) => {
      const modules = new Map<string, Set<string>>();
      const add = (module: string, key: string): void => {
        if (placed.has(module)) modules.set(module, new Set([...(modules.get(module) ?? []), key]));
      };
      for (const report of lcov.flatMap(coverageReport))
        for (const fn of report.functions) if (fn.count > 0) add(local(report.file), `${fn.name}@${fn.line}`);
      for (const text of v8) for (const [module, keys] of rawRuns(text, local, texts, named)) for (const key of keys) add(module, key);
      const ran = [...modules].filter(([, keys]) => keys.size > 0).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return { test, ran: Object.fromEntries(ran.map(([module, keys]) => [module, [...keys].sort()])) };
    });
}
