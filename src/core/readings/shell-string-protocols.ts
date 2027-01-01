import type { Snapshot } from "../primitives/snapshot.js";
import { type StringProtocolFinding, collectLeakedProtocols } from "./string-protocols.js";

export function shellStringProtocols(snapshot: Snapshot): StringProtocolFinding[] {
  return collectLeakedProtocols(snapshot, "shell");
}
