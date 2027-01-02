import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { proofOf } from "./placement-of.js";
import { capabilityModules, testGroups } from "./test-groups.js";

export interface SingleProofFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

interface BucketEntry {
  readonly path: string;
  readonly canonical: string;
  readonly anchor: string;
  readonly context: string;
}

function contextKeyOf(contexts: readonly string[] | undefined): string {
  return [...(contexts ?? [])].sort().join(",");
}

export function singleProof(snapshot: Snapshot): SingleProofFinding[] {
  if (snapshot.config.proofs?.singleProof !== true) return [];
  const { oracleRoot, specRoot } = snapshot.config;
  const knownClaims = new Set((snapshot.claims ?? []).map((claim) => `${claim.file}:${claim.anchor}`));
  const claimProofs: { readonly path: string; readonly topic: string; readonly anchor: string; readonly claimKey: string }[] = [];
  for (const file of snapshot.files) {
    if (file.type !== "test") continue;
    const proof = proofOf(file.path, oracleRoot);
    if (proof === null) continue;
    const claimKey = `${specRoot}/${proof.topic}.md:${proof.anchor}`;
    if (!knownClaims.has(claimKey)) continue;
    claimProofs.push({ path: file.path, topic: proof.topic, anchor: proof.anchor, claimKey });
  }
  const groups = snapshot.config.verify?.tests ?? [];
  const chosen = testGroups(
    claimProofs.map((item) => item.path),
    groups,
    snapshot.imports,
    capabilityModules(snapshot.config),
  );
  const buckets = new Map<string, [BucketEntry, ...BucketEntry[]]>();
  for (const item of claimProofs) {
    const groupIndex = chosen.get(item.path);
    const group = groupIndex === undefined ? undefined : groups[groupIndex];
    const context = contextKeyOf(group?.contexts);
    const bucketKey = `${item.claimKey}\u0000${context}`;
    const entry: BucketEntry = {
      path: item.path,
      canonical: `${oracleRoot}/${item.topic}/${item.anchor}.test.ts`,
      anchor: item.anchor,
      context,
    };
    const bucket = buckets.get(bucketKey);
    if (bucket === undefined) buckets.set(bucketKey, [entry]);
    else bucket.push(entry);
  }
  const findings: SingleProofFinding[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.length <= 1) continue;
    let primary = bucket[0];
    for (const candidate of bucket) {
      const candidateCanonical = candidate.path === candidate.canonical ? 0 : 1;
      const primaryCanonical = primary.path === primary.canonical ? 0 : 1;
      if (candidateCanonical < primaryCanonical || (candidateCanonical === primaryCanonical && candidate.path < primary.path))
        primary = candidate;
    }
    for (const extra of bucket) {
      if (extra.path === primary.path) continue;
      const contextNote = extra.context === "" ? "the default runtime context" : `runtime context [${extra.context}]`;
      findings.push({
        ...finding(
          "R3",
          "claim-variant",
          extra.path,
          `Claim ${extra.anchor} already has proof ${primary.path} in ${contextNote}: merge into one proof or give distinct behavior its own claim.`,
          extra.anchor,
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
