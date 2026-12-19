import type { MeasureCeilings } from "../primitives/default-config.js";
import { isRecord } from "./config-values.js";
import type { Measures } from "./measures.js";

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

export const admitted = (now: Measures, ceilings: MeasureCeilings): boolean =>
  Object.keys(now).length > 0 &&
  Object.entries(now).every(([name, value]) => {
    const ceiling = ceilingOf(ceilings, name);
    return ceiling !== undefined && value <= ceiling;
  });

export const aboveCeilings = (now: Measures, ceilings: MeasureCeilings): [string, number, number][] =>
  Object.entries(now).flatMap(([name, value]) => {
    const ceiling = ceilingOf(ceilings, name);
    return ceiling !== undefined && value > ceiling ? [[name, value, ceiling]] : [];
  });
