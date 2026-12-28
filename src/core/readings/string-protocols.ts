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

export function stringProtocols(snapshot: Snapshot): StringProtocolFinding[] {
  const { srcRoot, layerNames, oracleRoot } = snapshot.config;
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const isPlacedCore = (file: string): boolean => {
    if (file.startsWith(proofPrefix)) return false;
    const at = placementOf(file, srcRoot, layerNames);
    return at.placed && at.zone === "core";
  };

  const builders = new Map<string, Set<string>>();
  const parsers = new Map<string, Set<string>>();

  for (const project of snapshot.compiler?.projects ?? []) {
    for (const tag of project.protocolTags ?? []) {
      if (!isPlacedCore(tag.file) || !isProtocolPrefix(tag.prefix)) continue;
      const bucket = tag.kind === "build" ? builders : parsers;
      const files = bucket.get(tag.prefix) ?? new Set<string>();
      files.add(tag.file);
      bucket.set(tag.prefix, files);
    }
  }

  const findings: StringProtocolFinding[] = [];
  for (const [prefix, parserFiles] of parsers) {
    const builderFiles = builders.get(prefix);
    if (builderFiles === undefined || builderFiles.size === 0) continue;
    const builtIn = [...builderFiles].sort().join(", ");
    for (const file of [...parserFiles].sort()) {
      findings.push({
        ...finding(
          "R4",
          "string-protocol",
          file,
          `Prefix ${JSON.stringify(prefix)} is built in core (${builtIn}) and parsed back with startsWith here: replace this string-encoded protocol with a discriminated union.`,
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
