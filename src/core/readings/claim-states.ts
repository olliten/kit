import type { Claim } from "../primitives/claim.js";
import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf, proofOf } from "./placement-of.js";
import type { GateFinding } from "./ratchet.js";

const placed = (item: Finding): GateFinding => ({
  ...item,
  category: "placed-violation",
  status: "violation",
  blocking: true,
  limit: "",
});

const retiringDebt = (item: Finding): GateFinding => ({
  ...item,
  category: "legacy-debt",
  status: "violation",
  blocking: true,
  limit: "",
});

const notice = (item: Finding, reason: string): GateFinding => ({
  ...item,
  category: "pending",
  status: "pending",
  blocking: false,
  limit: "",
  reason,
});

function targetFindings(claim: Claim, claimProofs: readonly string[]): GateFinding[] {
  const extra: GateFinding[] = [];
  if (claim.implementation !== undefined || claim.proof !== undefined)
    extra.push(
      placed(
        finding(
          "R3",
          "target-modules",
          claim.file,
          "A target claim carries no Implementation or Proof rows: remove them, or remove State: target once it is implemented.",
          claim.anchor,
        ),
      ),
    );
  if (claimProofs.length > 0)
    extra.push(
      placed(
        finding(
          "R3",
          "paid-target",
          claim.file,
          "This target claim is proved now: remove State: target to make it live.",
          claim.anchor,
        ),
      ),
    );
  return extra;
}

function retiringFindings(
  claim: Claim,
  claimProofs: readonly string[],
  modules: ReadonlySet<string>,
  byAnchor: ReadonlyMap<string, readonly Claim[]>,
  specRoot: string,
): GateFinding[] {
  const state = claim.state;
  if (state?.kind !== "retiring") return [];
  const extra: GateFinding[] = [];
  const explicit = new Set(
    [...(claim.implementation ?? []), ...(claim.proof ?? [])].map((term) => term.toLowerCase().trim()),
  );
  const cited = [
    ...new Set(
      (claim.terms ?? [])
        .map((term) => term.toLowerCase().trim())
        .filter((term) => explicit.has(term) || modules.has(term)),
    ),
  ].sort();
  for (const module of cited)
    extra.push(
      retiringDebt(
        finding(
          "R3",
          "retiring-citation",
          claim.file,
          `Stop naming {{${module}}} in retiring claim {#${claim.anchor}} so this retiring claim's citations only shrink.`,
          `${claim.anchor}:${module}`,
        ),
      ),
    );
  for (const test of claimProofs)
    extra.push(
      retiringDebt(
        finding(
          "R3",
          "retiring-proof",
          test,
          `Migrate this proof off retiring claim {#${claim.anchor}} and delete it once the replacement is live.`,
          claim.anchor,
        ),
      ),
    );
  if (!("replacements" in state)) return extra;
  const root = specRoot.replace(/\/+$/, "");
  let allLive = state.replacements.length > 0;
  for (const replacement of state.replacements) {
    const hash = replacement.indexOf("#");
    const qualified = hash >= 0;
    const topic = qualified ? replacement.slice(0, hash) : "";
    const anchor = qualified ? replacement.slice(hash + 1) : replacement;
    const file = qualified ? (root && !topic.startsWith(`${root}/`) ? `${root}/${topic}` : topic) : undefined;
    const resolved = (byAnchor.get(anchor) ?? []).filter((other) => file === undefined || other.file === file);
    const isSelf = file === undefined ? anchor === claim.anchor : file === claim.file && anchor === claim.anchor;
    const label = qualified ? replacement : `{#${replacement}}`;
    const invalid =
      isSelf ||
      resolved.length === 0 ||
      resolved.some((other) => other.state?.kind === "retiring");
    if (invalid) {
      allLive = false;
      const why = isSelf
        ? "a retiring claim cannot replace itself"
        : resolved.length === 0
          ? `${label} names no declared claim`
          : `${label} is itself retiring`;
      extra.push(
        placed(
          finding(
            "R3",
            "retiring-target",
            claim.file,
            `Name a live or target replacement claim instead of ${label}: ${why}.`,
            `${claim.anchor}:${replacement}`,
          ),
        ),
      );
    } else if (resolved.some((other) => other.state !== undefined)) {
      allLive = false;
    }
  }
  if (allLive)
    extra.push(
      notice(
        finding(
          "R3",
          "retiring-replaced",
          claim.file,
          "Every replacement claim is live: delete this retiring claim and its proofs.",
          claim.anchor,
        ),
        `replaced by ${state.replacements.map((replacement) => (replacement.includes("#") ? replacement : `{#${replacement}}`)).join(", ")} (all live; ready to delete)`,
      ),
    );
  return extra;
}

export function claimStates(findings: readonly GateFinding[], snapshot: Snapshot): GateFinding[] {
  const { oracleRoot, specRoot, srcRoot, plurals } = snapshot.config;
  const claims = snapshot.claims ?? [];
  const byAnchor = new Map<string, Claim[]>();
  const targets = new Set<string>();
  for (const claim of claims) {
    byAnchor.set(claim.anchor, [...(byAnchor.get(claim.anchor) ?? []), claim]);
    if (claim.state?.kind === "target") targets.add(`${claim.file}:${claim.anchor}`);
  }
  const proofs = new Map<string, string[]>();
  for (const file of snapshot.files) {
    if (file.type !== "test" || !file.path.startsWith(`${oracleRoot}/`)) continue;
    const proof = proofOf(file.path, oracleRoot);
    if (proof === null) continue;
    const key = `${specRoot}/${proof.topic}.md:${proof.anchor}`;
    proofs.set(key, [...(proofs.get(key) ?? []), file.path]);
  }
  const modules = new Set<string>();
  for (const file of snapshot.files) {
    if (file.type !== "source") continue;
    const at = placementOf(file.path, srcRoot);
    if (!at.placed) continue;
    modules.add(at.name);
    for (const suffix of plurals)
      if (at.name.endsWith(suffix)) modules.add(at.name.slice(0, -suffix.length));
  }
  for (const term of snapshot.terms)
    if (term.metadata?.kind === "module") modules.add(term.term.toLowerCase().trim());

  const adjusted = findings.map((item): GateFinding => {
    if (!item.debtKey.startsWith("R3:missing-proof:")) return item;
    const key = item.debtKey.slice("R3:missing-proof:".length);
    return targets.has(key)
      ? { ...item, category: "pending", status: "pending", blocking: false, reason: "target claim" }
      : item;
  });

  const extra = claims.flatMap((claim) => {
    if (claim.state === undefined) return [];
    const claimProofs = (proofs.get(`${claim.file}:${claim.anchor}`) ?? []).sort();
    return claim.state.kind === "target"
      ? targetFindings(claim, claimProofs)
      : retiringFindings(claim, claimProofs, modules, byAnchor, specRoot);
  });
  return [...adjusted, ...extra.sort(byDebtKey)];
}
