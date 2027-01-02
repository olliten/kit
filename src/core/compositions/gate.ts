import type { KitConfig } from "../primitives/default-config.js";
import type { Snapshot } from "../primitives/snapshot.js";
import { capabilityCheck } from "./capability-check.js";
import { WINDOW_AUTHORITY, adapterPath } from "../readings/capability-context.js";
import { claimCohesion } from "../readings/claim-cohesion.js";
import { claimProofBinder } from "../readings/claim-proof-binder.js";
import { claimStates } from "../readings/claim-states.js";
import { commentCheck } from "../readings/comment-check.js";
import { commentDebt } from "../readings/comment-debt.js";
import { compositionDiscipline } from "../readings/composition-discipline.js";
import { exportGroupFindings } from "../readings/export-groups.js";
import { exportNameCheck } from "../readings/export-name-check.js";
import { dependencyExclusions } from "../readings/dependency-exclusions.js";
import { discriminatedStates } from "../readings/discriminated-states.js";
import { duplicateHelpers } from "../readings/duplicate-helpers.js";
import { entryReach } from "../readings/entry-reach.js";
import { type Finding, byDebtKey } from "../readings/finding.js";
import { forwarderCheck } from "../readings/forwarder-check.js";
import { functionSize } from "../readings/function-size.js";
import { generatedCheck } from "../readings/generated-check.js";
import { handoverCheck } from "../readings/handover-check.js";
import { internalIslands } from "../readings/internal-islands.js";
import { layoutCheck } from "../readings/layout-check.js";
import { legacySize } from "../readings/legacy-size.js";
import { moduleCohesion } from "../readings/module-cohesion.js";
import { moduleReferences } from "../readings/module-references.js";
import { nameCheck } from "../readings/name-check.js";
import { narrowCohesion } from "../readings/narrow-cohesion.js";
import { parameterGovernance } from "../readings/parameter-governance.js";
import { parseAtBoundary } from "../readings/parse-at-boundary.js";
import { withPending } from "../readings/pending-claims.js";
import { placementOf, proofOf } from "../readings/placement-of.js";
import { portBoundary } from "../readings/port-boundary.js";
import { proofReach } from "../readings/proof-reach.js";
import { proofScope } from "../readings/proof-scope.js";
import { propertyProofs } from "../readings/property-proofs.js";
import { readingFanout } from "../readings/reading-fanout.js";
import { readingForwarders } from "../readings/reading-forwarders.js";
import { branchGovernance } from "../readings/branch-governance.js";
import { excerptCohesion } from "../readings/excerpt-cohesion.js";
import { functionGovernance } from "../readings/function-governance.js";
import { type GateFinding, startupCheckRoots, withProofDebt } from "../readings/ratchet.js";
import { engagedRules, scopedFindings, scopedRunFindings } from "../readings/rule-switch.js";
import { referenceCheck } from "../readings/semantic-references.js";
import { shellStringProtocols } from "../readings/shell-string-protocols.js";
import { singleProof } from "../readings/single-proof.js";
import { specTypeBoundary } from "../readings/spec-type-boundary.js";
import { stringProtocols } from "../readings/string-protocols.js";
import { strippedCheck } from "../readings/stripped-check.js";
import { termModel } from "../readings/term-model.js";
import { termOrder } from "../readings/term-order.js";
import { topicShape } from "../readings/topic-shape.js";
import { topicSpread } from "../readings/topic-spread.js";

export interface GateResult {
  readonly findings: readonly GateFinding[];
  readonly placedPaths: readonly string[];
  readonly imports: readonly { readonly from: string; readonly to: string }[];
  readonly requiredLimits: readonly GateFinding[];
  readonly browserModules: readonly string[];
}

const violation = (item: Finding): GateFinding => ({
  ...item,
  category: "placed-violation",
  status: "violation",
  blocking: true,
  limit: "",
});
const limit = (item: Finding): GateFinding => ({
  ...item,
  category: "checker-limit",
  status: "unresolved",
  blocking: true,
  limit: item.fix,
});

