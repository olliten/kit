import type { ExecutionContext } from "./runs.js";

export interface Verdict {
  readonly check: string;
  readonly seconds: number;
  readonly states: Readonly<Record<string, string>>;
  readonly ran?: Readonly<Record<string, readonly string[]>>;
  readonly execution?: ExecutionContext;
  readonly measures?: TestMeasures;
}

export type TestMeasures = Readonly<Record<string, Readonly<Record<string, number>>>>;
