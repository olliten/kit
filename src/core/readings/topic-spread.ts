import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf } from "./placement-of.js";
import { moduleHomes } from "./proof-reach.js";

export interface TopicSpreadFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

export function topicSpread(snapshot: Snapshot): TopicSpreadFinding[] {
  const { srcRoot, layerNames, oracleRoot } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const homes = moduleHomes(snapshot);
  const topicsByModule = new Map<string, Set<string>>();

  for (const claim of snapshot.claims ?? []) {
    if (claim.state?.kind === "target") continue;
    for (const term of claim.terms ?? [])
      for (const home of homes.get(term.toLowerCase().trim()) ?? []) {
        const set = topicsByModule.get(home) ?? new Set<string>();
        set.add(claim.file);
        topicsByModule.set(home, set);
      }
  }

  const findings: TopicSpreadFinding[] = [];
  for (const [file, topics] of topicsByModule) {
    if (file.startsWith(proofPrefix) || topics.size < 2) continue;
    const at = placementOf(file, srcRoot, layerNames);
    if (!at.placed || at.zone === "core") continue;
    if (at.layer !== "readings" && at.layer !== "compositions") continue;
    const sortedTopics = [...topics].sort();
    findings.push({
      ...finding(
        "R4",
        "topic-spread",
        file,
        `This non-core module serves claims across multiple spec topics (${sortedTopics.join(", ")}): split it so each module serves one topic.`,
      ),
      category: "legacy-debt",
      status: "violation",
      blocking: true,
      limit: "",
    });
  }
  return findings.sort(byDebtKey);
}
