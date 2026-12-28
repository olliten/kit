import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf, rootOf } from "./placement-of.js";

export interface ReadingForwarderFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

export function readingForwarders(snapshot: Snapshot): ReadingForwarderFinding[] {
  const { srcRoot, layerNames, oracleRoot, exceptions = [], entries = [], bootstraps = [] } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const exempt = new Set<string>([...exceptions, ...entries, ...bootstraps]);

  const isTargetReading = (file: string): boolean => {
    if (file.startsWith(proofPrefix) || exempt.has(file)) return false;
    const at = placementOf(file, srcRoot, layerNames);
    return at.placed && at.layer === "readings";
  };

  const isNonPrimitiveLocal = (target: string): boolean => {
    if (rootOf(target, srcRoot) === undefined) return false;
    const at = placementOf(target, srcRoot, layerNames);
    return !(at.placed && at.layer === "primitives");
  };

  const findings = new Map<string, ReadingForwarderFinding>();

  for (const project of snapshot.compiler?.projects ?? []) {
    for (const exp of project.exports) {
      if (exp.value !== true || exp.declarationFile === exp.file) continue;
      if (!isTargetReading(exp.file) || !isNonPrimitiveLocal(exp.declarationFile)) continue;
      const item: ReadingForwarderFinding = {
        ...finding(
          "R4",
          "reading-forwarder",
          exp.file,
          `Export ${exp.name} only re-exports a runtime value from ${exp.declarationFile}: import ${exp.declarationFile} directly at callers and delete this pass-through.`,
          exp.name,
        ),
        category: "legacy-debt",
        status: "violation",
        blocking: true,
        limit: "",
      };
      if (!findings.has(item.debtKey)) findings.set(item.debtKey, item);
    }
    for (const fwd of project.forwardingExports ?? []) {
      if (fwd.targetFile === fwd.file) continue;
      if (!isTargetReading(fwd.file) || !isNonPrimitiveLocal(fwd.targetFile)) continue;
      const fix =
        fwd.kind === "wrapper"
          ? `Export ${fwd.name} is a single-call pass-through wrapper around ${fwd.targetExport} from ${fwd.targetFile}: call ${fwd.targetFile} directly and delete this wrapper.`
          : `Export ${fwd.name} only forwards ${fwd.targetExport} from ${fwd.targetFile}: import ${fwd.targetFile} directly at callers and delete this pass-through.`;
      const item: ReadingForwarderFinding = {
        ...finding("R4", "reading-forwarder", fwd.file, fix, fwd.name),
        category: "legacy-debt",
        status: "violation",
        blocking: true,
        limit: "",
      };
      if (!findings.has(item.debtKey)) findings.set(item.debtKey, item);
    }
  }

  return [...findings.values()].sort(byDebtKey);
}
