import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf } from "./placement-of.js";

export interface ParameterFinding extends Finding {
  readonly category: "legacy-debt";
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
}

type UnitKind = "ms" | "s" | "min" | "h" | "d" | "B" | "KB" | "KiB" | "MB" | "MiB" | "GB" | "GiB";

const NUMBER_WITH_UNIT =
  /(?<![A-Za-z0-9_.])(-?)((?:\d{1,3}(?:,\d{3})+|\d+(?:_\d+)*)(?:\.\d+)?)(?![0-9_]|\.\d)(?:`?[ \t-]?([A-Za-z]+)(?![A-Za-z0-9_]))?/g;

const MS_NAME = /(?:Ms|_MS)$/;
const SEC_NAME = /(?:Sec|Seconds|_SEC|_SECONDS)$/;
const BYTE_NAME = /(?:Bytes|_BYTES)$/;

const UNIT_FACTORS: Readonly<Record<"ms" | "sec" | "bytes", readonly (readonly [UnitKind, number])[]>> = {
  ms: [
    ["ms", 1],
    ["s", 1_000],
    ["min", 60_000],
    ["h", 3_600_000],
    ["d", 86_400_000],
  ],
  sec: [
    ["s", 1],
    ["min", 60],
    ["h", 3_600],
    ["d", 86_400],
  ],
  bytes: [
    ["B", 1],
    ["KB", 1_000],
    ["KB", 1_024],
    ["KiB", 1_024],
    ["MB", 1_000_000],
    ["MB", 1_048_576],
    ["MiB", 1_048_576],
    ["GB", 1_000_000_000],
    ["GB", 1_073_741_824],
    ["GiB", 1_073_741_824],
  ],
};

function canonicalUnit(raw: string): UnitKind | undefined {
  if (raw === "B") return "B";
  switch (raw.toLowerCase()) {
    case "ms":
    case "msec":
    case "millisecond":
    case "milliseconds":
      return "ms";
    case "s":
    case "sec":
    case "secs":
    case "second":
    case "seconds":
      return "s";
    case "m":
    case "min":
    case "mins":
    case "minute":
    case "minutes":
      return "min";
    case "h":
    case "hr":
    case "hrs":
    case "hour":
    case "hours":
      return "h";
    case "d":
    case "day":
    case "days":
      return "d";
    case "byte":
    case "bytes":
      return "B";
    case "kb":
      return "KB";
    case "kib":
      return "KiB";
    case "mb":
      return "MB";
    case "mib":
      return "MiB";
    case "gb":
      return "GB";
    case "gib":
      return "GiB";
    default:
      return undefined;
  }
}

function unitFamilyOf(name: string, value: number): "ms" | "sec" | "bytes" | undefined {
  const segments = name
    .split(".")
    .map((segment) => segment.replace(/\[\d+\]$/g, ""))
    .reverse();
  for (const segment of segments) {
    if (MS_NAME.test(segment)) return "ms";
    if (SEC_NAME.test(segment)) return "sec";
    if (BYTE_NAME.test(segment)) return "bytes";
  }
  return value >= 1_000 ? "ms" : undefined;
}

function parameterMatcher(texts: readonly string[]): (name: string, value: number) => boolean {
  const bare = new Set<number>();
  const byUnit = new Map<UnitKind, Set<number>>();
  for (const text of texts) {
    for (const match of text.matchAll(NUMBER_WITH_UNIT)) {
      const sign = match[1] ?? "";
      const rawNumber = match[2];
      if (rawNumber === undefined) continue;
      const parsed = Number(`${sign}${rawNumber.replaceAll(",", "").replaceAll("_", "")}`);
      if (!Number.isFinite(parsed)) continue;
      const value = parsed === 0 ? 0 : parsed;
      bare.add(value);
      const rawUnit = match[3];
      if (rawUnit !== undefined) {
        const unit = canonicalUnit(rawUnit);
        if (unit !== undefined) {
          const set = byUnit.get(unit) ?? new Set<number>();
          set.add(value);
          byUnit.set(unit, set);
        }
      }
    }
  }
  return (name, value) => {
    if (bare.has(value)) return true;
    const family = unitFamilyOf(name, value);
    if (family === undefined) return false;
    const tolerance = 1e-12 * Math.max(1, Math.abs(value));
    for (const [unit, factor] of UNIT_FACTORS[family]) {
      const recorded = byUnit.get(unit);
      if (recorded === undefined) continue;
      if (Number.isInteger(value) && value % factor === 0 && recorded.has(value / factor)) return true;
      for (const candidate of recorded) {
        if (Math.abs(candidate * factor - value) <= tolerance) return true;
      }
    }
    return false;
  };
}

export function parameterGovernance(snapshot: Snapshot): ParameterFinding[] {
  if (snapshot.config.proofs?.parameters !== true) return [];
  const { srcRoot, layerNames, oracleRoot, specRoot, termsFile, legacyAreas } = snapshot.config;
  const ports = new Set(snapshot.config.proofs?.ports ?? []);
  const proofPrefix = oracleRoot.endsWith("/") ? oracleRoot : `${oracleRoot}/`;
  const specPrefix = specRoot.endsWith("/") ? specRoot : `${specRoot}/`;
  const topicTexts = snapshot.prose
    .filter(({ file }) => {
      const base = file.split("/").at(-1) ?? "";
      return (
        file.startsWith(specPrefix) &&
        file !== termsFile &&
        base !== "README.md" &&
        !(legacyAreas ?? []).includes(file)
      );
    })
    .map(({ text }) => text);
  const documented = parameterMatcher(topicTexts);
  const findings: ParameterFinding[] = [];
  const seen = new Set<string>();
  for (const project of snapshot.compiler?.projects ?? []) {
    for (const entry of project.parameterConstants ?? []) {
      if (entry.file.startsWith(proofPrefix) || ports.has(entry.file)) continue;
      const at = placementOf(entry.file, srcRoot, layerNames);
      if (!at.placed) continue;
      const key = `${entry.file}\u0000${entry.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (documented(entry.name, entry.value)) continue;
      const fix =
        at.layer === "primitives"
          ? `Numeric parameter ${entry.name} = ${entry.value} is not documented in any topic under ${specRoot}: document its value (or unit-equivalent) in a topic spec, or remove the constant.`
          : `Numeric parameter ${entry.name} = ${entry.value} is hardcoded outside primitives and not documented in any topic under ${specRoot}: move behavioral parameters to primitives as data and document its value (or unit-equivalent) in a topic spec, or remove the constant.`;
      findings.push({
        ...finding("R4", "undocumented-parameter", entry.file, fix, entry.name),
        category: "legacy-debt",
        status: "violation",
        blocking: true,
        limit: "",
      });
    }
  }
  return findings.sort(byDebtKey);
}
