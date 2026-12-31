export type MutantKind = "if-condition" | "ternary-condition" | "logical-op" | "nullish-coalesce";

export interface BranchMutant {
  readonly id: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly start: number;
  readonly end: number;
  readonly kind: MutantKind;
  readonly original: string;
  readonly replacement: string;
}

export interface MutantCandidateTest {
  readonly test: string;
  readonly seconds: number;
  readonly matchedBy: "branch-line" | "file-ran";
  readonly lineArms: number;
  readonly fileBranches: number;
}

export interface MutationTarget {
  readonly mutant: BranchMutant;
  readonly tests: readonly MutantCandidateTest[];
}

export interface MutationOutcome {
  readonly mutant: BranchMutant;
  readonly status: "killed" | "survived" | "uncovered";
  readonly killedBy?: string;
  readonly testedCount: number;
  readonly seconds: number;
}

export interface MutationReport {
  readonly files: readonly string[];
  readonly mutants: number;
  readonly killed: number;
  readonly survived: number;
  readonly uncovered: number;
  readonly score: number;
  readonly outcomes: readonly MutationOutcome[];
  readonly seconds: number;
}
