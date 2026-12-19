export interface VerificationSelection {
  readonly version: 1;
  readonly discovery: string;
  readonly policy: string;
  readonly tests: readonly string[];
}
