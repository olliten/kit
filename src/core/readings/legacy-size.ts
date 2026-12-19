import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { legacyCodeOf, placementOf, rootOf } from "./placement-of.js";

export interface LegacySizeFinding extends Finding {
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
  readonly category: "legacy-debt";
  readonly statements: number;
  readonly calls: number;
}

export function legacySize(snapshot: Snapshot): LegacySizeFinding[] {
  const { srcRoot, exceptions = [] } = snapshot.config;
  const fix = "Add to this legacy module only calls into placed modules; place new code first and let the rest shrink.";
  return (snapshot.sizes ?? [])
    .filter(
      ({ file }) =>
        (rootOf(file, srcRoot) !== undefined || legacyCodeOf(file, snapshot.config.layout?.legacy)) &&
        !placementOf(file, srcRoot).placed &&
        !exceptions.includes(file),
    )
    .map(({ file, statements, calls }) => ({
      ...finding("R1", "legacy-size", file, fix),
      status: "violation" as const,
      blocking: true as const,
      limit: "" as const,
      category: "legacy-debt" as const,
      statements,
      calls: calls.filter((target) => target !== file && placementOf(target, srcRoot).placed).length,
    }))
    .sort(byDebtKey);
}
