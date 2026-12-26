import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, finding } from "./finding.js";

export function termOrder(snapshot: Snapshot): Finding[] {
  if (
    snapshot.config.proofs?.attribution === "runtime" &&
    snapshot.terms.length === 0 &&
    !snapshot.files.some((file) => file.path === snapshot.config.termsFile)
  )
    return [];
  return (snapshot.termOrder ?? []).map(({ term, line, detail }) =>
    finding("R3", "term-order", term, detail, String(line)),
  );
}
