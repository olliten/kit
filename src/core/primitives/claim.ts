export interface ClaimMarker {
  readonly anchor: string;
  readonly line: number;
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
