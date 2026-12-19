export interface ExecutionContext {
  readonly complete: boolean;
  readonly loaded: readonly string[];
  readonly runtime: string;
}

export interface Runs {
  readonly tests: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
  readonly contexts?: Readonly<Record<string, ExecutionContext>>;
}
