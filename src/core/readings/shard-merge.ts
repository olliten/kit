import type { ShardEntry, ShardRecord } from "../primitives/shard-record.js";
import { isRecord, isTexts } from "./config-values.js";
import { digest } from "./fact-keys.js";
import { heldKey, verdictOf } from "./verdict-reuse.js";

const OUTCOMES: readonly ShardEntry["outcome"][] = ["passed", "unrecorded", "invalidated", "failed"];
const outcomeOf = (value: unknown): ShardEntry["outcome"] | undefined => OUTCOMES.find((outcome) => outcome === value);
const isHex = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{40,64}$/.test(value);
const isName = (value: unknown): value is string => typeof value === "string" && value !== "";

function entryOf(value: unknown): ShardEntry {
  const outcome = isRecord(value) ? outcomeOf(value["outcome"]) : undefined;
  if (!isRecord(value) || !isName(value["id"]) || outcome === undefined) throw new Error("shard record: each entry names its check and an outcome.");
  const { id, test, seconds, pass } = value;
  if (test !== undefined && (!isName(test) || id !== `test:${test}`)) throw new Error(`shard record: ${id} names its test apart from its id.`);
  if (seconds !== undefined && (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0)) throw new Error(`shard record: ${id} has no seconds.`);
  if ((outcome === "passed") !== (pass !== undefined)) throw new Error(`shard record: ${id} keeps a pass exactly when it passed with one.`);
  if (pass !== undefined) {
    if (!isRecord(pass) || !isName(pass["kind"]) || !isName(pass["key"]) || typeof pass["text"] !== "string")
      throw new Error(`shard record: ${id} keeps its pass as a kind, key and text.`);
    const verdict = verdictOf(pass["text"]);
    if (verdict === null || verdict.check !== id || heldKey(verdict) !== pass["key"]) throw new Error(`shard record: ${id} keeps a pass that is not its own.`);
  }
  return {
    id,
    outcome,
    ...(test === undefined ? {} : { test }),
    ...(seconds === undefined ? {} : { seconds }),
    ...(isRecord(pass) ? { pass: { kind: String(pass["kind"]), key: String(pass["key"]), text: String(pass["text"]) } } : {}),
  };
}

export function runEnvKeys(text: string | undefined): string[] {
  const keys = text === undefined || text === "" ? [] : text.split(",").map((key) => key.trim());
  if (keys.some((key) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))) throw new Error("env-keys: give environment variable names, separated by commas.");
  return [...new Set(keys)].sort();
}

export const runEnv = (keys: readonly string[], values: Readonly<Record<string, string | undefined>>): { readonly keys: readonly string[]; readonly digest: string } => {
  const sorted = [...new Set(keys)].sort();
  return { keys: sorted, digest: digest(JSON.stringify(["run-env/1", sorted.map((key) => [key, (Object.hasOwn(values, key) ? values[key] : undefined) ?? null])])) };
};

export function shardRecordOf(text: string): ShardRecord {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("shard record: not JSON.");
  }
  if (!isRecord(value) || value["version"] !== 1 || !isHex(value["commit"]) || !isHex(value["tree"]) || !isName(value["discovery"]) || !isName(value["split"]))
    throw new Error("shard record: declare version 1, a commit, a tree, the discovery and the split.");
  const shard = value["shard"];
  const index = isRecord(shard) ? shard["index"] : undefined;
  const count = isRecord(shard) ? shard["count"] : undefined;
  if (!Number.isInteger(index) || !Number.isInteger(count) || Number(index) < 1 || Number(index) > Number(count))
    throw new Error("shard record: its shard is <i>/<n> with 1 <= i <= n.");
  const entries = value["entries"];
  if (!Array.isArray(entries)) throw new Error("shard record: it lists its entries.");
  const env = value["env"];
  if (!isRecord(env) || !isTexts(env["keys"]) || !isName(env["digest"])) throw new Error("shard record: it names the run environment's keys and digest.");
  return {
    version: 1,
    commit: value["commit"],
    tree: value["tree"],
    shard: { index: Number(index), count: Number(count) },
    discovery: value["discovery"],
    split: value["split"],
    env: { keys: [...env["keys"]], digest: env["digest"] },
    entries: entries.map(entryOf),
  };
}

export interface MergeHere {
  readonly commit: string;
  readonly tree: string;
  readonly discovery: string;
  readonly env: { readonly keys: readonly string[]; readonly digest: string };
  readonly tests: readonly string[];
  readonly checks: readonly string[];
}

export function shardMerge(records: readonly ShardRecord[], here: MergeHere): { readonly problems: readonly string[]; readonly entries: readonly ShardEntry[] } {
  const problems: string[] = [];
  const [first] = records;
  if (first === undefined) return { problems: ["merge: no shard records."], entries: [] };
  const count = first.shard.count;
  const named = (record: ShardRecord): string => `shard ${record.shard.index}/${record.shard.count}`;
  for (const record of records) if (record.shard.count !== count) problems.push(`${named(record)} split into ${record.shard.count}, not ${count}.`);
  for (let index = 1; index <= count; index++) {
    const these = records.filter((record) => record.shard.index === index && record.shard.count === count).length;
    if (these === 0) problems.push(`missing shard ${index}/${count}.`);
    if (these > 1) problems.push(`duplicated shard ${index}/${count}: ${these} records.`);
  }
  for (const record of records) {
    if (record.commit !== here.commit) problems.push(`${named(record)} ran on commit ${record.commit}, not ${here.commit}.`);
    if (record.tree !== here.tree) problems.push(`${named(record)} ran on tree ${record.tree}, not ${here.tree}.`);
    if (record.discovery !== here.discovery) problems.push(`${named(record)} took another discovery than this one.`);
    if (JSON.stringify(record.env.keys) !== JSON.stringify(here.env.keys) || record.env.digest !== here.env.digest)
      problems.push(`foreign env in ${named(record)}: it ran under ${record.env.keys.join(",") || "no keys"} at ${record.env.digest}, not the env this merge requires.`);
    if (record.split !== first.split) problems.push(`${named(record)} took another split than ${named(first)}.`);
  }
  const owners = new Map<string, { entry: ShardEntry; record: ShardRecord }[]>();
  for (const record of records)
    for (const entry of record.entries) owners.set(entry.id, [...(owners.get(entry.id) ?? []), { entry, record }]);
  const expected = [...new Set([...here.checks, ...here.tests.map((test) => `test:${test}`)])];
  const known = new Set(expected);
  for (const [id, owned] of owners) if (!known.has(id)) problems.push(`foreign ${id} in ${owned.map(({ record }) => named(record)).join(", ")}.`);
  const entries: ShardEntry[] = [];
  for (const id of expected.sort()) {
    const owned = owners.get(id) ?? [];
    const [only] = owned;
    if (only === undefined) problems.push(`missing ${id}: no shard ran it.`);
    else if (owned.length > 1) problems.push(`duplicated ${id} in ${owned.map(({ record }) => named(record)).join(", ")}.`);
    else if (only.entry.outcome === "failed" || only.entry.outcome === "invalidated") problems.push(`${only.entry.outcome} ${id} in ${named(only.record)}.`);
    else entries.push(only.entry);
  }
  return { problems, entries };
}
