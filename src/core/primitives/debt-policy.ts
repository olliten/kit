export type DebtMode = "ratchet" | "paydown";

export interface DebtPolicy {
  readonly mode: DebtMode;
  readonly footprint: readonly string[];
}
