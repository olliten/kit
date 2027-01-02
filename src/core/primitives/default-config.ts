export interface KitConfig {
  readonly app?: string;
  readonly srcRoot: string | readonly string[];
  readonly oracleRoot: string;
  readonly specRoot: string;
  readonly layout?: { readonly legacy: readonly string[]; readonly tools?: readonly string[] };
  readonly termsFile: string;
  readonly connectors: readonly string[];
  readonly plurals: readonly string[];
  readonly anchor: string;
  readonly claimSeparator?: string;
  readonly legacyAreas?: readonly string[];
  readonly legacyZones?: readonly (
    | { readonly root: string; readonly zone: "core" | "shell" | "substrate" }
    | { readonly files: readonly string[]; readonly zone: "core" | "shell" | "substrate" }
  )[];
  readonly exceptions?: readonly string[];
  readonly bootstraps?: readonly string[];
  readonly entries?: readonly string[];
  readonly limits?: { readonly functionLines: number };
  readonly measures?: MeasureCeilings;
  readonly refinements?: readonly { readonly module: string; readonly export: string }[];
  readonly rules?: { readonly [rule in RunRule]?: RunRuleSetting } & {
    readonly [rule in ScopedRule]?: { readonly tests: "off"; readonly reason: string };
  };
  readonly cohesion?: {
    readonly importGroups?: boolean;
    readonly internalIslands?: boolean;
    readonly narrow?: boolean;
    readonly singleTopic?: boolean;
    readonly readingFanOut?: number;
    readonly readingForwarders?: boolean;
    readonly stringProtocols?: boolean;
    readonly shellStringProtocols?: boolean;
    readonly parseAtBoundary?: boolean;
    readonly discriminatedStates?: boolean;
    readonly duplicateHelpers?: boolean;
  };
  readonly compositions?: { readonly mode?: "strict" };
  readonly pending?: readonly Pending[];
  readonly generated?: readonly Generated[];
  readonly dependencyExclusions?: readonly {
    readonly from: string;
    readonly to: string;
    readonly imports: "all" | "runtime";
    readonly reach: "direct" | "transitive";
  }[];
  readonly ignore?: readonly string[];
  readonly debtMarkers: readonly string[];
  readonly comments?: { readonly platforms: readonly string[] };
  readonly engines?: { readonly root: string; readonly map: string; readonly topics: Readonly<Record<string, string>> };
  readonly escapes?: { readonly scope: "all" };
  readonly proofs?: {
    readonly mode?: "property";
    readonly branches?: boolean;
    readonly attribution?: "runtime";
    readonly ports?: readonly string[];
    readonly parameters?: boolean;
    readonly singleProof?: boolean;
  };
  readonly stripped?: readonly string[];
  readonly verify?: {
    readonly checks: readonly {
      readonly id: string;
      readonly command: string;
      readonly after?: "tests";
      readonly needs?: readonly string[];
    }[];
    readonly tests?: readonly TestGroup[];
    readonly capacity?: number;
    readonly share?: string;
    readonly env?: readonly string[];
  };
  readonly layerNames?: {
    readonly primitives: string;
    readonly readings: string;
    readonly adapters: string;
    readonly compositions: string;
  };
  readonly assets?: readonly string[];
  readonly packages?: readonly {
    readonly name: string;
    readonly capabilities: readonly string[];
    readonly entrypointExports?: readonly string[];
  }[];
  readonly adapters?: readonly {
    readonly module: string;
    readonly export: string;
    readonly capability: string;
    readonly kind: "external" | "produce" | "apply";
    readonly zones: readonly ("core" | "shell" | "substrate")[];
    readonly contract?: { readonly type: string };
    readonly primitives?: readonly ("clock" | "randomness")[];
    readonly globals?: readonly string[];
    readonly packages?: readonly string[];
  }[];
}

export const DEFAULT_CONFIG: KitConfig = {
  srcRoot: "src",
  oracleRoot: "oracle",
  specRoot: "spec",
  termsFile: "spec/terms.md",
  connectors: ["of", "to", "by", "at", "in", "on", "is", "a", "the"],
  plurals: ["s", "es"],
  anchor: "\\{#[\\w-]+\\}",
  debtMarkers: ["TODO", "FIXME", "XXX", "HACK"],
};

export interface TestGroup {
  readonly id?: string;
  readonly contexts?: readonly string[];
  readonly command: string;
  readonly under: readonly string[];
  readonly reaching?: readonly string[];
  readonly capabilities?: readonly string[];
  readonly capacity?: number;
  readonly chunk?: number;
  readonly exclusive?: boolean;
}

export type RunRule = "ungoverned-function" | "ungoverned-branch" | "excerpt-cohesion";

export type RunRuleSetting =
  | { readonly off: string }
  | { readonly browser: "off"; readonly reason: string };

export type ScopedRule = "native-authority" | "ambient-global";

export interface Generated {
  readonly module: string;
  readonly claim: string;
}

export type Pending = { readonly claim: string; readonly reason: string } | { readonly test: string; readonly reason: string };

export type MeasureCeilings = Readonly<Record<string, { readonly ceiling: number }>>;
