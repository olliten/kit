import type { KitConfig } from "../primitives/default-config.js";
import { entrypointOf } from "./placement-of.js";

export const ADOPTABLE_SCOPES = [
  "comment-shape",
  "escapes-in-tests",
  "proof-scope-per-test",
  "export-name",
  "disconnected-exports",
  "property-proofs",
  "unreachable-exports",
  "import-groups",
  "strict-compositions",
  "pure-composition-helpers",
  "internal-islands",
  "narrow-cohesion",
  "single-topic",
  "reading-fanout",
  "reading-forwarders",
  "string-protocols",
  "shell-string-protocols",
  "parse-at-boundary",
  "discriminated-states",
  "duplicate-helpers",
  "ungoverned-function",
  "ungoverned-branch",
  "port-boundary",
  "undocumented-parameter",
  "excerpt-cohesion",
  "single-proof",
] as const;

const TEST = /\.test\.[mc]?[jt]sx?$/;

export function scopeOf(key: string, config: KitConfig): string | undefined {
  const [rule, check, path = "", detail = ""] = key.split(":");
  if (rule === "R3" && check === "comment-shape") return "comment-shape";
  if (rule === "R4" && check === "proof-scope") return "proof-scope-per-test";
  if (rule === "R3" && check === "export-name") return "export-name";
  if (rule === "R4" && check === "disconnected-exports") return "disconnected-exports";
  if (rule === "R4" && check === "example-test") return "property-proofs";
  if (rule === "R1" && check === "unreachable-export") return "unreachable-exports";
  if (rule === "R4" && check === "import-groups") return "import-groups";
  if (rule === "R4" && check === "internal-islands") return "internal-islands";
  if (rule === "R4" && check === "narrow-cohesion") return "narrow-cohesion";
  if (rule === "R4" && check === "topic-spread") return "single-topic";
  if (rule === "R4" && check === "reading-fanout") return "reading-fanout";
  if (rule === "R4" && check === "reading-forwarder") return "reading-forwarders";
  if (rule === "R4" && check === "string-protocol") return "string-protocols";
  if (rule === "R4" && check === "shell-string-protocol") return "shell-string-protocols";
  if (rule === "R1" && check === "unparsed-core-edge") return "parse-at-boundary";
  if (rule === "R4" && check === "flat-tagged-bag") return "discriminated-states";
  if (rule === "R4" && check === "duplicate-helper") return "duplicate-helpers";
  if (rule === "R4" && check === "ungoverned-function") return "ungoverned-function";
  if (rule === "R4" && check === "ungoverned-branch") return "ungoverned-branch";
  if (rule === "R4" && (check === "port-boundary" || check === "spec-internal-type")) return "port-boundary";
  if (rule === "R4" && check === "undocumented-parameter") return "undocumented-parameter";
  if (rule === "R4" && check === "excerpt-cohesion") return "excerpt-cohesion";
  if (rule === "R3" && check === "claim-variant") return "single-proof";
  if (rule === "R1" && check === "pure-helper-in-composition") return "pure-composition-helpers";
  if (
    (rule === "R2" && check === "composition-edge") ||
    (rule === "R1" && (check === "pure-composition" || check === "shell-producer"))
  )
    return "strict-compositions";
  if (rule === "R3" && check === "retired-word") return `retired-word:${key.slice(key.lastIndexOf(":") + 1)}`;
  if (rule === "R3" && (check === "retiring-citation" || check === "retiring-proof") && detail)
    return `retiring-claim:${detail}`;
  if (rule === "R1" && check === "type-escape" && TEST.test(path) && !entrypointOf(path, config.exceptions ?? [], config.oracleRoot))
    return "escapes-in-tests";
  return undefined;
}

const RETIRED = /^retired-word:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RETIRING = /^retiring-claim:[\w-]+$/;

export function enforcedScopes(
  config: KitConfig,
  retired: readonly string[] = [],
  retiring: readonly string[] = [],
): string[] {
  return [
    ...ADOPTABLE_SCOPES.filter(
      (scope) =>
        (scope !== "escapes-in-tests" || config.escapes?.scope === "all") &&
        (scope !== "property-proofs" || config.proofs?.mode === "property") &&
        (scope !== "unreachable-exports" || (config.entries?.length ?? 0) > 0) &&
        (scope !== "import-groups" || config.cohesion?.importGroups === true) &&
        (scope !== "internal-islands" || config.cohesion?.internalIslands === true) &&
        (scope !== "narrow-cohesion" || config.cohesion?.narrow === true) &&
        (scope !== "single-topic" || config.cohesion?.singleTopic === true) &&
        (scope !== "reading-fanout" || config.cohesion?.readingFanOut !== undefined) &&
        (scope !== "reading-forwarders" || config.cohesion?.readingForwarders === true) &&
        (scope !== "string-protocols" || config.cohesion?.stringProtocols === true) &&
        (scope !== "shell-string-protocols" || config.cohesion?.shellStringProtocols === true) &&
        (scope !== "parse-at-boundary" || config.cohesion?.parseAtBoundary === true) &&
        (scope !== "discriminated-states" || config.cohesion?.discriminatedStates === true) &&
        (scope !== "duplicate-helpers" || config.cohesion?.duplicateHelpers === true) &&
        (scope !== "strict-compositions" || config.compositions?.mode === "strict") &&
        (scope !== "pure-composition-helpers" || config.compositions?.mode === "strict") &&
        (scope !== "ungoverned-function" ||
          !(config.rules?.["ungoverned-function"] !== undefined && "off" in config.rules["ungoverned-function"])) &&
        (scope !== "ungoverned-branch" ||
          (config.proofs?.branches === true &&
            !(config.rules?.["ungoverned-branch"] !== undefined && "off" in config.rules["ungoverned-branch"]))) &&
        (scope !== "port-boundary" || (config.proofs?.ports?.length ?? 0) > 0) &&
        (scope !== "undocumented-parameter" || config.proofs?.parameters === true) &&
        (scope !== "excerpt-cohesion" ||
          !(config.rules?.["excerpt-cohesion"] !== undefined && "off" in config.rules["excerpt-cohesion"])) &&
        (scope !== "single-proof" || config.proofs?.singleProof === true),
    ),
    ...[...new Set(retired.map((word) => `retired-word:${word.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join("-")}`))].sort(),
    ...[...new Set(retiring.filter(Boolean).map((anchor) => `retiring-claim:${anchor}`))].sort(),
  ];
}

export function recordedScopes(text: string | undefined, path: string): string[] {
  if (text === undefined) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (!Array.isArray(parsed) ||
    parsed.some((scope) =>
      !ADOPTABLE_SCOPES.some((known) => known === scope) &&
      !(typeof scope === "string" && (RETIRED.test(scope) || RETIRING.test(scope)))))
    throw new Error(`${path}: list the scopes the baseline was tightened under, from ${ADOPTABLE_SCOPES.join(", ")}.`);
  return parsed.map(String);
}

export function scopesFileOf(baseline: string): string {
  return baseline.endsWith(".json") ? `${baseline.slice(0, -".json".length)}.scopes` : `${baseline}/.scopes`;
}

export function scopeAdoption(
  keys: Iterable<string>,
  config: KitConfig,
  recorded: readonly string[],
  retired: readonly string[] = [],
  retiring: readonly string[] = [],
): Set<string> {
  const enforced = enforcedScopes(config, retired, retiring);
  return new Set([...keys].filter((key) => {
    const scope = scopeOf(key, config);
    return scope !== undefined && enforced.includes(scope) && !recorded.includes(scope);
  }));
}
