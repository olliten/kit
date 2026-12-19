// The config an app declares; every root is relative to the app root the snapshot was read from.
export interface KitConfig {
  // The app's name, as Kit's output names it.
  readonly app?: string;
  readonly srcRoot: string | readonly string[];
  readonly oracleRoot: string;
  readonly specRoot: string;
  // Opt in to directory roles; these existing locations remain checked legacy code, never extra module roots.
  readonly layout?: { readonly legacy: readonly string[] };
  // The app's language: one `- **term** — meaning` line per domain term (R3, names).
  readonly termsFile: string;
  // The small words a name may carry without a term line (R3, names).
  readonly connectors: readonly string[];
  // The suffixes that make a term's plural, which matches as the term itself (R3, names).
  readonly plurals: readonly string[];
  // How the spec marks a claim anchor, as a regular expression (R3, comments).
  readonly anchor: string;
  readonly claimSeparator?: string;
  readonly legacyAreas?: readonly string[];
  // A prefix row zones every legacy file under its root; a files row zones exactly the files it lists, each
  // recorded as debt, so the row can only shrink.
  readonly legacyZones?: readonly (
    | { readonly root: string; readonly zone: "core" | "shell" | "substrate" }
    | { readonly files: readonly string[]; readonly zone: "core" | "shell" | "substrate" }
  )[];
  // Exact executable entrypoints outside zones, including claim proofs. This grants wiring permission
  // only to each named file; its authority and dependencies remain checked.
  readonly exceptions?: readonly string[];
  // Exact application bootstrap sources used to qualify independent proofs. These grant no wiring or
  // authority exemption and may live in checked legacy or placed code.
  readonly bootstraps?: readonly string[];
  // The size limits an app opts into; a limit it doesn't declare is not checked.
  readonly limits?: { readonly functionLines: number };
  // The ceilings an app declares for named measures: a measured finding the baseline records nothing for is
  // admitted while each of its measures is within its ceiling.
  readonly measures?: MeasureCeilings;
  // The refinement constructors an app registers, each by its module and export: the only functions whose type
  // assertion, producing their branded result past a runtime check, is not an escape.
  readonly refinements?: readonly { readonly module: string; readonly export: string }[];
  // The rules an app switches off, each with the reason it declares; only the rules that read what tests ran may be.
  // The authority rules a test may need, to drive a browser or the runtime, may instead be scoped to production
  // code, with the reason they are off on tests.
  readonly rules?: { readonly [rule in RunRule]?: { readonly off: string } } & {
    readonly [rule in ScopedRule]?: { readonly tests: "off"; readonly reason: string };
  };
  // The claims awaiting their proof and the tests awaiting their claim's new anchor, each declared with its reason.
  readonly pending?: readonly Pending[];
  // The modules generated from a claim's rows, each named with that claim as `<topic file>:<anchor>`.
  readonly generated?: readonly Generated[];
  // Explicit separation of local code. Selectors are exact relative files or directory prefixes.
  readonly dependencyExclusions?: readonly {
    readonly from: string;
    readonly to: string;
    readonly imports: "all" | "runtime";
    readonly reach: "direct" | "transitive";
  }[];
  // Paths under the app root the kit never lists or reads, such as generated evidence. Nothing may import
  // from them, since an import into a path the kit cannot see would be a lost edge.
  readonly ignore?: readonly string[];
  // The words that mark debt in a comment, where debt never lives (R3, comments).
  readonly debtMarkers: readonly string[];
  readonly comments?: { readonly platforms: readonly string[] };
  // What `kit verify` requires: whole-tree checks, each one command, run with the tests or after them, once the
  // checks it needs have passed, and the groups of tests, in declared order. A test command that writes the test's
  // LCOV report into the directory `{dir}` keeps what each test ran, and when every group's does, turns on the
  // rules that read it.
  readonly verify?: {
    readonly checks: readonly {
      readonly id: string;
      readonly command: string;
      readonly after?: "tests";
      readonly needs?: readonly string[];
    }[];
    readonly tests?: readonly TestGroup[];
    // How much runs at once: a check or a test run alone takes one, a chunk run in one invocation half.
    readonly capacity?: number;
    // The ref prefix on `origin` under which kept passes are shared with every other clone, one ref per runtime
    // and day.
    readonly share?: string;
  };
  readonly layerNames?: {
    readonly primitives: string;
    readonly readings: string;
    readonly adapters: string;
    readonly compositions: string;
  };
  readonly packages?: readonly {
    readonly name: string;
    readonly capabilities: readonly string[];
    // An effectful package boundary restricted to exact entrypoints and these named runtime exports.
    // This is not a purity declaration; callbacks retain the package's capabilities.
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
    // Packages only this adapter's module may import at runtime, granting its capability there.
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

// One group of an app's tests: the command that runs one test file `{test}`, for each test under the directories
// `under` lists that the group takes. A group naming modules in `reaching`, or capabilities in `capabilities`,
// takes the tests whose imports reach one of those modules or a module an adapter registers with one of those
// capabilities; one naming neither takes the tests no earlier group took.
export interface TestGroup {
  readonly id?: string;
  readonly contexts?: readonly string[];
  readonly command: string;
  readonly under: readonly string[];
  readonly reaching?: readonly string[];
  readonly capabilities?: readonly string[];
  // How many of the group's commands run at once, such as one for tests that share a browser.
  readonly capacity?: number;
}

// The rules that read what tests ran from each test's coverage, and so the only ones an app may switch off.
export type RunRule = "ungoverned-function" | "excerpt-cohesion";

// The authority rules an app may scope to production code, since a test that drives a browser or the runtime uses
// its host's authority by design.
export type ScopedRule = "native-authority" | "ambient-global";

// A module generated from a claim's rows, and that claim, named by its topic file and anchor as `<file>:<anchor>`.
export interface Generated {
  readonly module: string;
  readonly claim: string;
}

// A claim awaiting its proof, named by its topic file and anchor as `<file>:<anchor>`, or a test awaiting its
// claim's new anchor, named by its path; either with the reason it is pending.
export type Pending = { readonly claim: string; readonly reason: string } | { readonly test: string; readonly reason: string };

// Each named measure's ceiling, a whole number from zero, keyed by the measure's name.
export type MeasureCeilings = Readonly<Record<string, { readonly ceiling: number }>>;
