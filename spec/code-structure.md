# Code structure

A module's path says what it may do: `src/<zone>/<layer>/<name>.ts`. The core decides and performs no
effect, the shell renders and turns input into data, and the substrate does I/O; within each zone,
primitives hold types and constants, readings derive facts, adapters own one external capability each, and
compositions wire the others into behaviour.

## Placement

- A source file is placed when its path is `<root>/<zone>/<layer>/<name>.ts`, read once by
  {{placement-of}} from {{zone}} and {{layer}}. The name before the first dot and the suffix after the
  last dot are both nonempty; a multi-part suffix does not change the name. Placement and authority use
  this same filename rule. Any other path, an old kind folder included, is legacy. The reader also
  accepts an explicit set of roots: those identities include the root, and the roots must be nonempty,
  distinct, non-overlapping relative directory paths without patterns or dot segments. An invalid set
  is an error; the existing single-root form keeps its identities unchanged. · {#placement-is-read-from-the-path}
  - Implementation: {{access-authority}}, {{capability-context}}, {{authority-recorder}}, {{fact-walk}}, {{compiler}}, {{finding}}
  - Proof: {{recorded-authority}}, {{project-snapshot}}
- Without a directory mapping in the config, the four layers keep their own names as folders
  ({{default-config}}, {{layer}}). · {#layers-default-to-their-names}
  - Implementation: {{package-contract}}, {{placement-of}}, {{capability-context}}, {{access-authority}}, {{global-authority}}, {{import-authority}}, {{edge-check}}, {{dependency-check}}, {{authority-graph}}, {{zone-authority-check}}, {{zone-permission}}, {{import-recorder}}, {{contract-recorder}}, {{authority-recorder}}, {{fact-walk}}, {{compiler}}, {{finding}}
  - Proof: {{recorded-imports}}, {{recorded-contracts}}, {{recorded-authority}}, {{project-snapshot}}

## Dependencies

- Within a zone, primitives import primitives, readings import primitives or readings, and compositions may
  import any layer. Adapters import only primitive data contracts. Across zones, imports point inward to the
  core; an import with a legacy end is not held, and a repeated import is one finding ({{placement-of}},
  {{finding}}). · {#imports-point-inward}
  - Implementation: {{dependency-check}}, {{import}}
  - Proof: {{fixture-snapshot}}

- Imports have no cycles; a cycle, a self-import included, is one finding at its first module that names
  every member. · {#imports-have-no-cycles}
  - Implementation: {{dependency-check}}, {{placement-of}}, {{finding}}
  - Proof: {{fixture-snapshot}}

- An explicit dependency exclusion selects existing origin and target code by relative file or directory
  paths, chooses all or runtime imports and direct or transitive reach, and follows compiler-resolved
  aliases and re-exports. Runtime separation ignores only established erased edges. Direct boundaries may
  use classified package contracts; transitive separation requires checked import evidence throughout,
  including through helpers. Missing evidence remains a blocking limit, and a baseline cannot waive an
  explicit exclusion or its limits ({{dependency-exclusions}}, {{default-config}}). · {#dependency-exclusions-are-checked}
  - Implementation: {{package-contract}}, {{import-recorder}}, {{fact-walk}}, {{compiler}}, {{finding}}
  - Proof: {{recorded-imports}}, {{project-snapshot}}, {{fixture-files}}
- Every module defines something. A file in a code root or legacy location, a declaration file aside, whose
  statements only re-export, through `export … from`, `export * from` or an imported binding exported again,
  beside imports whose every binding it exports again, is a forwarder: its importers seem to depend on it rather
  than on the modules that do the work. Each forwarder is one finding on its path whose fix names the modules it
  re-exports, a violation when placed and otherwise legacy debt the baseline holds and that may only shrink, so
  new legacy forwarders fail. A module that also declares, types included, keeps an imported binding or does
  anything of its own, a bare import included, is none, as is an empty one, and a declared entrypoint, such as a
  package's public index, is exempt. · {#modules-define-something}
  - Implementation: {{forwarder-check}}, {{forward-reading}}, {{source-size}}, {{gate}}, {{ratchet}}
  - Proof: {{source-fixture}}
- A placed reading or composition keeps one connected group of exported runtime values. Own exported values —
  including same-file declarations exposed through a pure namespace object literal — connect when one
  references another or shares an internal declaration, when their declarations reference a common
  project-defined type, or when an importer reaches both through named imports, namespace-object property
  uses, or `import * as` member accesses. When they separate into two or more disconnected parts, each part is
  a ratcheted obligation keyed by its module and first export (`R4:disconnected-exports`); primitives, adapters
  and pure-type modules are exempt. · {#modules-keep-one-connected-part}
  - Implementation: {{module-cohesion}}, {{cohesion-reach}}, {{cohesion-recorder}}, {{export-reach-recorder}}, {{import-recorder}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- An adapter is a module like any other: its path is its identity and its imports may not form a cycle. · {#adapters-follow-the-same-rules}
  - Implementation: {{dependency-check}}, {{placement-of}}, {{finding}}
  - Proof: {{fixture-snapshot}}
- When the config declares `compositions: {mode: strict}`, placed compositions outside the proof root stay flat
  and effectful, and shell modules invoke no core producer. A runtime import between two compositions in the same
  zone whose target is not a registered producer is a ratcheted obligation (`R2:composition-edge`); a placed
  composition that is not a registered producer and inherits no capability authority is a ratcheted obligation
  (`R1:pure-composition`); a module in the shell zone that inherits a registered producer's capability is a
  ratcheted obligation (`R1:shell-producer`); and a private function inside a placed non-producer composition
  whose transitive reach touches no effectful import, no external package or host global, and no mutable module
  binding is a ratcheted obligation keyed by its module and function (`R1:pure-helper-in-composition`). The first
  three adopt once under `strict-compositions`, and pure helpers adopt once under `pure-composition-helpers`. Any
  other value for `compositions.mode` is a configuration error. · {#compositions-stay-flat-and-effectful}
  - Implementation: {{composition-discipline}}, {{cohesion-recorder}}, {{capability-context}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- When the config declares `cohesion: {internalIslands: true}`, private declarations of a placed reading or
  composition outside the proof root — including direct nested named helper functions inside exported functions —
  keep at most one domain island. Two private declarations connect when one references the other, they share a
  non-exported local type, one produces a local variable or argument value consumed by the other in the same
  exported function, a nested helper is passed as an argument to another private helper or shares a local closure
  variable in the same exported function, they share a domain-bearing or mutable private declaration, or they
  directly reference runtime imports from the same non-primitive local module; pure domain-free private helpers
  (whose transitive private reach touches no non-primitive local import and no mutable binding) do not bridge
  otherwise-disconnected domain islands. A component is a domain island when it directly references at least one
  non-primitive local runtime module. When two or more disconnected domain islands appear behind a module's
  exports, each island is a ratcheted obligation keyed by its module and first declaration
  (`R4:internal-islands`), adopted once under `internal-islands`. Any non-boolean value for
  `cohesion.internalIslands` is a configuration error. · {#private-helpers-stay-one-domain}
  - Implementation: {{internal-islands}}, {{cohesion-recorder}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- When the config declares `cohesion: {narrow: true}`, placed readings and compositions outside the proof root
  keep one connected part without gluing unrelated exports through a declared bootstrap/entry or test/proof
  co-import (including through namespace objects or `import * as`), disjoint fields of a shared project type, or
  return-only output envelopes. Declared `bootstraps`, `entries`, files under the proof root, and
  `*.test.*`/`*.spec.*` files are ignored as co-importers; when a project-defined type has field accesses
  recorded in the module, two exports connect through that type only when they access a common field, while
  types with no recorded field accesses keep type-level connection only when at least one export takes that type
  as a parameter. Each part that separates under narrow cohesion beyond `R4:disconnected-exports` is a ratcheted
  obligation keyed by its module and first export (`R4:narrow-cohesion`), adopted once under `narrow-cohesion`.
  Any non-boolean value for `cohesion.narrow` is a configuration error. · {#narrow-cohesion-ignores-god-structs-and-bootstraps}
  - Implementation: {{narrow-cohesion}}, {{module-cohesion}}, {{cohesion-reach}}, {{cohesion-recorder}}, {{export-reach-recorder}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- When the config declares `cohesion: {singleTopic: true}`, each placed reading or composition in a non-core zone
  outside the proof root serves live claims from at most one specification topic file; core modules and adapters
  remain shared across topics. A non-core reading or composition named by live claims in two or more topic files
  is a ratcheted obligation keyed by its path (`R4:topic-spread`), adopted once under `single-topic`. Any
  non-boolean value for `cohesion.singleTopic` is a configuration error. · {#non-core-modules-serve-one-topic}
  - Implementation: {{topic-spread}}, {{proof-reach}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- When the config declares `cohesion: {readingFanOut: <N>}`, each placed reading outside the proof root imports at
  most `N` distinct non-primitive local runtime modules; primitives, type-only imports, compositions and adapters
  are exempt. A placed reading exceeding the limit is a ratcheted obligation keyed by its path
  (`R4:reading-fanout`), adopted once under `reading-fanout`. Any value for `cohesion.readingFanOut` that is not a
  whole number above zero is a configuration error. · {#readings-stay-within-fanout}
  - Implementation: {{reading-fanout}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- When the config declares `cohesion: {readingForwarders: true}`, placed readings outside the proof root and
  outside declared entrypoints, exceptions, and bootstraps do not forward runtime values from other non-primitive
  local modules through re-exports, direct value aliases, namespace-object members, or single-call pass-through
  wrapper functions that only forward their parameters unchanged. Type-only re-exports, primitive imports,
  compositions, adapters, and functions that add logic, defaults, partial arguments, or field projections are
  exempt. Each forwarding export is a ratcheted obligation keyed by its module and export
  (`R4:reading-forwarder`), adopted once under `reading-forwarders`. Any non-boolean value for
  `cohesion.readingForwarders` is a configuration error. · {#readings-do-not-forward}
  - Implementation: {{reading-forwarders}}, {{cohesion-recorder}}, {{import-recorder}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- When the config declares `cohesion: {stringProtocols: true}`, placed core modules outside the proof root do not
  leak string-encoded internal protocols across module boundaries: a tag prefix ending in `:` (excluding external
  URI schemes) that is constructed in placed core via a template literal or string concatenation and parsed back
  with `.startsWith(...)` in a different placed core module — or parsed across two or more placed core modules —
  is a ratcheted obligation keyed by each parsing module and prefix (`R4:string-protocol`), adopted once under
  `string-protocols`. Single-file boundary codecs that keep both encoding and decoding in one module, external
  format parsers whose prefixes are never built in core, and non-core modules are exempt. Any non-boolean value
  for `cohesion.stringProtocols` is a configuration error. · {#core-avoids-string-protocols}
  - Implementation: {{string-protocols}}, {{cohesion-recorder}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- When the config declares `cohesion: {shellStringProtocols: true}`, placed shell and core modules outside the proof
  root do not leak string-encoded internal protocols involving a shell module: a tag prefix ending in `:` (excluding
  external URI schemes) constructed via a template literal or string concatenation in one placed core or shell module
  and parsed back with `.startsWith(...)` in another placed core or shell module — where at least one participating
  module is in shell — is a ratcheted obligation keyed by each parsing module and prefix (`R4:shell-string-protocol`),
  adopted once under `shell-string-protocols`. Single-file codecs, external format parsers, and core-only protocols are
  exempt. Any non-boolean value for `cohesion.shellStringProtocols` is a configuration error. · {#shell-avoids-string-protocols}
  - Implementation: {{shell-string-protocols}}, {{string-protocols}}, {{cohesion-recorder}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- When the config declares `cohesion: {parseAtBoundary: true}`, exported functions of placed core modules outside
  primitives and outside the proof root parse external payloads once at the boundary into typed domain values: an
  exported function returning `unknown` or untyped `Record<string, unknown>` (including nullable, array, or awaited
  forms, or a type predicate narrowing to `Record<string, unknown>`) or accepting `Record<string, unknown>` as a
  parameter is a ratcheted obligation keyed by module and export (`R1:unparsed-core-edge`), adopted once under
  `parse-at-boundary`. Boundary decoders and serializers that accept `unknown` and return a typed domain value remain
  allowed. Any non-boolean value for `cohesion.parseAtBoundary` is a configuration error. · {#core-parses-at-boundary}
  - Implementation: {{parse-at-boundary}}, {{cohesion-recorder}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- When the config declares `cohesion: {discriminatedStates: true}`, a placed project interface or object type alias
  outside the proof root that declares a single non-optional closed string-literal union tag property may not carry an
  optional or nullable property whose runtime reads outside the proof root occur exclusively under control-flow guards
  narrowing that tag to a strict subset of its variants: each such variant-only field is a ratcheted obligation keyed
  by its declaring module, type, and field (`R4:flat-tagged-bag`), adopted once under `discriminated-states`. Fields
  read unconditionally or across all variants remain allowed. Any non-boolean value for `cohesion.discriminatedStates`
  is a configuration error. · {#tagged-types-are-discriminated-unions}
  - Implementation: {{discriminated-states}}, {{cohesion-recorder}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- When the config declares `cohesion: {duplicateHelpers: true}`, named functions in different placed non-test modules
  outside the proof root do not duplicate the exact same alpha-normalized executable AST when the body contains
  control-flow structure (branches, loops, `try`, short-circuit logic, or compound calls): each duplicated function is
  a ratcheted obligation keyed by its module and name (`R4:duplicate-helper`), adopted once under `duplicate-helpers`.
  Trivial single-step accessors and forwarders are exempt. Any non-boolean value for `cohesion.duplicateHelpers` is a
  configuration error. · {#modules-avoid-duplicate-helpers}
  - Implementation: {{duplicate-helpers}}, {{cohesion-recorder}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}

## Size

- When the config sets `limits.functionLines`, a named function's body spans at most that many lines, counted
  from the line that opens it to the line that closes it, blank and comment lines included. Everything the body
  holds counts toward it, an anonymous function included, so moving code into an inline closure doesn't take it
  out. Each named function of a source file, a test aside, in a code root or legacy location whose body spans
  more is one finding keyed by its file and the function, whose fix names the function, its lines and the limit:
  a violation when placed, and otherwise legacy debt whose recorded lines may shrink but never grow, so a legacy
  function the baseline records no lines for fails. The limit is a whole number above zero; without one no
  function is measured. · {#function-bodies-stay-within-the-limit}
  - Implementation: {{function-size}}, {{measures}}, {{limit-configuration}}, {{function-recorder}}, {{kit-configuration}}, {{config-schema}}, {{gate}}, {{ratchet}}
  - Proof: {{source-fixture}}

## Authority

- Window-only host authority stays in Shell, even if an adapter declaration permits another zone.
  The compiler's DOM and worker declarations distinguish Window-only types and globals from shared
  host APIs; HTTP and cancellation remain available to Substrate. Imports retain this requirement.
  · {#window-authority-stays-in-shell}
  - Implementation: {{package-contract}}, {{authority-graph}}, {{global-authority}}, {{zone-authority-check}}, {{zone-permission}}, {{compiler-facts}}, {{compiler}}, {{authority-recorder}}, {{native-reading}}, {{access-authority}}, {{import-authority}}, {{capability-context}}, {{edge-check}}, {{dependency-check}}, {{behaviour-check}}, {{finding}}, {{import-recorder}}, {{contract-recorder}}, {{fact-walk}}
  - Proof: {{recorded-authority}}, {{recorded-imports}}, {{recorded-contracts}}, {{project-snapshot}}

- A module's authority is derived from its actual inputs: runtime imports, ambient globals and parameters
  whose types grant it; a type-only import grants none, and what the checker can't establish is a limit,
  never purity ({{capability-check}}, {{authority-graph}}, {{access-authority}}, {{import-authority}}, {{capability-context}}, {{compiler-check}}, {{compiler-facts}}, {{program-scope}}, {{syntax-reading}}, {{escape-recorder}},
  {{native-reading}}). · {#authority-is-derived}
  - Implementation: {{capability-check}}, {{read-snapshot}}
  - Proof: {{fixture-config}}, {{source-fixture}}, {{capability-app}}, {{temporary-project}}
- Only a registered adapter creates authority: it owns its raw operation and its contract in one file, a
  runtime import or re-export inherits it, a reading can't import even its contract type, and the core
  hosts no external adapter. In an explicit root set, a registration names the root-qualified module
  identity rather than choosing a default root. A contract grants no host global: the window object reached
  through a global needs a declared global, whatever types the contract names. Raw `clock` sampling includes
  `Date.now()`, zero-argument `new Date()`, `Date.prototype.getTimezoneOffset()`, and calling or constructing
  `Intl.DateTimeFormat` without an options argument whose type requires a non-optional `string` `timeZone`;
  `Intl.DateTimeFormat` with an explicit `string` `timeZone` stays pure
  ({{registration-check}}, {{authority-graph}}, {{access-authority}}, {{global-authority}}, {{import-authority}}, {{zone-authority-check}}, {{compiler-facts}}, {{default-config}}, {{authority-recorder}}, {{contract-recorder}}, {{contract-reading}}). · {#adapters-create-authority}
  - Implementation: {{package-contract}}, {{construction-check}}, {{dependency-check}}, {{zone-permission}}, {{capability-context}}, {{finding}}, {{import-recorder}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-imports}}, {{recorded-authority}}, {{recorded-contracts}}, {{project-snapshot}}, {{source-loader}}
- Inside an adapter, a host global it declares covers every handle reached through it, and a composition
  holding only the adapter's plain contract holds no native authority ({{authority-graph}}, {{global-authority}}, {{zone-authority-check}}). · {#declared-globals-cover-their-handles}
  - Implementation: {{package-contract}}, {{access-authority}}, {{import-authority}}, {{capability-context}}, {{behaviour-check}}, {{zone-permission}}, {{finding}}, {{authority-recorder}}, {{import-recorder}}, {{contract-recorder}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-authority}}, {{recorded-imports}}, {{recorded-contracts}}, {{project-snapshot}}
- An ambient host global such as `process` is authority: used outside an adapter that declares it, also as
  `globalThis.<name>` or through a cast of `globalThis`, it is a limit ({{global-authority}}, {{syntax-reading}}). · {#host-globals-need-an-adapter}
  - Implementation: {{access-authority}}, {{capability-context}}, {{finding}}, {{authority-recorder}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-authority}}, {{project-snapshot}}
- A global package contract whose name equals the full import specifier is selected before the existing
  package-root contract. Names match literally, never by prefix or normalization. An exact subpath contract
  grants nothing to the root, siblings or descendants. Adapter package ownership takes precedence over
  either global contract. · {#global-package-contracts-select-exact-subpaths}
  - Implementation: {{package-contract}}, {{import-authority}}, {{capability-context}}, {{authority-graph}}, {{zone-authority-check}}, {{zone-permission}}, {{startup-check}}, {{placement-of}}, {{finding}}
  - Proof: {{project-snapshot}}, {{recorded-imports}}
- An exact package subpath an adapter declares in its `packages` belongs to that adapter alone; declaring
  the package root owns every subpath. Other imports keep their own package contracts. A package an adapter
  declares in its `packages` is that adapter's to import: there the import grants the
  adapter's capability, and anywhere else, the core included, a runtime import of it is a finding even where a
  package row declares it; a package no row declares stays a limit. Local non-code static asset imports whose
  specifier ends with a suffix declared in `assets` (such as `.css`, `.json`, or `.lego?raw`; executable JS/TS
  suffixes are rejected) carry zero capability ({{import-authority}}). · {#declared-packages-stay-in-their-adapter}
  - Implementation: {{package-contract}}, {{access-authority}}, {{global-authority}}, {{capability-context}}, {{authority-graph}}, {{zone-authority-check}}, {{zone-permission}}, {{finding}}, {{authority-recorder}}, {{import-recorder}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-authority}}, {{recorded-imports}}, {{project-snapshot}}
- An effectful package contract may restrict runtime imports to selected named exports in actual declared
  entrypoints at that contract's exact specifier. Aliases retain the original export name and erased imports
  grant no authority; other access forms and missing import evidence stay limits. A subpath with its own
  global contract follows that contract; a restricted root contract alone permits no subpath. Permission
  does not extend to helpers, and adapter package ownership takes precedence
  ({{import-authority}}, {{startup-check}}, {{zone-permission}}, {{compiler-facts}}, {{default-config}}, {{import-recorder}}). · {#entrypoint-package-exports-are-checked}
  - Implementation: {{package-contract}}, {{access-authority}}, {{global-authority}}, {{capability-context}}, {{authority-graph}}, {{zone-authority-check}}, {{behaviour-check}}, {{finding}}, {{authority-recorder}}, {{fact-walk}}, {{compiler}}
  - Proof: {{fixture-files}}, {{recorded-authority}}, {{recorded-imports}}, {{project-snapshot}}
- A namespace such as `Window` grants only what is reached through it, and a constructor selected from it
  keeps its own authority ({{authority-recorder}}, {{native-reading}}). · {#namespaces-grant-what-is-reached}
  - Implementation: {{behaviour-check}}, {{finding}}, {{import-recorder}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-authority}}, {{recorded-imports}}, {{project-snapshot}}
- A type, a type alias or a declaration merge grants no runtime authority; the value it describes still does
  ({{authority-graph}}, {{compiler-facts}}). · {#erased-types-grant-no-authority}
  - Implementation: {{package-contract}}, {{global-authority}}, {{access-authority}}, {{import-authority}}, {{zone-authority-check}}, {{zone-permission}}, {{capability-context}}, {{finding}}, {{authority-recorder}}, {{syntax-reading}}, {{contract-reading}}, {{behaviour-reading}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-authority}}, {{project-snapshot}}
- The core decides and a reading derives, so neither takes behaviour. An export of a core module or of a
  reading that takes a callable, an accessor or an object with operations, through a parameter, a writable
  property or a mutable collection, is a finding, unless that position is typed as a registered adapter's
  contract or a port its operations return, whose capability the zone rules then check, or the module is a JSX
  view projection in `shell/readings/*.tsx` or `*.jsx` accepting declarative UI callbacks. Behaviour moves
  freely only between the compositions and adapters of one zone, which share its permissions
  ({{behaviour-check}}, {{behaviour-reading}}). · {#core-and-readings-take-data}
  - Implementation: {{authority-graph}}, {{zone-authority-check}}, {{zone-permission}}, {{capability-context}}, {{finding}}, {{import-recorder}}, {{authority-recorder}}, {{contract-recorder}}, {{syntax-reading}}, {{contract-reading}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-imports}}, {{recorded-authority}}, {{recorded-contracts}}, {{project-snapshot}}
- Only an adapter constructs values of its contract and its ports: an object literal of such a type, or a
  class implementing one, outside the adapter's file is a finding, so a value of a contract carries what the
  adapter's file shows. A declared entrypoint may construct them as test doubles
  ({{construction-check}}, {{contract-recorder}}, {{file-scope}}, {{contract-reading}}, {{fact-walk}}, {{finding}},
  {{compiler}}). · {#only-adapters-construct-contracts}
  - Proof: {{recorded-contracts}}, {{project-snapshot}}, {{capability-context}}, {{zone-permission}}
- A native handle or event handler stays authority: a reading or a core composition taking one is a finding. A host value type (`URL`, `URLSearchParams`, `TextEncoder`, `TextDecoder`) is data, and the
  host function it is handed to, such as `fetch`, stays authority; in JSX files, read-only data property reads on a React `SyntheticEvent`'s `target` or `currentTarget` turn user input into data without granting DOM mutation or method authority ({{authority-graph}}, {{zone-authority-check}}). · {#native-handles-stay-in-adapters}
  - Implementation: {{package-contract}}, {{access-authority}}, {{global-authority}}, {{import-authority}}, {{capability-context}}, {{edge-check}}, {{dependency-check}}, {{behaviour-check}}, {{zone-permission}}, {{finding}}, {{authority-recorder}}, {{import-recorder}}, {{contract-recorder}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-authority}}, {{recorded-imports}}, {{recorded-contracts}}, {{project-snapshot}}
- A native capability contract is usable in an outer zone only when both its host boundary and its
  registered adapter permit it, and its operation contract establishes the access. Window-only authority
  stays in Shell; the core stays forbidden, and undeclared native authority stays a limit
  ({{zone-permission}}, {{zone-authority-check}}). · {#native-contracts-follow-permitted-zones}
  - Implementation: {{package-contract}}, {{access-authority}}, {{global-authority}}, {{import-authority}}, {{capability-context}}, {{authority-graph}}, {{behaviour-check}}, {{finding}}, {{authority-recorder}}, {{import-recorder}}, {{contract-recorder}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-authority}}, {{recorded-imports}}, {{recorded-contracts}}, {{project-snapshot}}
- An import between legacy and placed code obeys zone boundaries and carries capabilities transitively,
  and a legacy module is not given a layer ({{authority-graph}}, {{edge-check}}, {{zone-authority-check}}, {{dependency-check}}). · {#legacy-edges-keep-zones}
  - Implementation: {{package-contract}}, {{capability-context}}, {{import-authority}}, {{zone-permission}}, {{import-recorder}}, {{fact-walk}}, {{compiler}}, {{finding}}
  - Proof: {{recorded-imports}}, {{project-snapshot}}
- Imports through project references and path aliases carry the authority of the file they reach, and a
  non-null assertion is allowed only directly on an indexed access ({{compiler-facts}}). · {#project-imports-carry-authority}
  - Implementation: {{package-contract}}, {{read-snapshot}}, {{capability-context}}, {{access-authority}}, {{global-authority}}, {{import-authority}}, {{edge-check}}, {{dependency-check}}, {{authority-graph}}, {{zone-authority-check}}, {{zone-permission}}, {{compiler-check}}, {{refinement-check}}
  - Proof: {{recorded-escapes}}, {{project-snapshot}}
- A type assertion is allowed only inside a refinement constructor that the configuration registers by module
  and export. The constructor declares a branded result: an intersection of a base type with a brand member that
  no unasserted value supplies. The assertion produces that result, and it is reached only past a runtime check
  of the value whose failing branch throws or returns. A test calls the constructor directly. An assertion
  anywhere else stays a type escape, and a registration missing any of these is a finding
  ({{refinement-check}}, {{compiler-check}}). · {#refinements-construct-brands}
  - Implementation: {{refinement-configuration}}, {{escape-recorder}}, {{config-schema}}, {{config-values}}, {{capability-context}}, {{placement-of}}, {{finding}}
  - Proof: {{recorded-escapes}}, {{project-snapshot}}
- A test that is not an entrypoint has its type escapes held only when the config declares
  `escapes: {scope: all}`: then every test file under a code root or legacy location is read for escapes and
  holds each as debt keyed by the file, a claim proof's as proof debt, so a new one fails. Only the type escape
  widens; such a test's other compiler and authority findings stay out of scope. · {#escapes-may-be-held-in-every-test}
  - Implementation: {{compiler-check}}, {{refinement-check}}, {{capability-context}}, {{escape-recorder}}, {{fact-walk}}, {{project-facts}}, {{read-snapshot}}, {{kit-configuration}}, {{config-schema}}, {{compiler}}, {{finding}}, {{placement-of}}
  - Proof: {{source-fixture}}, {{fixture-files}}, {{temporary-project}}

## Startup

- Every claim proof is an executable entrypoint without being declared, and an app may declare other exact,
  existing executable entrypoints outside every zone: each may connect Shell and Substrate contracts and use
  the core's, no module imports it, and its permission does not pass to what it imports or exempt it from the
  capability, write, compiler and cycle checks. A proof is the outermost code of its claim and keeps its topic
  binding; a test suffix grants no permission, so a test outside the oracle is an entrypoint only when declared,
  and a proof's effects reach it through registered adapters as any composition's do. A directory, a pattern, a missing file
  or a zoned module declared as an entrypoint grants nothing ({{startup-check}}, {{authority-graph}}, {{edge-check}}, {{zone-permission}}, {{default-config}}). · {#startup-assembles-outer-zones}
  - Implementation: {{read-snapshot}}, {{capability-check}}, {{claim-proof-binder}}, {{kit-configuration}}
  - Proof: {{source-fixture}}
- When the config declares `entries`, a list of exact relative source paths with no duplicates, every listed entry
  exists and every live placed runtime module outside the proof root is reachable through runtime imports from at
  least one entry. A pure-type module with no runtime value exports and a module whose naming claims are all
  `target` or `pending` are exempt; a missing entry and an unreachable live module are placed violations
  (`R1:missing-entry` and `R1:unreachable-module`). · {#live-modules-are-reached-by-entries}
  - Implementation: {{entry-reach}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{gate}}, {{import-recorder}}, {{compiler-facts}}, {{placement-of}}, {{proof-reach}}, {{stripped-check}}, {{finding}}
  - Proof: {{source-fixture}}
- When the config declares `entries`, every own exported runtime value of a live placed runtime module outside
  the proof root and outside the entry files is reached from at least one entry through runtime imports,
  re-exports, local calls or namespace property uses; a pure namespace object literal checks each of its
  properties unless used opaquely, and a test-only call does not reach an export. Type-only exports, re-exports,
  entry files, pure-type modules and modules whose naming claims are all `target` or `pending` are exempt, and an
  unreachable whole module reports only `R1:unreachable-module`. Each unreached export is a ratcheted obligation
  keyed by its module and export or property (`R1:unreachable-export`), adopted once under `unreachable-exports`.
  · {#live-exports-are-reached-by-entries}
  - Implementation: {{entry-reach}}, {{export-reach-recorder}}, {{import-recorder}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{fact-keys}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{proof-reach}}, {{stripped-check}}, {{finding}}
  - Proof: {{source-fixture}}

## Writes

- Only a declared core producer constructs a write set, and only a substrate composition applies one; a
  reading does neither, even when it is registered as a producer ({{construction-check}}, {{zone-permission}}). · {#only-core-producers-construct-writes}
  - Implementation: {{authority-graph}}, {{zone-authority-check}}, {{registration-check}}, {{capability-context}}, {{finding}}, {{import-recorder}}, {{contract-recorder}}, {{syntax-reading}}, {{contract-reading}}, {{behaviour-reading}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-imports}}, {{recorded-contracts}}, {{project-snapshot}}
- Shell and substrate compositions may invoke a core producer and carry its write sets without gaining the
  right to construct them, and a reading can't invoke a producer ({{zone-permission}}). · {#compositions-invoke-producers}
  - Implementation: {{authority-graph}}, {{zone-authority-check}}, {{construction-check}}, {{registration-check}}, {{capability-context}}, {{finding}}, {{import-recorder}}, {{authority-recorder}}, {{contract-recorder}}, {{syntax-reading}}, {{contract-reading}}, {{behaviour-reading}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-imports}}, {{recorded-authority}}, {{recorded-contracts}}, {{project-snapshot}}

## Generated code

- A module may be generated from a claim's rows. Each `generated` row names the `module`, a placed `.ts` path, and
  the `claim`, as its topic file and anchor such as `spec/commands.md:command-keys`; the claim names the module.
  `kit generate` writes the module as one exported constant, the anchor in upper snake case, listing one object
  per row whose keys are the header's fields in camel case and whose values are the cells' text, `as const`.
  The check renders each module again from the current rows: a module that differs, by a hand edit or by rows
  changed since, is a finding whose fix is to edit the rows and run `kit generate`. An unplaced module, a missing
  claim, a claim holding no rows, fields that are not distinct names and a claim that does not name the module are
  findings too. A row without both keys, holding another key, naming a path that is not a relative `.ts` file,
  naming a claim in another form or repeating an earlier row's module is a configuration error naming its key.
  The module is otherwise placed code like any other. · {#generated-modules-match-their-rows}
  - Implementation: {{generated-module}}, {{generated-check}}, {{generate-run}}, {{kit-configuration}}, {{check-run}}, {{claim-inventory}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}, {{temporary-project}}

- JavaScript a runtime loads without a build, such as an entry under `node_modules`, is generated from
  TypeScript. Each path the config lists under `stripped`, a relative `.mts`, `.cts` or `.ts` file, has a twin
  beside it, `.mjs`, `.cjs` or `.js`, that is the module with its types stripped as Node strips them, byte for
  byte, so every line and column stays where it was. `kit generate` writes each twin. The check reads the module in
  its twin's place: the twin is no module and needs no term, a run a test records in the twin and a load of the
  twin are the module's, and a twin that is missing or differs is a finding whose fix is to edit the module and run `kit generate`. A
  listed path that is not such a file is a configuration error naming its key. · {#javascript-is-stripped-typescript}
  - Implementation: {{stripped-check}}, {{generate-run}}, {{read-snapshot}}, {{compiler}}, {{test-runs}}, {{independent-runs}}, {{coverage-report}}, {{kit-configuration}}, {{config-schema}}, {{file}}, {{finding}}
  - Proof: {{source-fixture}}, {{fixture-files}}, {{temporary-project}}
