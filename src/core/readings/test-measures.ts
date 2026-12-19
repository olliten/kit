import type { TestMeasures, Verdict } from "../primitives/verdict.js";
import { finding } from "./finding.js";
import type { GateFinding } from "./ratchet.js";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const whole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export const isTestMeasures = (value: unknown): value is TestMeasures =>
  isRecord(value) && Object.values(value).every((measures) => isRecord(measures) && Object.values(measures).every(whole));

export function testMeasures(text: string): { readonly measures: TestMeasures } | { readonly failure: string } {
  let records: unknown;
  try {
    records = JSON.parse(text);
  } catch {
    return { failure: "Its recorded measures are not JSON." };
  }
  if (!Array.isArray(records)) return { failure: "Its recorded measures are not a list of records." };
  const merged: Record<string, Record<string, number>> = {};
  for (const record of records) {
    if (!isTestMeasures(record))
      return { failure: "Record kitMeasures as {<subject>: {<measure>: <whole number from zero>}}." };
    for (const [subject, measures] of Object.entries(record))
      for (const [name, value] of Object.entries(measures)) {
        const held = (merged[subject] ??= {});
        if (Object.hasOwn(held, name) && held[name] !== value)
          return { failure: `It recorded ${subject}'s ${name} as both ${held[name]} and ${value}.` };
        held[name] = value;
      }
  }
  return { measures: merged };
}

export const measureKeyPrefix = (test: string): string => `M:measure:${test}:`;

export function measureFindings(passes: ReadonlyMap<string, Verdict | undefined>): GateFinding[] {
  return [...passes]
    .flatMap(([test, pass]) => Object.entries(pass?.measures ?? {}).map(([subject, measures]) => ({
      ...finding("M", "measure", test, `${subject} measures ${Object.entries(measures).map(([name, value]) => `${name} ${value}`).join(", ")}.`, subject),
      category: "proof-debt" as const,
      status: "measured",
      blocking: false,
      limit: "",
      measures,
    })))
    .sort((a, b) => (a.debtKey < b.debtKey ? -1 : a.debtKey > b.debtKey ? 1 : 0));
}
