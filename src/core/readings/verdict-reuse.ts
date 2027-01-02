import type { Runs } from "../primitives/runs.js";
import type { Verdict } from "../primitives/verdict.js";
import { digest } from "./fact-keys.js";
import { executionContextOf } from "./execution-context.js";
import { isTestMeasures } from "./test-measures.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function pathUses(recordings: readonly string[]): Map<string, Set<string>> {
  const uses = new Map<string, Set<string>>();
  for (const line of recordings.flatMap((text) => text.split("\n"))) {
    const space = line.indexOf(" ");
    if (space < 0) continue;
    const path = line.slice(space + 1);
    uses.set(path, new Set([...(uses.get(path) ?? []), line.slice(0, space)]));
  }
  return uses;
}

export interface ProcessFile {
  readonly name: string;
  readonly text: string;
}

const pidOf = (name: string): string | undefined => /^(?:coverage-)?(\d+)-/.exec(name)?.[1];

export function loadedBeside(recordings: readonly ProcessFile[], coverage: readonly ProcessFile[], test: string, root: string): Set<string> {
  const lines = recordings.map(({ name, text }) => ({ pid: pidOf(name), lines: text.split("\n") }));
  const testers = new Set(lines.filter((each) => each.lines.includes(`load ${test}`)).map((each) => each.pid));
  const beside = new Set<string>();
  for (const each of lines)
    if (!testers.has(each.pid)) for (const line of each.lines) if (line.startsWith("load ")) beside.add(line.slice(5));
  const prefix = `"url":"file://${root}/`;
  for (const { name, text } of coverage) {
    if (testers.has(pidOf(name))) continue;
    for (let at = text.indexOf(prefix); at >= 0; at = text.indexOf(prefix, at + 1)) {
      const end = text.indexOf('"', at + prefix.length);
      if (end > at) beside.add(decodeURIComponent(text.slice(at + prefix.length, end)));
    }
  }
  return beside;
}

export const PACKAGE_KEY = "#package:";

export const ROOT_MARK = "#root";

export function appPath(root: string, path: string): string {
  if (path === ".") return root;
  const own = root.split("/").filter(Boolean).join("/");
  return `${root}/${path.split("/").map((segment) => (segment === ROOT_MARK ? own : segment)).join("/")}`;
}

const MANIFEST = /(?:^|\/)package\.json$/;

export function heldKeys(uses: ReadonlyMap<string, ReadonlySet<string>>, ran: ReadonlyMap<string, readonly number[]>): string[] {
  return [...uses]
    .flatMap(([path, kinds]) => {
      if (kinds.has("package")) return [`${PACKAGE_KEY}${path}`];
      if (kinds.has("read") || kinds.has("list")) return [path];
      const functions = /\.[cm]?[jt]sx?$/.test(path) ? ran.get(path) : undefined;
      if (kinds.has("load")) {
        if (path === "package-lock.json") return [];
        if (MANIFEST.test(path)) return [`${path}#manifest`];
        return [functions === undefined ? path : `${path}#ran:${functions.join(",")}`];
      }
      return [`${path}#kind`];
    })
    .sort();
}

export function heldPath(key: string): {
  readonly path: string;
  readonly kind: boolean;
  readonly ran?: readonly number[];
  readonly manifest?: true;
  readonly package?: string;
} {
  if (key.startsWith(PACKAGE_KEY)) return { path: key, kind: false, package: key.slice(PACKAGE_KEY.length) };
  const mark = key.lastIndexOf("#");
  const mode = mark < 0 ? "" : key.slice(mark + 1);
  if (mode === "kind") return { path: key.slice(0, mark), kind: true };
  if (mode === "manifest") return { path: key.slice(0, mark), kind: false, manifest: true };
  if (mode.startsWith("ran:")) {
    const listed = mode.slice(4);
    return { path: key.slice(0, mark), kind: false, ran: listed === "" ? [] : listed.split(",").map(Number) };
  }
  return { path: key, kind: false };
}

