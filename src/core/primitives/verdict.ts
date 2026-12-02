import type { ExecutionContext } from "./runs.js";

// A check that passed, with the state of every path inside the app its run read, listed or probed, as the
// filesystem gave it after the run, and how long the run took. A test whose command wrote its coverage also
// holds the named functions of each placed module it ran, as `name@line`. A test that recorded measures keeps
// them as it keeps its duration: an output of its run, never a state its reuse holds.
export interface Verdict {
  readonly check: string;
  readonly seconds: number;
  readonly states: Readonly<Record<string, string>>;
  readonly ran?: Readonly<Record<string, readonly string[]>>;
  readonly execution?: ExecutionContext;
  readonly measures?: TestMeasures;
}

// What a test recorded: by subject, each measure's name and its whole number from zero.
export type TestMeasures = Readonly<Record<string, Readonly<Record<string, number>>>>;
