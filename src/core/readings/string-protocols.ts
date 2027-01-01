import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf } from "./placement-of.js";

export interface StringProtocolFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

const PROTOCOL_PREFIX = /^[a-zA-Z_][a-zA-Z0-9_-]*(?::[a-zA-Z0-9_-]+)*:$/;

const EXTERNAL_SCHEMES = new Set([
  "http:",
  "https:",
  "mailto:",
  "data:",
  "file:",
  "blob:",
  "ws:",
  "wss:",
  "node:",
  "javascript:",
  "about:",
  "tel:",
  "urn:",
  "ftp:",
  "ftps:",
  "ssh:",
  "git:",
]);

export function isProtocolPrefix(value: string): boolean {
  return PROTOCOL_PREFIX.test(value) && !EXTERNAL_SCHEMES.has(value.toLowerCase());
}

export function collectLeakedProtocols(
  snapshot: Snapshot,
  scope: "core" | "shell",
): StringProtocolFinding[] {
  const { srcRoot, layerNames, oracleRoot } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const zoneOf = (file: string): "core" | "shell" | null => {
    if (file.startsWith(proofPrefix)) return null;
    const at = placementOf(file, srcRoot, layerNames);
    if (!at.placed) return null;
    if (at.zone === "core") return "core";
    return scope === "shell" && at.zone === "shell" ? "shell" : null;
  };

  const builders = new Map<string, Set<string>>();
  const parsers = new Map<string, Set<string>>();

  for (const project of snapshot.compiler?.projects ?? []) {
    for (const tag of project.protocolTags ?? []) {
      if (zoneOf(tag.file) === null || !isProtocolPrefix(tag.prefix)) continue;
      const bucket = tag.kind === "build" ? builders : parsers;
      const files = bucket.get(tag.prefix) ?? new Set<string>();
      files.add(tag.file);
      bucket.set(tag.prefix, files);
    }
  }

  const checkName = scope === "core" ? "string-protocol" : "shell-string-protocol";
  const findings: StringProtocolFinding[] = [];
  for (const [prefix, parserFiles] of parsers) {
    const builderFiles = builders.get(prefix);
    if (builderFiles === undefined || builderFiles.size === 0) continue;
    const leaked =
      parserFiles.size >= 2 ||
      [...parserFiles].some((parserFile) =>
        [...builderFiles].some((builderFile) => builderFile !== parserFile),
      );
    if (!leaked) continue;
    if (
      scope === "shell" &&
      ![...builderFiles, ...parserFiles].some((file) => zoneOf(file) === "shell")
    ) {
      continue;
    }
    const builtIn = [...builderFiles].sort().join(", ");
    for (const file of [...parserFiles].sort()) {
      findings.push({
        ...finding(
          "R4",
          checkName,
          file,
          scope === "core"
            ? `Prefix ${JSON.stringify(prefix)} is built in core (${builtIn}) and parsed back across core modules here: replace this leaked string protocol with a discriminated union or centralize wire encoding in one codec module.`
            : `Prefix ${JSON.stringify(prefix)} is built in ${builtIn} and parsed back across modules here: replace this leaked shell string protocol with a typed action/union or centralize wire encoding in one codec module.`,
          prefix,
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

export function stringProtocols(snapshot: Snapshot): StringProtocolFinding[] {
  return collectLeakedProtocols(snapshot, "core");
}
