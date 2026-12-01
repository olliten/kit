import type { MeasureCeilings } from "../primitives/default-config.js";
import { isRecord } from "./config-values.js";
import type { Measures } from "./measures.js";

// The ceilings an app declares for its named measures. A ceiling is a whole number from zero, since a measure that
// must stay absent, such as a count of copies, has a ceiling of zero. The names are open: a measure is named by
// what records it, not by Kit.
export function configuredCeilings(declaration: unknown): MeasureCeilings {
  if (!isRecord(declaration))
    throw new Error("Declare measures as a mapping from each measure's name to its ceiling, such as {lines: {ceiling: 120}}.");
  return Object.fromEntries(
    Object.entries(declaration).map(([name, row]) => {
      const ceiling = isRecord(row) ? row["ceiling"] : undefined;
      if (
        name.trim() === "" || !isRecord(row) || Object.keys(row).some((key) => key !== "ceiling") ||
        typeof ceiling !== "number" || !Number.isInteger(ceiling) || ceiling < 0
      )
        throw new Error(`Declare measures.${name} as {ceiling: <whole number from zero>}, such as {ceiling: 0}.`);
      return [name, { ceiling }];
    }),
  );
}

const ceilingOf = (ceilings: MeasureCeilings, name: string): number | undefined =>
  Object.hasOwn(ceilings, name) ? ceilings[name]?.ceiling : undefined;

// Whether every measure a finding holds has a ceiling and is within it. Such a finding needs no baseline entry,
// since the config, not the baseline, says how much of it is allowed. A measure with no ceiling is never admitted,
// so it stays new debt until the baseline records it.
export const admitted = (now: Measures, ceilings: MeasureCeilings): boolean =>
  Object.keys(now).length > 0 &&
  Object.entries(now).every(([name, value]) => {
    const ceiling = ceilingOf(ceilings, name);
    return ceiling !== undefined && value <= ceiling;
  });

// Each measure above the ceiling the app declares for it, with its value and the ceiling.
export const aboveCeilings = (now: Measures, ceilings: MeasureCeilings): [string, number, number][] =>
  Object.entries(now).flatMap(([name, value]) => {
    const ceiling = ceilingOf(ceilings, name);
    return ceiling !== undefined && value > ceiling ? [[name, value, ceiling]] : [];
  });