export function gate(snapshot: Snapshot, config: KitConfig): GateResult {
  const exclusions = dependencyExclusions(snapshot);
  const concepts = termModel(snapshot);
  const runtimeAttribution = config.proofs?.attribution === "runtime";
  const topicSnapshot = {
    ...snapshot,
    claims: (snapshot.claims ?? []).filter(
      (claim) =>
        !(config.legacyAreas ?? []).includes(claim.file) ||
        claim.implementation !== undefined ||
        claim.proof !== undefined ||
        claim.state !== undefined,
    ),
  };
  const liveSnapshot = {
    ...topicSnapshot,
    claims: topicSnapshot.claims.filter((claim) => claim.state?.kind !== "target"),
  };
  const structural = [
    ...exclusions.findings,
    ...[
      ...(runtimeAttribution ? [] : moduleReferences(liveSnapshot)),
      ...claimProofBinder(topicSnapshot),
      ...(runtimeAttribution ? [] : proofReach(liveSnapshot)),
      ...(runtimeAttribution ? [] : claimCohesion(liveSnapshot)),
    ].sort(byDebtKey),
    ...nameCheck(snapshot).filter((item) => !item.debtKey.startsWith("R3:retired-word:")),
    ...commentCheck(snapshot),
    ...referenceCheck(snapshot),
    ...topicShape(snapshot),
    ...generatedCheck(snapshot),
    ...strippedCheck(snapshot),
    ...termOrder(snapshot),
    ...concepts.findings,
  ].map(violation);
  const requiredLimits = exclusions.limits.map(limit);
  const capability = capabilityCheck(snapshot);
  const inheritedByPath = new Map(capability.requirements.map((req) => [req.path, req.inherited]));
  const browserCapabilities = new Set<string>([WINDOW_AUTHORITY, "browser-driving"]);
  for (const adapter of config.adapters ?? [])
    if (inheritedByPath.get(adapterPath(snapshot, adapter.module))?.includes(WINDOW_AUTHORITY))
      browserCapabilities.add(adapter.capability);
  const browserModules = capability.requirements
    .filter((req) => req.inherited.some((cap) => browserCapabilities.has(cap)))
    .map((req) => req.path)
    .sort();
  const engaged = engagedRules(config);
  const runs =
    snapshot.runs === undefined
      ? []
      : scopedRunFindings(
          [
            ...(engaged.includes("ungoverned-function") ? functionGovernance(liveSnapshot, snapshot.runs) : []),
            ...(engaged.includes("ungoverned-branch") ? branchGovernance(liveSnapshot, snapshot.runs) : []),
            ...(engaged.includes("excerpt-cohesion") ? excerptCohesion(liveSnapshot, snapshot.runs) : []),
          ],
          config,
          new Set(browserModules),
        );
  const placedPaths = snapshot.files
    .filter((file) => file.type === "source" && placementOf(file.path, config.srcRoot).placed)
    .map((file) => file.path);
  const imports = (snapshot.compiler?.projects ?? []).flatMap((project) =>
    project.imports.flatMap((edge) =>
      edge.typeOnly || edge.target === null ? [] : [{ from: edge.file, to: edge.target }],
    ),
  );
  const proofs = snapshot.files
    .filter((file) => file.type === "test" && proofOf(file.path, config.oracleRoot) !== null)
    .map((file) => file.path);
  const tests = new Set(snapshot.files.filter((file) => file.type === "test").map((file) => file.path));
  const retired = nameCheck(snapshot)
    .filter((item) => item.debtKey.startsWith("R3:retired-word:"))
    .map((item): GateFinding => ({ ...item, category: "legacy-debt", status: "violation", blocking: true, limit: "" }));
  const findings: GateFinding[] = [
    ...retired,
    ...scopedFindings(capability.findings, config, tests),
    ...entryReach(liveSnapshot),
    ...legacySize(snapshot),
    ...commentDebt(snapshot),
    ...exportNameCheck(snapshot),
    ...moduleCohesion(liveSnapshot),
    ...(config.cohesion?.importGroups === true ? exportGroupFindings(liveSnapshot) : []),
    ...(config.cohesion?.internalIslands === true ? internalIslands(liveSnapshot) : []),
    ...(config.cohesion?.narrow === true ? narrowCohesion(liveSnapshot) : []),
    ...(config.cohesion?.singleTopic === true ? topicSpread(liveSnapshot) : []),
    ...(config.cohesion?.readingFanOut !== undefined ? readingFanout(liveSnapshot) : []),
    ...(config.cohesion?.readingForwarders === true ? readingForwarders(liveSnapshot) : []),
    ...(config.cohesion?.stringProtocols === true ? stringProtocols(liveSnapshot) : []),
    ...(config.cohesion?.shellStringProtocols === true ? shellStringProtocols(liveSnapshot) : []),
    ...(config.cohesion?.parseAtBoundary === true ? parseAtBoundary(liveSnapshot) : []),
    ...(config.cohesion?.discriminatedStates === true ? discriminatedStates(liveSnapshot) : []),
    ...(config.cohesion?.duplicateHelpers === true ? duplicateHelpers(liveSnapshot) : []),
    ...(config.compositions?.mode === "strict" ? compositionDiscipline(liveSnapshot, capability.requirements) : []),
    ...forwarderCheck(snapshot),
    ...functionSize(snapshot),
    ...layoutCheck(snapshot),
    ...handoverCheck(snapshot),
    ...(runtimeAttribution ? [] : proofScope(liveSnapshot)),
    ...portBoundary(snapshot),
    ...specTypeBoundary(snapshot),
    ...parameterGovernance(snapshot),
    ...singleProof(snapshot),
    ...propertyProofs(snapshot),
    ...runs,
    ...structural,
    ...concepts.limits.map(limit),
    ...requiredLimits,
  ];
  return {
    findings: withPending(
      claimStates(withProofDebt(findings, placedPaths, imports, startupCheckRoots(config), proofs), snapshot),
      config,
    ),
    placedPaths,
    imports,
    requiredLimits,
    browserModules,
  };
}
