export interface NativeAuthority {
  readonly root: { readonly file: string; readonly name: string };
  readonly bases: readonly { readonly file: string; readonly name: string }[];
  readonly windowOnly?: true;
}

export interface ExportReachFact {
  readonly file: string;
  readonly holder: string;
  readonly targetFile: string;
  readonly targetExport: string;
  readonly property?: string;
}

export interface InternalNodeFact {
  readonly file: string;
  readonly name: string;
  readonly kind: "function" | "value";
  readonly nested?: true;
  readonly mutable?: true;
  readonly calls: readonly string[];
  readonly imports: readonly string[];
  readonly externalEffect?: true;
}

export interface ExportTypeFieldFact {
  readonly file: string;
  readonly export: string;
  readonly type: string;
  readonly field: string;
}

export interface ParameterConstantFact {
  readonly file: string;
  readonly name: string;
  readonly value: number;
}

export interface ForwardingExportFact {
  readonly file: string;
  readonly name: string;
  readonly targetFile: string;
  readonly targetExport: string;
  readonly kind: "alias" | "wrapper" | "namespace-member";
}

export interface ProtocolTagFact {
  readonly file: string;
  readonly kind: "build" | "parse";
  readonly prefix: string;
}

export interface UnparsedEdgeFact {
  readonly file: string;
  readonly export: string;
  readonly position: "param" | "return";
  readonly detail: "unknown" | "unknown-record";
}

export interface TaggedBagTypeFact {
  readonly file: string;
  readonly name: string;
  readonly tagField: string;
  readonly tagValues: readonly string[];
  readonly optionalFields: readonly string[];
}

export interface TaggedFieldAccessFact {
  readonly file: string;
  readonly type: string;
  readonly field: string;
  readonly narrowedTags: readonly string[] | null;
}

export interface HelperFingerprintFact {
  readonly file: string;
  readonly name: string;
  readonly fingerprint: string;
}

export interface CompilerFacts {
  readonly version: string;
  readonly projects: readonly {
    readonly file: string;
    readonly zone: "core" | "shell" | "substrate" | null;
    readonly settings: {
      readonly lib: readonly string[];
      readonly types: readonly string[] | null;
      readonly strict: boolean;
      readonly noImplicitAny: boolean;
      readonly strictNullChecks: boolean;
      readonly isolatedDeclarations: boolean;
    };
    readonly files: readonly string[];
    readonly ambientFiles: readonly string[];
    readonly diagnostics: readonly {
      readonly file: string | null;
      readonly code: number;
      readonly message: string;
      readonly start: number | null;
      readonly length: number | null;
      readonly category: "warning" | "error" | "suggestion" | "message";
    }[];
    readonly imports: readonly {
      readonly file: string;
      readonly specifier: string;
      readonly target: string | null;
      readonly declarationTarget?: string;
      readonly typeOnly: boolean;
      readonly namedImports?: readonly string[] | null;
    }[];
    readonly termFacts?: {
      readonly sources: readonly { readonly file: string; readonly factOnly: boolean }[];
      readonly types: readonly {
        readonly file: string;
        readonly name: string;
        readonly properties: readonly {
          readonly name: string;
          readonly types: readonly { readonly file: string; readonly name: string }[];
          readonly absence: readonly ("undefined" | "null")[];
          readonly other: boolean;
          readonly unsupported: boolean;
        }[];
      }[];
    };
    readonly parameters: readonly {
      readonly file: string;
      readonly start: number;
      readonly name: string;
      readonly callable: boolean;
      readonly accessor: boolean;
      readonly nativeAuthority?: readonly NativeAuthority[];
      readonly types: readonly { readonly file: string; readonly name: string }[];
    }[];
    readonly contracts: readonly {
      readonly file: string;
      readonly name: string;
      readonly operations: readonly string[];
      readonly type: { readonly file: string; readonly name: string } | null;
      readonly nativeAuthority?: readonly NativeAuthority[];
      readonly ports?: readonly { readonly file: string; readonly name: string }[];
    }[];
    readonly accesses: readonly {
      readonly file: string;
      readonly start: number;
      readonly kind: "clock" | "randomness" | "dynamic" | "native";
      readonly site?: string;
      readonly nativeAuthority?: readonly NativeAuthority[];
    }[];
    readonly constructions: readonly {
      readonly file: string;
      readonly start: number;
      readonly site?: string;
      readonly types: readonly { readonly file: string; readonly name: string }[];
      readonly spread: boolean;
      readonly callable: boolean;
    }[];
    readonly proofs?: readonly {
      readonly file: string;
      readonly reached: readonly string[];
      readonly whole: readonly string[];
      readonly declarations?: readonly { readonly file: string; readonly name: string }[];
      readonly uses?: readonly { readonly from: string; readonly to: string }[];
    }[];
    readonly exports: readonly {
      readonly file: string;
      readonly name: string;
      readonly declarationFile: string;
      readonly explicit: boolean;
      readonly any: boolean;
      readonly unknown: boolean;
      readonly primitive: boolean;
      readonly union: boolean;
      readonly satisfies: string | null;
      readonly resultType: { readonly file: string; readonly name: string } | null;
      readonly acceptsBehaviour?: true;
      readonly value?: true;
      readonly namespaceObject?: true;
      readonly namespaceProperties?: readonly {
        readonly property: string;
        readonly target: string;
        readonly own?: true;
      }[];
    }[];
    readonly moduleLinks?: readonly {
      readonly file: string;
      readonly from: string;
      readonly to: string;
    }[];
    readonly exportTypes?: readonly {
      readonly file: string;
      readonly export: string;
      readonly type: string;
      readonly role?: "param" | "return" | "both" | "body";
    }[];
    readonly exportTypeFields?: readonly ExportTypeFieldFact[];
    readonly internalNodes?: readonly InternalNodeFact[];
    readonly exportReach?: readonly ExportReachFact[];
    readonly forwardingExports?: readonly ForwardingExportFact[];
    readonly protocolTags?: readonly ProtocolTagFact[];
    readonly unparsedEdges?: readonly UnparsedEdgeFact[];
    readonly taggedBagTypes?: readonly TaggedBagTypeFact[];
    readonly taggedFieldAccesses?: readonly TaggedFieldAccessFact[];
    readonly helperFingerprints?: readonly HelperFingerprintFact[];
    readonly globals: readonly {
      readonly file: string;
      readonly name: string;
      readonly start: number;
      readonly declarationFile: string | null;
      readonly runtime: boolean;
      readonly selection?: string;
      readonly nativeAuthority?: readonly NativeAuthority[];
      readonly value?: boolean;
    }[];
    readonly escapes: readonly {
      readonly file: string;
      readonly start: number;
      readonly site?: string;
      readonly kind: "any" | "assertion" | "non-null" | "ignore" | "nocheck" | "expect-error";
      readonly holder?: string;
      readonly brand?: { readonly file: string; readonly name: string };
      readonly checked?: true;
    }[];
    readonly functions?: readonly {
      readonly file: string;
      readonly name: string;
      readonly line: number;
      readonly id: string;
      readonly holder: string | null;
      readonly lines: number;
      readonly start?: number;
      readonly end?: number;
    }[];
    readonly propertyTests?: readonly {
      readonly file: string;
      readonly title: string;
      readonly hasAssert: boolean;
      readonly trivialArbitrary: boolean;
      readonly singleRun: boolean;
      readonly unusedArbitrary?: boolean;
    }[];
    readonly portTypes?: readonly { readonly file: string; readonly name: string }[];
    readonly parameterConstants?: readonly ParameterConstantFact[];
  }[];
}
