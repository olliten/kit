import type { TestMeasures, Verdict } from "../primitives/verdict.js";
import { finding } from "./finding.js";
import type { GateFinding } from "./ratchet.js";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const whole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

// Whether a value is what a pass keeps of a test's measures: by subject, each measure a whole number from zero.
export const isTestMeasures = (value: unknown): value is TestMeasures =>
  isRecord(value) && Object.values(value).every((measures) => isRecord(measures) && Object.values(measures).every(whole));

// A test's measures, merged from the records its tasks hold, as the coverage provider wrote them: a list of
// `{<subject>: {<measure>: <number>}}`. A record that is no such mapping, or a measure given two values, is the
// reason the test fails, since a ratchet fed a guess would hold the wrong number.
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

// The prefix of every finding a test's measures make, which a test with no pass leaves resting.
export const measureKeyPrefix = (test: string): string => `M:measure:${test}:`;

// Each subject a test's pass recorded is a finding on the proof, holding its measures: the baseline and the
// ceilings judge it as they judge any measured finding.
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
