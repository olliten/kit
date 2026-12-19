export type Measures = Readonly<Record<string, number>>;

const field = (record: unknown, name: string): unknown =>
  typeof record === "object" && record !== null ? Reflect.get(record, name) : undefined;
const counts = (value: unknown, least: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= least;

const SIZES = new Set(["lines", "statements", "own"]);

export function measuresOf(record: unknown): Measures {
  const lines = field(record, "lines");
  const statements = field(record, "statements");
  const calls = field(record, "calls");
  const named = field(record, "measures");
  return {
    ...(typeof named === "object" && named !== null && !Array.isArray(named)
      ? Object.fromEntries(Object.entries(named).filter(([name, value]) => !SIZES.has(name) && counts(value, 0)))
      : {}),
    ...(counts(lines, 1) ? { lines } : {}),
    ...(counts(statements, 0) && counts(calls, 0) && calls <= statements ? { statements, own: statements - calls } : {}),
  };
}

const paired = (now: Measures, base: Measures): [string, number, number][] =>
  Object.entries(now).flatMap(([name, value]) => {
    const recorded = base[name];
    return recorded === undefined ? [] : [[name, value, recorded]];
  });

const held = (name: string): boolean => name !== "statements";

export const unrecorded = (now: Measures, base: Measures): boolean =>
  Object.keys(now).some((name) => base[name] === undefined);

export const exceeds = (now: Measures, base: Measures): boolean =>
  paired(now, base).some(([name, value, recorded]) => held(name) && value > recorded);
export const reduces = (now: Measures, base: Measures): boolean =>
  paired(now, base).some(([name, value, recorded]) => held(name) && value < recorded);

export const shrunk = (now: Measures, base: Measures): string | undefined =>
  paired(base, now).find(([, recorded, value]) => value < recorded)?.[0];

export function widens(candidate: unknown, reference: unknown): boolean {
  const asked = measuresOf(candidate);
  const approved = measuresOf(reference);
  return unrecorded(asked, approved) || unrecorded(approved, asked) ||
    paired(asked, approved).some(([, value, recorded]) => value > recorded);
}

export function recordedEntry(entry: unknown, now: Measures): Record<string, unknown> {
  const { own, lines, statements } = now;
  const named = Object.entries(now).filter(([name]) => !SIZES.has(name));
  return {
    ...(typeof entry === "object" && entry !== null ? entry : {}),
    ...(lines === undefined ? {} : { lines }),
    ...(statements === undefined ? {} : { statements }),
    ...(own === undefined || statements === undefined ? {} : { calls: statements - own }),
    ...(named.length === 0 ? {} : { measures: Object.fromEntries(named) }),
  };
}

export function tightenedEntry(entry: unknown, now: Measures): unknown {
  const base = measuresOf(entry);
  if (Object.keys(now).length === 0 || unrecorded(now, base) || typeof entry !== "object" || entry === null) return entry;
  return recordedEntry(entry, Object.fromEntries(
    Object.entries(base).map(([name, recorded]) => [name, Math.min(now[name] ?? recorded, recorded)]),
  ));
}
