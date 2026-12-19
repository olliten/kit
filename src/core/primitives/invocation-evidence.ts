import type { Verdict } from "./verdict.js";

export interface InvocationEvidence {
  readonly version: 1;
  readonly root: string;
  readonly runtime: string;
  readonly scripts: string;
  readonly tests: Readonly<Record<string, { readonly command: string; readonly verdict: Omit<Verdict, "seconds"> }>>;
}
