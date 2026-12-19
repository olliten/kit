export interface SnapshotComment {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly alone: boolean;
}
