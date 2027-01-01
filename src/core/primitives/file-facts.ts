import type { CompilerFacts } from "./compiler-facts.js";
import type { SourceSize } from "./file.js";

type Project = CompilerFacts["projects"][number];

export interface FileFacts {
  readonly diagnostics: Project["diagnostics"];
  readonly imports: Project["imports"];
  readonly exports: Project["exports"];
  readonly globals: Project["globals"];
  readonly escapes: Project["escapes"];
  readonly parameters: Project["parameters"];
  readonly contracts: Project["contracts"];
  readonly accesses: Project["accesses"];
  readonly constructions: Project["constructions"];
  readonly termSources: NonNullable<Project["termFacts"]>["sources"];
  readonly termTypes: NonNullable<Project["termFacts"]>["types"];
  readonly functions: NonNullable<Project["functions"]>;
  readonly moduleLinks?: Project["moduleLinks"];
  readonly exportTypes?: Project["exportTypes"];
  readonly exportTypeFields?: Project["exportTypeFields"];
  readonly internalNodes?: Project["internalNodes"];
  readonly exportReach?: Project["exportReach"];
  readonly propertyTests?: Project["propertyTests"];
  readonly portTypes?: Project["portTypes"];
  readonly parameterConstants?: Project["parameterConstants"];
  readonly forwardingExports?: Project["forwardingExports"];
  readonly protocolTags?: Project["protocolTags"];
  readonly unparsedEdges?: Project["unparsedEdges"];
  readonly taggedBagTypes?: Project["taggedBagTypes"];
  readonly taggedFieldAccesses?: Project["taggedFieldAccesses"];
  readonly helperFingerprints?: Project["helperFingerprints"];
  readonly size: SourceSize | null;
}

export type StoredProof = NonNullable<Project["proofs"]>[number];

export interface StoredReach {
  readonly proof: StoredProof;
  readonly states: Readonly<Record<string, string>>;
}
