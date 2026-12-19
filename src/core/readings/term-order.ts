import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, finding } from "./finding.js";

export function termOrder(snapshot: Snapshot): Finding[] {
  return (snapshot.termOrder ?? []).map(({ term, line, detail }) =>
    finding("R3", "term-order", term, detail, String(line)),
  );
}
