export interface CodeToken {
  readonly at: readonly [number, number];
  readonly text: string;
  readonly comment: boolean;
  readonly line: boolean;
}
