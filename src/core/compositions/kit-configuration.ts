import { JSON_SCHEMA, load } from "js-yaml";
import type { KitConfig } from "../primitives/default-config.js";
import { type Declaration, isRecord, isText, isTexts, isZone, normalizedPath, relativeLocation, texts } from "../readings/config-values.js";
import { configIssues } from "../readings/config-schema.js";
import { configuredGenerated } from "../readings/generated-check.js";
import { configuredLayout } from "../readings/layout-configuration.js";
import { legacyZones } from "../readings/legacy-zone-configuration.js";
import { configuredLimits } from "../readings/limit-configuration.js";
import { configuredCeilings } from "../readings/measure-ceilings.js";
import { configuredPending } from "../readings/pending-claims.js";
import { configuredRefinements } from "../readings/refinement-configuration.js";
import { configuredRules } from "../readings/rule-switch.js";
import { verification } from "../readings/verification-configuration.js";

export function kitConfig(text: string): Declaration {
  const fences = [...text.matchAll(/^```yaml[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/gm)];
  const fence = fences[0]?.[1];
  if (fences.length !== 1 || fence === undefined)
    throw new Error("A Kit configuration must contain one YAML configuration fence");
  const config = load(fence, { schema: JSON_SCHEMA });
  if (!isRecord(config)) throw new Error("A Kit configuration must declare a configuration mapping");
  return config;
}

export function configuredKit(defaults: KitConfig, declaration: Declaration): KitConfig {
  const issues = configIssues(declaration);
  if (issues.length > 0)
    throw new Error(
      [...issues.map((issue) => issue.message), "The keys Kit reads are listed in docs/reference.md."].join("\n"),
    );
  const app = declaration["app"];
  if (app !== undefined && !(isText(app) && app.trim())) throw new Error("Declare app as the app's name.");
  const roots = declaration["roots"];
  const src = isRecord(roots) ? roots["src"] : undefined;
  const spec = isRecord(roots) ? roots["spec"] : undefined;
  const oracle = isRecord(roots) ? roots["oracle"] : undefined;
  if (
    !isRecord(roots) ||
    Object.keys(roots).some((name) => !["src", "spec", "oracle"].includes(name)) ||
    !isText(spec) ||
    !spec.trim() ||
    !isText(oracle) ||
    !oracle.trim() ||
    !((isText(src) && src.trim()) || (isTexts(src) && src.length > 0 && src.every((path) => path.trim())))
  )
    throw new Error(
      "Declare roots.src as one path or a list of code roots, and roots.spec and roots.oracle as single paths.",
    );
  const terms = declaration["terms"];
  if (terms !== undefined && !isText(terms)) throw new Error("Declare the terms file as a path.");
  const separator = declaration["claim-separator"];
  if (separator !== undefined && !isText(separator)) throw new Error("Declare the claim separator as text.");
  const cohesion = declaration["cohesion"] === undefined ? undefined : configuredCohesion(declaration["cohesion"]);
  const compositions = declaration["compositions"];
  const compositionsMode = isRecord(compositions) ? compositions["mode"] : undefined;
  if (compositions !== undefined && compositionsMode !== "strict")
    throw new Error("Declare compositions.mode as strict, to enforce flat and effectful compositions.");
  const proofs = declaration["proofs"] === undefined ? undefined : configuredProofs(declaration["proofs"]);
  const registered = adapters(declaration["adapters"]);
  return {
    ...defaults,
    ...(isText(app) ? { app } : {}),
    srcRoot: isText(src) ? src.replace(/\/$/, "") : src.map((path) => path.replace(/\/$/, "")).sort(),
    specRoot: spec.replace(/\/$/, ""),
    oracleRoot: oracle.replace(/\/$/, ""),
    ...(declaration["layout"] === undefined ? {} : { layout: configuredLayout(declaration["layout"]) }),
    termsFile: terms ?? defaults.termsFile,
    ...(separator === undefined ? {} : { claimSeparator: separator }),
    ...(declaration["verify"] === undefined ? {} : { verify: verification(declaration["verify"], registered.map((adapter) => adapter.capability)) }),
    legacyAreas: texts(declaration["legacy-areas"], "legacy-areas"),
    legacyZones: legacyZones(declaration["legacy-zones"]),
    exceptions: texts(declaration["exceptions"], "exceptions"),
    ...(declaration["bootstraps"] === undefined ? {} : { bootstraps: sourcePathList(declaration["bootstraps"], "bootstraps") }),
    ...(declaration["entries"] === undefined ? {} : { entries: sourcePathList(declaration["entries"], "entries") }),
    ...(declaration["limits"] === undefined ? {} : { limits: configuredLimits(declaration["limits"]) }),
    ...(declaration["comments"] === undefined ? {} : { comments: configuredComments(declaration["comments"]) }),
    ...(declaration["engines"] === undefined ? {} : { engines: configuredEngines(declaration["engines"]) }),
    ...(declaration["escapes"] === undefined ? {} : { escapes: configuredEscapes(declaration["escapes"]) }),
    ...(proofs === undefined ? {} : { proofs }),
    ...(declaration["stripped"] === undefined ? {} : { stripped: configuredStripped(declaration["stripped"]) }),
    ...(declaration["measures"] === undefined ? {} : { measures: configuredCeilings(declaration["measures"]) }),
    ...(declaration["rules"] === undefined ? {} : { rules: configuredRules(declaration["rules"]) }),
    ...(cohesion === undefined ? {} : { cohesion }),
    ...(compositionsMode === "strict" ? { compositions: { mode: "strict" } } : {}),
    ...(declaration["pending"] === undefined ? {} : { pending: configuredPending(declaration["pending"]) }),
    ...(declaration["refinements"] === undefined ? {} : { refinements: configuredRefinements(declaration["refinements"]) }),
    ...(declaration["generated"] === undefined ? {} : { generated: configuredGenerated(declaration["generated"]) }),
    dependencyExclusions: dependencyExclusions(declaration["dependency-exclusions"]),
    ignore: ignoredPaths(declaration["ignore"]),
    ...(declaration["assets"] === undefined
      ? {}
      : {
          assets: texts(declaration["assets"], "assets").map((suffix, index) => {
            if (
              !/^\.[^\s/\\]+$/.test(suffix) ||
              /^\.(?:[cm]?[jt]sx?)(?:$|[?#])/i.test(suffix)
            )
              throw new Error(
                `assets[${index}]: declare a non-code asset suffix starting with '.' (such as .css, .json, or .txt?raw).`,
              );
            return suffix;
          }),
        }),
    adapters: registered,
    packages: packages(declaration["packages"]),
  };
}

function configuredProofs(declared: unknown): NonNullable<KitConfig["proofs"]> {
  if (!isRecord(declared))
    throw new Error("Declare proofs.mode as property, proofs.branches, proofs.parameters, or proofs.singleProof as true or false, proofs.attribution as runtime, or proofs.ports as source paths.");
  const out: { mode?: "property"; branches?: boolean; attribution?: "runtime"; ports?: readonly string[]; parameters?: boolean; singleProof?: boolean } = {};
  let count = 0;
  if (declared["mode"] !== undefined) {
    if (declared["mode"] !== "property")
      throw new Error("Declare proofs.mode as property, to require fast-check property proofs across test cases.");
    out.mode = "property";
    count += 1;
  }
  if (declared["branches"] !== undefined) {
    if (typeof declared["branches"] !== "boolean")
      throw new Error("Declare proofs.branches as true or false.");
    out.branches = declared["branches"];
    count += 1;
  }
  if (declared["attribution"] !== undefined) {
    if (declared["attribution"] !== "runtime")
      throw new Error("Declare proofs.attribution as runtime, to derive claim attribution from V8 runs.");
    out.attribution = "runtime";
    count += 1;
  }
  if (declared["ports"] !== undefined) {
    const ports = sourcePathList(declared["ports"], "ports");
    if (ports.length === 0)
      throw new Error("Declare proofs.ports as a nonempty list of exact relative port module paths.");
    out.ports = ports;
    count += 1;
  }
  if (declared["parameters"] !== undefined) {
    if (typeof declared["parameters"] !== "boolean")
      throw new Error("Declare proofs.parameters as true or false.");
    out.parameters = declared["parameters"];
    count += 1;
  }
  if (declared["singleProof"] !== undefined) {
    if (typeof declared["singleProof"] !== "boolean")
      throw new Error("Declare proofs.singleProof as true or false.");
    out.singleProof = declared["singleProof"];
    count += 1;
  }
  if (count === 0)
    throw new Error("Declare proofs.mode as property, proofs.branches, proofs.parameters, or proofs.singleProof as true or false, proofs.attribution as runtime, or proofs.ports as source paths.");
  return out;
}

function configuredCohesion(declared: unknown): NonNullable<KitConfig["cohesion"]> {
  if (!isRecord(declared))
    throw new Error("Declare cohesion as a mapping of options (importGroups, internalIslands, narrow, singleTopic, readingFanOut, readingForwarders, stringProtocols, shellStringProtocols, parseAtBoundary, discriminatedStates, duplicateHelpers).");
  const keys = [
    "importGroups",
    "internalIslands",
    "narrow",
    "singleTopic",
    "readingForwarders",
    "stringProtocols",
    "shellStringProtocols",
    "parseAtBoundary",
    "discriminatedStates",
    "duplicateHelpers",
  ] as const;
  const out: {
    importGroups?: boolean;
    internalIslands?: boolean;
    narrow?: boolean;
    singleTopic?: boolean;
    readingFanOut?: number;
    readingForwarders?: boolean;
    stringProtocols?: boolean;
    shellStringProtocols?: boolean;
    parseAtBoundary?: boolean;
    discriminatedStates?: boolean;
    duplicateHelpers?: boolean;
  } = {};
  let count = 0;
  for (const key of keys) {
    const val = declared[key];
    if (val === undefined) continue;
    if (typeof val !== "boolean")
      throw new Error(`Declare cohesion.${key} as true or false.`);
    out[key] = val;
    count += 1;
  }
  const fanOut = declared["readingFanOut"];
  if (fanOut !== undefined) {
    if (typeof fanOut !== "number" || !Number.isInteger(fanOut) || fanOut < 1)
      throw new Error("Declare cohesion.readingFanOut as a whole number above zero, such as 6.");
    out.readingFanOut = fanOut;
    count += 1;
  }
  if (count === 0)
    throw new Error("Declare at least one option under cohesion (importGroups, internalIslands, narrow, singleTopic, readingFanOut, readingForwarders, stringProtocols, shellStringProtocols, parseAtBoundary, discriminatedStates, duplicateHelpers).");
  return out;
}

function configuredEscapes(declared: unknown): NonNullable<KitConfig["escapes"]> {
  if (!isRecord(declared) || declared["scope"] !== "all")
    throw new Error("Declare escapes.scope as all, to hold the type escapes of every test file.");
  return { scope: "all" };
}

function configuredStripped(declared: unknown): readonly string[] {
  if (!Array.isArray(declared)) throw new Error("Declare stripped as a list of the TypeScript modules each JavaScript twin is stripped from.");
  return declared.map((path: unknown, index) => {
    if (isText(path) && /\.[cm]?ts$/.test(path) && relativeLocation(path) && path === normalizedPath(path) && !path.split("/").includes(".."))
      return path;
    throw new Error(`stripped[${index}]: name a relative .mts, .cts or .ts module whose twin is generated from it.`);
  });
}

function configuredEngines(declared: unknown): NonNullable<KitConfig["engines"]> {
  const root = isRecord(declared) ? declared["root"] : undefined;
  const map = isRecord(declared) ? declared["map"] : undefined;
  const topics = isRecord(declared) ? declared["topics"] : undefined;
  if (!(isText(root) && relativeLocation(root)))
    throw new Error("engines.root: name the relative directory whose code files are measured, such as src/core.");
  if (!(isText(map) && /\.md$/.test(map) && relativeLocation(map)))
    throw new Error("engines.map: name the relative Markdown page kit generate writes, such as docs/engine-map.md.");
  if (!isRecord(topics) || Object.values(topics).some((engine) => !(isText(engine) && engine.trim())))
    throw new Error("engines.topics: map each topic, by its file name without .md, to its engine's name.");
  return { root, map, topics: Object.fromEntries(Object.entries(topics).map(([topic, engine]) => [topic, String(engine)])) };
}

function configuredComments(declared: unknown): NonNullable<KitConfig["comments"]> {
  const platforms = isRecord(declared) ? declared["platforms"] : undefined;
  if (!isTexts(platforms) || platforms.some((name) => !name.trim()))
    throw new Error("Declare comments.platforms as a list of the platform names a platform: comment may name.");
  return { platforms };
}

function sourcePathList(declared: unknown, key: "bootstraps" | "entries" | "ports"): readonly string[] {
  if (declared === undefined) return [];
  if (!isTexts(declared)) throw new Error(`The Kit configuration's ${key} must list exact application source paths.`);
  for (const path of declared)
    if (
      !path ||
      path.endsWith("/") ||
      !relativeLocation(path) ||
      path !== normalizedPath(path) ||
      path === "." ||
      path.split("/").includes("..") ||
      /[*?\[\]{}\\]/.test(path)
    )
      throw new Error(
        `The Kit configuration's ${key === "bootstraps" ? "bootstrap" : key === "ports" ? "port" : "entry"} ${JSON.stringify(path)} must be an exact relative source path inside the app.`,
      );
  if (new Set(declared).size !== declared.length)
    throw new Error(`The Kit configuration's ${key} must not repeat a source path.`);
  return [...declared].sort();
}

function dependencyExclusions(declared: unknown): NonNullable<KitConfig["dependencyExclusions"]> {
  if (declared === undefined) return [];
  if (!Array.isArray(declared)) throw new Error("The Kit configuration's dependency-exclusions must list rules.");
  return declared.map((rule: unknown, index) => {
    const from = isRecord(rule) ? rule["from"] : undefined;
    const to = isRecord(rule) ? rule["to"] : undefined;
    const imports = isRecord(rule) ? rule["imports"] : undefined;
    const reach = isRecord(rule) ? rule["reach"] : undefined;
    if (
      isText(from) &&
      isText(to) &&
      (imports === "all" || imports === "runtime") &&
      (reach === "direct" || reach === "transitive")
    )
      return { from, to, imports, reach };
    throw new Error(
      `dependency-exclusions[${index}]: a dependency exclusion declares from, to, imports (all or runtime) and reach (direct or transitive).`,
    );
  });
}

function adapters(declared: unknown): NonNullable<KitConfig["adapters"]> {
  if (declared === undefined) return [];
  if (!Array.isArray(declared)) throw new Error("The Kit configuration's adapters must list registrations.");
  return declared.map((row: unknown, index) => {
    if (!isRecord(row)) throw new Error(`adapters[${index}]: an adapter registration is a mapping.`);
    const { module, export: name, capability, kind, zones, contract, primitives, globals } = row;
    const contractType = isRecord(contract) ? contract["type"] : undefined;
    if (
      !isText(module) ||
      !isText(name) ||
      !isText(capability) ||
      (kind !== "external" && kind !== "produce" && kind !== "apply") ||
      !Array.isArray(zones) ||
      !zones.every(isZone) ||
      (contract !== undefined && !isText(contractType)) ||
      (primitives !== undefined &&
        !(Array.isArray(primitives) && primitives.every((each) => each === "clock" || each === "randomness")))
    )
      throw new Error(
        `adapters[${index}]: an adapter registration declares module, export, capability, kind (external, produce or apply) ` +
          "and zones, and optionally a contract type, primitives (clock or randomness), globals and packages.",
      );
    return {
      module,
      export: name,
      capability,
      kind,
      zones,
      ...(isText(contractType) ? { contract: { type: contractType } } : {}),
      ...(primitives === undefined ? {} : { primitives }),
      ...(globals === undefined ? {} : { globals: texts(globals, "adapter globals") }),
      ...(row["packages"] === undefined ? {} : { packages: texts(row["packages"], "adapter packages") }),
    };
  });
}

function packages(declared: unknown): NonNullable<KitConfig["packages"]> {
  if (declared === undefined) return [];
  if (!Array.isArray(declared)) throw new Error("The Kit configuration's packages must list package contracts.");
  return declared.map((row: unknown, index) => {
    const name = isRecord(row) ? row["name"] : undefined;
    const capabilities = isRecord(row) ? row["capabilities"] : undefined;
    const entrypointExports = isRecord(row) ? row["entrypointExports"] : undefined;
    if (!isText(name) || !isTexts(capabilities) || (entrypointExports !== undefined && !isTexts(entrypointExports)))
      throw new Error(
        `packages[${index}]: a package contract declares a name, its capabilities and optionally its entrypoint exports.`,
      );
    return { name, capabilities, ...(entrypointExports === undefined ? {} : { entrypointExports }) };
  });
}

export function ignoredPaths(declared: unknown): string[] {
  if (declared === undefined || declared === null) return [];
  const paths: unknown = isText(declared) ? [declared] : declared;
  if (!Array.isArray(paths)) throw new Error("The Kit configuration's ignore must list relative paths.");
  return [
    ...new Set(
      paths.map((path: unknown) => {
        const normalized = isText(path) ? normalizedPath(path) : "";
        if (!isText(path) || !normalized || normalized === "." || !relativeLocation(path) || normalized.split("/").includes(".."))
          throw new Error(
            `The Kit configuration's ignore entry ${JSON.stringify(path)} must be a relative path inside the app, without patterns.`,
          );
        return normalized;
      }),
    ),
  ].sort();
}
