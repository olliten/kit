import { heldKey, storedFact, verdictOf } from "./verdict-reuse.js";

const DAY = 24 * 60 * 60 * 1000;
const ENTRY = /^(verdicts\/[0-9a-f]{64})\/([0-9a-f]{64})\.json$/;
// The last part of a day's ref: its date, then the first 16 hex digits of a runtime.
const DAY_REF = /^(\d{4}-\d{2}-\d{2})-[0-9a-f]{16}$/;
const MEGABYTE = 1024 * 1024;

// The refs passes are shared on for a runtime at a time: today's, which a run adds to, then yesterday's, so a run
// just after midnight still finds the day's passes. A pass on another runtime is never shared into this one.
export function sharedRefs(prefix: string, runtime: string, now: number): readonly [string, string] {
  const ref = (time: number): string => `${prefix}/${new Date(time).toISOString().slice(0, 10)}-${runtime.slice(0, 16)}`;
  return [ref(now), ref(now - DAY)];
}

// The prefix today's ref lies under, with its closing slash, and today's date, or null when the ref is no day ref.
function dayOf(today: string): { readonly prefix: string; readonly date: string } | null {
  const at = today.lastIndexOf("/");
  const date = DAY_REF.exec(today.slice(at + 1))?.[1];
  return at < 0 || date === undefined ? null : { prefix: today.slice(0, at + 1), date };
}

// The date of each of these that is a day ref under the prefix, of any runtime; a ref of another form has none.
const datesUnder = (prefix: string, refs: readonly string[]): string[] =>
  refs.flatMap((ref) => {
    const day = ref.startsWith(prefix) ? DAY_REF.exec(ref.slice(prefix.length))?.[1] : undefined;
    return day === undefined ? [] : [day];
  });

const dayBefore = (date: string): string => new Date(Date.parse(date) - DAY).toISOString().slice(0, 10);

// The date of the newest day ref among these under the prefix today's ref lies under, when today's ref is dated more
// than a day past it, as under a clock set ahead; null otherwise, and when there is no such ref. Today's ref itself
// never counts: a run's own earlier addition, under the same clock, says nothing of the date other clones keep.
export function aheadOf(today: string, refs: readonly string[]): string | null {
  const day = dayOf(today);
  if (day === null) return null;
  const others = refs.filter((ref) => ref !== today);
  const newest = datesUnder(day.prefix, others).reduce<string | null>((latest, date) => (latest === null || date > latest ? date : latest), null);
  return newest !== null && newest < dayBefore(day.date) ? newest : null;
}

// The day refs among these that lie under the prefix today's ref lies under, of any runtime, dated before the day
// before today's ref's: a run deletes them, so only today's and yesterday's stay. A ref of another form stays. While
// today's ref is dated more than a day past the newest of them, none is stale, so a clock set ahead deletes nothing.
export function staleRefs(today: string, refs: readonly string[]): string[] {
  const day = dayOf(today);
  if (day === null || aheadOf(today, refs) !== null) return [];
  const yesterday = dayBefore(day.date);
  return refs.filter((ref) => datesUnder(day.prefix, [ref]).some((date) => date < yesterday));
}

// The most bytes of entries a shared ref holds, given `verify.shareLimit` in megabytes: 1024 when not declared.
export const shareBytes = (megabytes: number = 1024): number => megabytes * MEGABYTE;

// The bytes of entries a ref would hold after an addition: the bytes it holds and each added text's.
export const bytesAfter = (held: number, added: readonly { readonly text: string }[]): number =>
  added.reduce((total, entry) => total + new TextEncoder().encode(entry.text).length, held);

// Where a kept pass lies in a shared tree: its kind and key, as the store lays them out without the fan-out.
export const sharedPath = (kind: string, key: string): string => `${kind}/${key}.json`;

// The kind and key in the store of a shared path, or null when the path isn't where a pass lies.
export function sharedPlace(path: string): { readonly kind: string; readonly key: string } | null {
  const match = ENTRY.exec(path);
  return match?.[1] === undefined || match[2] === undefined ? null : { kind: match[1], key: match[2] };
}

// A shared file's kind and key in the store, or null when its path isn't a pass's or its text is not a pass kept
// under that key, as a foreign or torn file wouldn't be.
export function sharedPass(path: string, text: string): { readonly kind: string; readonly key: string } | null {
  const place = sharedPlace(path);
  const verdict = verdictOf(text);
  return place === null || verdict === null || heldKey(verdict) !== place.key ? null : place;
}

// Whether a shared fact's text is of the shape a read writes under its kind, and, where its key names the states it
// holds, as a reach's does, whether they give that key: an entry under another's key is foreign. The text is read
// as it lies, since the root a stored text stands for changes no shape.
export function keptUnder(text: string, fact: { readonly kind: string; readonly key: string; readonly byStates: boolean }): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!storedFact(fact.kind, parsed)) return false;
  if (!fact.byStates) return true;
  const states: unknown = typeof parsed === "object" && parsed !== null && "states" in parsed ? parsed.states : undefined;
  if (typeof states !== "object" || states === null) return false;
  const held = Object.entries(states).flatMap(([path, state]): [string, string][] => (typeof state === "string" ? [[path, state]] : []));
  return held.length === Object.keys(states).length && heldKey({ states: Object.fromEntries(held) }) === fact.key;
}

// The passes a ref's tree lacks, by path: a pass already at a path stays, since a key names the states it holds.
export function unshared(
  held: readonly string[],
  passes: readonly { readonly path: string; readonly text: string }[],
): { readonly path: string; readonly text: string }[] {
  const present = new Set(held);
  return [...new Map(passes.filter((pass) => !present.has(pass.path)).map((pass) => [pass.path, pass])).values()];
}
