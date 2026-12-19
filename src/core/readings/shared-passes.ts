import { heldKey, verdictOf } from "./verdict-reuse.js";

const DAY = 24 * 60 * 60 * 1000;
const ENTRY = /^(verdicts\/[0-9a-f]{64})\/([0-9a-f]{64})\.json$/;

export function sharedRefs(prefix: string, runtime: string, now: number): readonly [string, string] {
  const ref = (time: number): string => `${prefix}/${new Date(time).toISOString().slice(0, 10)}-${runtime.slice(0, 16)}`;
  return [ref(now), ref(now - DAY)];
}

export const sharedPath = (kind: string, key: string): string => `${kind}/${key}.json`;

export function sharedPlace(path: string): { readonly kind: string; readonly key: string } | null {
  const match = ENTRY.exec(path);
  return match?.[1] === undefined || match[2] === undefined ? null : { kind: match[1], key: match[2] };
}

export function sharedPass(path: string, text: string): { readonly kind: string; readonly key: string } | null {
  const place = sharedPlace(path);
  const verdict = verdictOf(text);
  return place === null || verdict === null || heldKey(verdict) !== place.key ? null : place;
}

export function unshared(
  held: readonly string[],
  passes: readonly { readonly path: string; readonly text: string }[],
): { readonly path: string; readonly text: string }[] {
  const present = new Set(held);
  return [...new Map(passes.filter((pass) => !present.has(pass.path)).map((pass) => [pass.path, pass])).values()];
}
