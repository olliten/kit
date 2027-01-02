export interface ExecutionContext {
  readonly complete: boolean;
  readonly loaded: readonly string[];
  readonly runtime: string;
}

export interface BranchHits {
  readonly hit: readonly string[];
  readonly missed: readonly string[];
  readonly cleanLines?: readonly number[];
}

export interface Runs {
  readonly tests: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
  readonly branches?: Readonly<Record<string, Readonly<Record<string, BranchHits>>>>;
  readonly contexts?: Readonly<Record<string, ExecutionContext>>;
}
