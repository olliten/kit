import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf } from "./placement-of.js";

export interface DiscriminatedStateFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

export function discriminatedStates(snapshot: Snapshot): DiscriminatedStateFinding[] {
  const { srcRoot, layerNames, oracleRoot } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const isPlaced = (file: string): boolean => {
    if (file.startsWith(proofPrefix)) return false;
    return placementOf(file, srcRoot, layerNames).placed;
  };

  const types = new Map<
    string,
    {
      readonly file: string;
      readonly name: string;
      readonly tagField: string;
      readonly tagValues: readonly string[];
      readonly optionalFields: readonly string[];
    }
  >();
  const accesses = new Map<string, { unrestricted: boolean; readonly tags: Set<string> }>();

  for (const project of snapshot.compiler?.projects ?? []) {
    for (const bag of project.taggedBagTypes ?? []) {
      if (!isPlaced(bag.file)) continue;
      types.set(`${bag.file}:${bag.name}`, bag);
    }
    for (const access of project.taggedFieldAccesses ?? []) {
      if (access.file.startsWith(proofPrefix)) continue;
      const key = `${access.type}\u0000${access.field}`;
      const record = accesses.get(key) ?? { unrestricted: false, tags: new Set<string>() };
      if (access.narrowedTags === null) {
        record.unrestricted = true;
      } else {
        for (const tag of access.narrowedTags) record.tags.add(tag);
      }
      accesses.set(key, record);
    }
  }

  const findings: DiscriminatedStateFinding[] = [];
  for (const [typeKey, bag] of types) {
    const allowed = new Set(bag.tagValues);
    for (const field of bag.optionalFields) {
      const record = accesses.get(`${typeKey}\u0000${field}`);
      if (record === undefined || record.unrestricted) continue;
      const validTags = [...record.tags].filter((tag) => allowed.has(tag)).sort();
      if (validTags.length === 0 || validTags.length >= allowed.size) continue;
      findings.push({
        ...finding(
          "R4",
          "flat-tagged-bag",
          bag.file,
          `Field ${JSON.stringify(field)} on ${bag.name} is only accessed when ${bag.tagField} is ${validTags.map((t) => JSON.stringify(t)).join(" | ")} (out of ${bag.tagValues.map((t) => JSON.stringify(t)).join(" | ")}): split ${bag.name} into a discriminated union on ${JSON.stringify(bag.tagField)} so impossible states cannot be represented.`,
          `${bag.name}.${field}`,
        ),
        category: "legacy-debt",
        status: "violation",
        blocking: true,
        limit: "",
      });
    }
  }

  return findings.sort(byDebtKey);
}
