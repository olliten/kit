// A finding's sizes by name, each an integer that its baseline entry records and that may only shrink.
export type Measures = Readonly<Record<string, number>>;

const field = (record: unknown, name: string): unknown =>
  typeof record === "object" && record !== null ? Reflect.get(record, name) : undefined;
const counts = (value: unknown, least: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= least;

// The fields baselines have always held their sizes in, which every other measure is recorded beside.
const SIZES = new Set(["lines", "statements", "own"]);

// The measures a finding or a baseline entry records, in the fields baselines have always held: a legacy
// function's lines, and a legacy module's statements with its own, those that are not calls into placed code,
// held as its statements and calls. Any other measure, such as one a test recorded, is held by its name under
// `measures`. A field that is not such a count records nothing.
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

// Each measure `now` and `base` both record, with the two values.
const paired = (now: Measures, base: Measures): [string, number, number][] =>
  Object.entries(now).flatMap(([name, value]) => {
    const recorded = base[name];
    return recorded === undefined ? [] : [[name, value, recorded]];
  });

// A legacy module's statements may grow by calls into placed code, so they alone are recorded but not held.
const held = (name: string): boolean => name !== "statements";

// Whether `now` measures something `base` records nothing for, which is new debt.
export const unrecorded = (now: Measures, base: Measures): boolean =>
  Object.keys(now).some((name) => base[name] === undefined);

// Whether a held measure of `now` is above, or below, what `base` records.
export const exceeds = (now: Measures, base: Measures): boolean =>
  paired(now, base).some(([name, value, recorded]) => held(name) && value > recorded);
export const reduces = (now: Measures, base: Measures): boolean =>
  paired(now, base).some(([name, value, recorded]) => held(name) && value < recorded);

// The first measure `base` records that `now` records less of.
export const shrunk = (now: Measures, base: Measures): string | undefined =>
  paired(base, now).find(([, recorded, value]) => value < recorded)?.[0];

// Whether a candidate entry's budget exceeds an approved one: it records a measure the reference does not, lacks
// one the reference records, or records any more.
export function widens(candidate: unknown, reference: unknown): boolean {
  const asked = measuresOf(candidate);
  const approved = measuresOf(reference);
  return unrecorded(asked, approved) || unrecorded(approved, asked) ||
    paired(asked, approved).some(([, value, recorded]) => value > recorded);
}

// An entry recording `now` in the fields baselines hold, beside what else `entry` carries, such as its reason: a
// module's own statements are held as the calls its statements make into placed code.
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

// What the baseline keeps for an entry: the smaller of each measure it records and the finding measures now,
// in the fields it already holds, so a size that shrank can't grow back. An entry recording none of them is
// kept as it is, since adding them would record what never passed, and a measure the finding no longer holds
// keeps what the entry records, since dropping it would widen the budget.
export function tightenedEntry(entry: unknown, now: Measures): unknown {
  const base = measuresOf(entry);
  if (Object.keys(now).length === 0 || unrecorded(now, base) || typeof entry !== "object" || entry === null) return entry;
  return recordedEntry(entry, Object.fromEntries(
    Object.entries(base).map(([name, recorded]) => [name, Math.min(now[name] ?? recorded, recorded)]),
  ));
}
