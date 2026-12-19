import { isRecord } from "./config-values.js";
import { digest } from "./fact-keys.js";

export type ShardWeights = Readonly<Record<string, number>>;

export function shardOf(text: string | undefined): { readonly index: number; readonly count: number } {
  const match = text === undefined ? null : /^([1-9]\d{0,5})\/([1-9]\d{0,5})$/.exec(text);
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  if (match === null || index > count) throw new Error("shard: write <i>/<n>, whole numbers with 1 <= i <= n.");
  return { index, count };
}

export function shardWeights(input: unknown): ShardWeights {
  if (!isRecord(input) || Object.values(input).some((seconds) => typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0))
    throw new Error("weights: give a JSON object of test paths to seconds, each a finite number from zero.");
  return Object.fromEntries(Object.entries(input).map(([test, seconds]) => [test, Number(seconds)]));
}

export const splitIdentity = (discovery: string, count: number, weights: ShardWeights | undefined): string =>
  digest(JSON.stringify(["shard-split/1", discovery, count, weights === undefined ? null : Object.entries(weights).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]));

export function shardSplit(tests: readonly string[], count: number, weights?: ShardWeights): string[][] {
  const inventory = [...new Set(tests)].sort();
  const known = inventory.flatMap((test) => (weights !== undefined && Object.hasOwn(weights, test) ? [weights[test] ?? 0] : []));
  const mean = known.length === 0 ? 1 : known.reduce((sum, seconds) => sum + seconds, 0) / known.length;
  const weightOf = (test: string): number => (weights === undefined ? 1 : Object.hasOwn(weights, test) ? weights[test] ?? 0 : mean);
  const order = inventory.map((test) => ({ test, weight: weightOf(test) })).sort((a, b) => b.weight - a.weight || (a.test < b.test ? -1 : 1));
  const parts: string[][] = Array.from({ length: count }, () => []);
  const loads = Array.from({ length: count }, () => 0);
  for (const { test, weight } of order) {
    let lightest = 0;
    for (let at = 1; at < count; at++) if ((loads[at] ?? 0) < (loads[lightest] ?? 0)) lightest = at;
    parts[lightest]?.push(test);
    loads[lightest] = (loads[lightest] ?? 0) + weight;
  }
  return parts.map((part) => part.sort());
}
