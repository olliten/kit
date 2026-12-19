export type FileType = "source" | "test" | "spec" | "other";

export interface SnapshotFile {
  readonly path: string;
  readonly type: FileType;
  readonly digest?: string;
  readonly stripped?: string;
}

export interface SourceSize {
  readonly file: string;
  readonly statements: number;
  readonly calls: readonly string[];
  readonly forwards?: readonly string[];
}

export interface SpecProse {
  readonly file: string;
  readonly text: string;
}
