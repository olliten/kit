export type ShardOutcome = "passed" | "unrecorded" | "invalidated" | "failed";

export interface ShardEntry {
  readonly id: string;
  readonly test?: string;
  readonly outcome: ShardOutcome;
  readonly seconds?: number;
  readonly pass?: { readonly kind: string; readonly key: string; readonly text: string };
}

export interface ShardRecord {
  readonly version: 1;
  readonly commit: string;
  readonly tree: string;
  readonly shard: { readonly index: number; readonly count: number };
  readonly discovery: string;
  readonly split: string;
  readonly env: { readonly keys: readonly string[]; readonly digest: string };
  readonly entries: readonly ShardEntry[];
}