export function verdictOf(text: string): Verdict | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed["check"] !== "string" || typeof parsed["seconds"] !== "number") return null;
  const states = parsed["states"];
  if (!isRecord(states) || !Object.values(states).every((state) => typeof state === "string")) return null;
  const ran = parsed["ran"];
  const listed = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
  if (ran !== undefined && !(isRecord(ran) && Object.values(ran).every(listed))) return null;
  const rawBranches = parsed["branches"];
  const intListed = (value: unknown): value is number[] =>
    Array.isArray(value) && value.every((item) => typeof item === "number" && Number.isInteger(item));
  const isBranchHits = (
    value: unknown,
  ): value is { readonly hit: string[]; readonly missed: string[]; readonly cleanLines?: number[] } =>
    isRecord(value) &&
    listed(value["hit"]) &&
    listed(value["missed"]) &&
    (value["cleanLines"] === undefined || intListed(value["cleanLines"])) &&
    Object.keys(value).every((k) => k === "hit" || k === "missed" || k === "cleanLines");
  if (rawBranches !== undefined && !(isRecord(rawBranches) && Object.values(rawBranches).every(isBranchHits))) return null;
  const execution = parsed["execution"] === undefined ? undefined : executionContextOf(parsed["execution"]);
  if (parsed["execution"] !== undefined && execution === undefined) return null;
  const measures = parsed["measures"];
  if (measures !== undefined && !isTestMeasures(measures)) return null;
  return {
    check: parsed["check"],
    seconds: parsed["seconds"],
    states: Object.fromEntries(Object.entries(states).map(([path, state]) => [path, String(state)])),
    ...(isRecord(ran) ? { ran: Object.fromEntries(Object.entries(ran).flatMap(([module, keys]) => (listed(keys) ? [[module, keys]] : []))) } : {}),
    ...(isRecord(rawBranches)
      ? {
          branches: Object.fromEntries(
            Object.entries(rawBranches).flatMap(([module, hits]) =>
              isBranchHits(hits)
                ? [
                    [
                      module,
                      {
                        hit: hits.hit,
                        missed: hits.missed,
                        ...(hits.cleanLines === undefined ? {} : { cleanLines: hits.cleanLines }),
                      },
                    ],
                  ]
                : [],
            ),
          ),
        }
      : {}),
    ...(execution === undefined ? {} : { execution }),
    ...(measures === undefined ? {} : { measures }),
  };
}

export const RECORDING_FORMAT = 10;

export const KIT_KEY = "#kit";

export const runsScripts = (line: string): boolean => /(?:^|[\s;&|(])(?:npm|yarn|pnpm|bun)(?=[\s;&|)]|$)|(?:^|[\s;&|(])node\s[^;&|]*--run\b/.test(line);

export const runtimeOf = (line: string, runtime: string, scripts: string): string =>
  runsScripts(line) ? digest(JSON.stringify([runtime, scripts])) : runtime;

export const runtimeUnder = (runtime: string, env: Readonly<Record<string, string | undefined>>): string => {
  const names = Object.keys(env).sort();
  return names.length === 0 ? runtime : digest(JSON.stringify(["runtime-env/1", runtime, names.map((name) => [name, env[name] ?? null])]));
};

export const verdictKind = (id: string, line: string, runtime: string, format: number = RECORDING_FORMAT): string =>
  `verdicts/${digest(JSON.stringify([id, line, runtime, format]))}`;

export function keptRuns(passes: ReadonlyMap<string, Verdict | undefined>): { readonly runs: Runs; readonly waiting: readonly string[] } {
  const waiting = [...passes].filter(([, pass]) => pass?.ran === undefined).map(([test]) => test).sort();
  const branchEntries = [...passes].flatMap(([test, pass]) => (pass?.branches === undefined ? [] : [[test, pass.branches] as const]));
  return {
    runs: {
      tests: Object.fromEntries([...passes].flatMap(([test, pass]) => pass?.ran === undefined ? [] : [[test, pass.ran]])),
      ...(branchEntries.length === 0 ? {} : { branches: Object.fromEntries(branchEntries) }),
      contexts: Object.fromEntries([...passes].flatMap(([test, pass]) => pass?.execution === undefined ? [] : [[test, pass.execution]])),
    },
    waiting,
  };
}

type Held = { readonly states: Readonly<Record<string, string>> };

export function holding<T extends Held>(entries: readonly T[], states: ReadonlyMap<string, string>): T | undefined {
  return entries.find((entry) => Object.entries(entry.states).every(([path, state]) => states.get(path) === state));
}

export const heldKey = (entry: Held): string => digest(JSON.stringify(Object.entries(entry.states).sort()));
