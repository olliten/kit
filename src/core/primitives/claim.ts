export type ClaimState =
  | { readonly kind: "target" }
  | { readonly kind: "retiring"; readonly replacements: readonly string[] }
  | { readonly kind: "retiring"; readonly reason: string };

export interface ClaimMarker {
  readonly anchor: string;
  readonly line: number;
  readonly state?: ClaimState;
  readonly terms?: readonly string[];
  readonly implementation?: readonly string[];
  readonly proof?: readonly string[];
  readonly text?: readonly (readonly [start: number, end: number])[];
  readonly rows?: ClaimRows;
}

export interface ClaimRows {
  readonly fields: readonly string[];
  readonly cells: readonly (readonly string[])[];
}

export interface Claim extends ClaimMarker {
  readonly file: string;
}
