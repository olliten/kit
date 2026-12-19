import type { Runs } from "../primitives/runs.js";
import type { Snapshot } from "../primitives/snapshot.js";

export function runtimeReach(snapshot: Snapshot, runs: Runs | undefined): Map<string, Set<string>> {
  void snapshot;
  void runs;
  return new Map();
}
