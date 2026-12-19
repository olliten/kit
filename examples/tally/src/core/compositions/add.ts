import { STEP_LIMIT } from "../primitives/limits.js";
import type { Tally } from "../primitives/tally.js";

export function add(tally: Tally, amount: number): Tally {
  return { amounts: [...tally.amounts, Math.min(amount, STEP_LIMIT)] };
}
