# Proof

A topic states what one part of the product promises, as claims, and every claim has a test. The modules
a claim depends on are named in it, so each module's claims are found from its name.

## Topics

- A topic is a `# ` title, an intro of at most three sentences, then only `## ` sections and claims, presented
  as list items or Markdown table rows. A list claim may follow its closing paragraph with one table of its
  rows, and then with one unordered list of plain `State:`, `Implementation:` and `Proof:` rows, each occurring
  at most once: `Implementation:` and `Proof:` hold a nonempty comma-separated list of distinct module references,
  and `State:` holds a claim state. Other nested blocks, a module heading or prose after
  the intro are findings. · {#topics-have-one-shape}
  - Implementation: {{topic-shape}}, {{claim-inventory}}, {{finding}}
  - Proof: {{fixture-snapshot}}

- Every placed module is named as `{{name}}` by at least one claim, in any topic; a module no claim names is
  a finding, and a module's claims are derived from those names, never written into the module. · {#modules-are-named-by-claims}
  - Implementation: {{module-references}}, {{claim-proof-binder}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}, {{binding-findings}}

## Claims

- A claim is a list item whose promise paragraph closes with its anchor, or a table data row whose final
  cell closes with its anchor. Either is declared once and proved by one or more tests at
  `oracle/<topic>/<anchor>.test.ts` or `oracle/<topic>/<anchor>.<variant>.test.ts`; a claim without a test,
  a repeated claim and a test that names no claim of its topic are findings ({{claim}},
  {{claim-inventory}}, {{claim-proof-binder}}). One retiring claim may share its anchor with one live or
  target claim in a different topic; any other repetition of an anchor is a finding. Implementation names
  modules providing the claimed behavior, and Proof names shared proof machinery; neither relationship assigns
  a code root, and both contribute to the same reference inventory. · {#claims-have-one-home}
  - Implementation: {{read-snapshot}}, {{module-references}}, {{finding}}
  - Proof: {{binding-findings}}
- A claim awaiting its proof, or a test awaiting its claim's new anchor, is pending only by declaration, with
  its reason: each row under `pending` names a `claim` as its topic file and anchor, such as
  `spec/proof.md:claims-have-one-home`, or a `test` path, and a nonempty `reason`. That claim's missing proof,
  or that test's unknown claim, is reported as pending, one line each, and never fails; an undeclared one fails
  as before. A row whose finding is gone, because the proof arrived or the test names its claim again, is paid
  and fails until it is removed. A row naming neither or both, holding another key, without a nonempty reason
  or repeating an earlier row is a configuration error naming its key. · {#a-pending-claim-is-declared}
  - Implementation: {{pending-claims}}, {{kit-configuration}}, {{config-schema}}, {{gate}}, {{ratchet}}, {{check-run}}
  - Proof: {{temporary-project}}, {{verify-run}}
- A claim is live by default, or declares its state in one `State:` row (or `State` column): `target`,
  `retiring -> <replacement>` (one or more comma-separated replacement references, each `{#anchor}` or
  topic-qualified `<topic>.md#anchor` / `<spec-root>/<topic>.md#anchor`), or `retiring — <reason>` with
  nonempty text. A `target` claim's missing proof is reported as pending and never fails; once a test proves it,
  it is paid and fails until `State: target` is removed; it may carry no `Implementation:` or `Proof:` rows and
  does not satisfy `#modules-are-named-by-claims`, while a `pending` config row naming it fails as paid. A
  `retiring` claim stays proved, every named replacement must resolve to a live or target claim (never missing,
  itself or another retiring claim; a topic-qualified reference matches that topic's claim, so a retiring claim
  may point to its same-anchor replacement in another topic), each module it names and each test proving it is
  debt that may only shrink (so no new code or test may cite it), and once every named replacement is live it is
  reported as a non-blocking ready-to-delete notice. · {#a-claim-has-a-state}
  - Implementation: {{claim}}, {{claim-inventory}}, {{claim-states}}, {{topic-shape}}, {{gate}}, {{pending-claims}}, {{check-run}}, {{scope-adoption}}, {{ratchet}}
  - Proof: {{temporary-project}}, {{verify-run}}, {{fixture-snapshot}}
- A claim table has a header naming its fields and one claim per data row, with one cell for each header.
  Every row has exactly one closing anchor; its cells together state that claim. Headers and separators declare no claims, and cells
  are not separate claims. References and module names are read from every cell with the same rules as
  list claims. Moving a claim between the two presentations keeps its anchor, proof binding and reference
  relationships. A promise about row order or table completeness is a separate claim; layout alone declares
  neither. · {#table-rows-present-claims}
  - Implementation: {{topic-shape}}, {{claim-inventory}}, {{semantic-references}}, {{claim-proof-binder}}, {{module-references}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}, {{binding-findings}}
- A claim table may have at most one `State` column, one `Implementation` column and one `Proof` column. A
  nonempty cell in `Implementation` or `Proof` holds the same nonempty comma-separated list of distinct module
  references as that list-claim annotation; a nonempty cell in `State` holds the same claim-state annotation;
  an empty cell omits the annotation for that row. The row's closing anchor is not part of an annotation value.
  The two presentations give the same relationships and state to the same inventory.
  · {#table-annotations-keep-claim-relationships}
  - Implementation: {{topic-shape}}, {{claim-inventory}}, {{claim-proof-binder}}, {{module-references}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}, {{binding-findings}}
- A list claim may hold its rows as one table, between its promise paragraph and its module rows. The table has
  a header naming its fields and data rows with one cell for each header, and none of it holds an anchor or a
  `State`, `Implementation` or `Proof` column: the rows are data the one claim's promise holds over, not claims, and the
  claim's own rows name its state and modules. References and module names are read from every cell as from the promise.
  The claim's tests, at its anchor's paths, prove the promise over every row, so no row has a test of its own and
  a test named after a row names no claim. · {#a-claim-may-hold-its-rows}
  - Implementation: {{topic-shape}}, {{claim-inventory}}, {{claim-proof-binder}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}
- In a configured legacy area, an anchored paragraph followed by explanatory bullets, or a
  `### law · id — explanation` heading, declares a claim; new topics keep the strict grammar
  ({{claim-inventory}}). A legacy claim with Implementation or Proof rows follows the same module-reference,
  claim-proof and proof-reach rules as a topic claim; other legacy claims remain outside those checks. · {#legacy-claims-keep-their-grammar}
  - Implementation: {{claim-proof-binder}}, {{proof-reach}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}, {{temporary-project}}, {{processes}}
- A claim's text is what its declaration holds, in source order: a list claim's promise paragraph and the cells
  of the table of rows it holds, or a table claim's cells, without its anchor and without its State, Implementation and Proof rows. A legacy claim adds its
  explanatory bullets or its law section, less any claim declared inside it; a bullet that is only a label, one
  word and a colon, is structure, not text. The inventory gives each declaration the ranges of its text, so a
  reader takes a claim's words without parsing its grammar again. · {#a-claim-has-its-text}
  - Implementation: {{claim-inventory}}
  - Proof: {{fixture-snapshot}}
- A claim's tests together reach every placed module the claim names through the code they use, followed
  into helpers and modules as a capture is, and the modules of only types that code is written in; a named
  module none of them reaches is a finding, so a claim's names are proved rather than trusted. A test whose
  pass holds, and whose execution context is complete, also reaches each placed module of which it ran a
  named function, in Node or in a browser page, whether or not it is an independent proof: reach is use. While
  a test of the claim has no pass that holds, a named module only such a run could reach waits, as the rules
  that read runs do, and the check says so. · {#proofs-reach-named-modules}
  - Implementation: {{proof-reach}}, {{placement-of}}, {{read-snapshot}}, {{relative-import}}, {{test-reach}}, {{runtime-reach}}, {{runs}}
  - Proof: {{fixture-snapshot}}, {{recorded-reach}}
- A claim's tests reach only the placed modules it names, so its names are exactly what its proof uses. Only
  the modules of only types need no name: a placed oracle module, such as a generator, fixture, driver or
  runner, is named in the claim's Proof like any other, what it reaches counts as the test's, and naming a
  composition names what it composes. Naming a placed module under the proof root, whatever its layer, names
  what it reaches, since a Proof name is about the harness, not the design. Unplaced code is debt counted
  against itself, by its location or its size, so the tests' reach stops at an unplaced module so counted: one
  in a code root or a legacy location, or anywhere once a layout is declared, and never a declared entrypoint. A
  placed module the tests reach only through such a module is that module's debt, not the test's; one they
  reach directly, or through other placed code, is still charged. For the same reason an import from a test, or
  from a placed module under the proof root, into unplaced code is no `migration-zone` limit; every other edge
  keeps its zone rules. Reaching is using, here as everywhere: a module the tests could import through placed
  code, but whose code they never use that way, is reached only through the unplaced module; and a use the
  tests name through an unplaced module that re-exports it is that module's too. No key declares
  shared test code instead: a new unplaced module is new debt and fails as any new debt does. A module a
  claim's tests reach without its name is debt: the baseline holds it, it may only shrink, and a new claim
  starts exact. Only this followed reach is charged: a module a test reaches only by running it, such as the
application code a browser journey runs, is not. · {#proofs-reach-only-named-modules}
  - Implementation: {{proof-scope}}, {{edge-check}}, {{capability-check}}, {{proof-reach}}, {{finding}}, {{placement-of}}, {{kit-configuration}}, {{config-schema}}, {{layout-check}}, {{legacy-size}}, {{ratchet}}, {{test-reach}}
  - Proof: {{fixture-snapshot}}, {{project-snapshot}}, {{source-fixture}}, {{recorded-uses}}
- Two claims that share no code share no module. When the claims naming a placed module fall into groups
  whose tests use disjoint top-level declarations of it, the module is a finding: split it so each group has
  its own. A module of only types links no claims, and a module a test reaches in ways that can't be followed
  counts as used whole. · {#claims-that-share-no-code-share-no-module}
  - Implementation: {{claim-cohesion}}, {{proof-reach}}, {{placement-of}}, {{read-snapshot}}, {{test-reach}}
  - Proof: {{source-fixture}}
- When the config declares `proofs: {mode: property}`, every test case of a claim proof outside tests reaching a
  `browser-driving` adapter proves its claim with a `fast-check` property (`fc.assert`) over at least one
  non-trivial arbitrary (not solely `fc.constant` or a single-element `fc.constantFrom`), uses every generated
  arbitrary parameter in its inline property callback (without omitting parameters, leaving bindings unreferenced,
  or discarding them with bare `void <param>`), and does not set `numRuns` below two. Each example-only,
  constant-only, unused-arbitrary or single-run test case is a ratcheted obligation keyed by its file and title
  (`R4:example-test`), adopted once under `property-proofs`. · {#proofs-quantify-over-properties}
  - Implementation: {{property-proofs}}, {{property-recorder}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{gate}}, {{scope-adoption}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}

## Runs

- `kit verify`, given a test command that writes the test's LCOV report into `{dir}`, keeps with each test's pass
  the named functions of each placed module the test ran; raw V8 coverage adds the processes a test starts, where
  a function's reported name and line match the source. `kit check` reads them from each test's pass while it
  still holds, or validates the invocation-local evidence explicitly supplied with `--evidence`. A missing or
  deferred test grants no execution credit without disabling the rules for other tests. A placed module no
  test ran has unrun functions. When no test command records runs, the check says execution obligations are
  not established and asks for a recording test command and `kit verify`. An LCOV report a browser proof writes
  into the test's own report directory is the test's, like the runner's. · {#runs-are-kept-with-each-pass}
  - Implementation: {{verify-run}}, {{check-run}}, {{invocation-evidence}}, {{held-state}}, {{coverage-report}}, {{test-runs}}, {{runs}}, {{verdict}}, {{verdict-reuse}}, {{evidence-store}}, {{filesystem}}, {{processes}}, {{text-files}}
  - Proof: {{temporary-project}}
- Every named function of a placed module is run by a test of a claim that names the module, so each piece of
  code is governed by a claim that promises something about it. For this obligation, a test qualifies only
  when its transitive runtime imports and observed loaded sources reach no declared application bootstrap and
  its supported execution context is complete and attributable. Helpers, side-effect imports and legacy
  modules keep their runtime edges; erased imports do not count. An explicit `bootstraps` inventory identifies
  application startup and grants no authority or placement exemption; when it is omitted, non-proof entrypoint
  exceptions retain their historical startup meaning. Claim proofs are proof
  entrypoints, not application bootstraps. Missing or incomplete context grants no independent credit. Other
  tests retain their integration evidence. A named function none of those qualified tests runs is
  debt: proved only incidentally by another claim, or by none. A module of only types has no functions, and an
  anonymous function belongs to the named function that holds it. A test's run names a function by its name and
  line; a pass kept across an edit that only moved lines, such as a comment added above, names the line it ran,
  so a run whose line no function has names the module's only function of that name, and none when two share
  it. · {#every-function-is-governed}
  - Implementation: {{function-governance}}, {{independent-runs}}, {{stripped-check}}, {{execution-context}}, {{runs}}, {{claim-runs}}, {{function-recorder}}, {{finding}}, {{placement-of}}, {{proof-reach}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-functions}}, {{project-snapshot}}
- Claims that share a module share its code. A named function only one claim's tests run, and that no named
  function other claims run holds, is that claim's excerpt; a module that holds the excerpts of two or more
  claims is several modules, and each excerpt moves to its own. Code that every claim runs is the module's
  shared core and stays. Only qualifying independent runs establish ownership. Each exclusive function is an
  obligation keyed by its module, claim and stable function identity, so existing debt cannot hide an added
  excerpt and individual removals can pay it down. An adapter is defined by its operations, so it is exempt.
  · {#claims-keep-their-excerpts-apart}
  - Implementation: {{excerpt-cohesion}}, {{independent-runs}}, {{stripped-check}}, {{claim-runs}}, {{function-recorder}}, {{finding}}, {{placement-of}}, {{proof-reach}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-functions}}, {{project-snapshot}}
- Execution context records normalized loaded original-source identities and runtime identity for each test.
  Browser execution is attributable only when its served code, source maps and original sources correspond,
  named functions use the compiler's source inventory, and relevant process, page and frame lifecycles were
  captured. Missing or ambiguous mapping makes the context incomplete, never an exemption or an independent
  pass. A served script matches its map by the digest of the bytes the page ran, never by its URL. A covered
  function is attributed only through a mapping segment inside its own generated range, before its first nested
  function, to the smallest compiler function span holding that original position; a function a bundler
  inlined or removed reads as unrun. A page closed or crashed before its coverage was taken, a worker, service
  worker or out-of-process frame running mapped code, a script matching no map whose URL is not declared
  external, or a mapped source outside the app or unlike its file makes the context incomplete. An anonymous
  script matching no map, such as a test's evaluation glue, is ignored, so a source function serialized into
  the page reads as unrun. A page that loads a declared bootstrap among its sources is an application journey:
  its runs reach, but grant no independent credit. · {#execution-context-is-attributable}
  - Implementation: {{browser-execution}}, {{browser-function-evidence}}, {{browser-runtime}}, {{execution-context}}, {{independent-runs}}, {{runs}}, {{verdict}}, {{test-runs}}, {{function-recorder}}, {{compiler-facts}}, {{verify-run}}, {{read-recorder}}, {{coverage-provider}}
  - Proof: {{temporary-project}}, {{recorded-functions}}, {{proof-runner}}, {{module-doubles}}
- When the config declares `proofs: {branches: true}`, every recorded LCOV `BRDA` branch of a placed module must be executed by a qualifying independent claim proof; unhit branches are ratcheted debt keyed by module and branch coordinate (`R4:ungoverned-branch`), adoptable once under `ungoverned-branch` and switchable via `rules.ungoverned-branch`. When enabled, `#ran:` verdict states include the 1-based line numbers of executed code so line-shifting edits never reuse stale raw branch coordinates. · {#every-branch-is-governed}
  - Implementation: {{branch-governance}}, {{coverage-report}}, {{test-runs}}, {{verdict-reuse}}, {{invocation-passes}}, {{independent-runs}}, {{execution-context}}, {{fact-keys}}, {{test-measures}}, {{held-state}}, {{ran-code}}, {{verify-run}}, {{gate}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{rule-switch}}, {{scope-adoption}}, {{runs}}, {{verdict}}
  - Proof: {{project-snapshot}}, {{recorded-functions}}, {{temporary-project}}
- When the config declares `proofs: {attribution: "runtime"}`, claim-to-module attribution is derived from independent V8 runs instead of manual `Implementation:` rows: static `Implementation:` checks (`R4:unreferenced-module`, `R4:unreached-module`, `R4:proof-scope`, `R4:claim-cohesion`) are skipped while claim-to-test binding, function governance, branch governance and excerpt cohesion remain enforced from runtime runs. When the configured terms file is absent and no terms are supplied, `R3:terms-file`, `R3:term-module`, `R3:term-home` and `R3:term-order` checks are skipped; when the terms file is present, all term checks remain enforced. · {#runtime-claim-attribution}
  - Implementation: {{gate}}, {{function-governance}}, {{branch-governance}}, {{term-model}}, {{term-order}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}
  - Proof: {{project-snapshot}}, {{recorded-functions}}
- When the config declares `proofs: {ports: [...]}`, proof code under the proof root outside declared ports may import into non-proof code roots only through those declared port modules; any direct import into an internal module is ratcheted debt (`R4:port-boundary`, adoptable once under `port-boundary`). · {#proofs-cross-declared-ports}
  - Implementation: {{port-boundary}}, {{gate}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{scope-adoption}}
  - Proof: {{project-snapshot}}
- When the config declares `proofs: {ports: [...]}`, specification prose may reference only TypeScript types reachable transitively from those declared port modules; any backticked compound PascalCase identifier matching an internal type declared under a code root and unreachable from `proofs.ports` is ratcheted debt (`R4:spec-internal-type`, adoptable once under `port-boundary`). · {#specs-reference-only-port-types}
  - Implementation: {{spec-type-boundary}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{gate}}, {{scope-adoption}}
  - Proof: {{source-fixture}}, {{project-snapshot}}
- When the config declares `proofs: {parameters: true}`, every non-trivial top-level numeric parameter constant (exported or unexported module-scope `const` scalar, array element, or object property, including constant arithmetic and `Object.freeze(...)`, skipping `0`, `1`, `-1`, and `2`) declared in a placed non-proof module outside declared `proofs.ports` (`primitives`, `readings`, `compositions`, or `adapters`) must appear in at least one non-terms, non-`README.md`, non-legacy topic file under the spec root, either literally (with or without `_` or `,` separators) or in an exact SI/IEC time or byte unit equivalent; undocumented constants are ratcheted debt (`R4:undocumented-parameter`, adoptable once under `undocumented-parameter`). · {#every-parameter-is-documented}
  - Implementation: {{parameter-governance}}, {{compiler-facts}}, {{file-facts}}, {{project-facts}}, {{gate}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{scope-adoption}}
  - Proof: {{source-fixture}}
- When the config declares `proofs: {singleProof: true}`, each claim may have at most one proof file per distinct runtime context declared by its matched `verify.tests` group (`contexts`, or the default context when none is declared); additional proof files for the same claim in the same runtime context are ratcheted debt (`R3:claim-variant`, adoptable once under `single-proof`), keeping the canonical `<topic>/<claim-anchor>.test.ts` proof (or the first proof by path) as primary. · {#claims-keep-one-proof-per-context}
  - Implementation: {{single-proof}}, {{gate}}, {{kit-configuration}}, {{config-schema}}, {{default-config}}, {{scope-adoption}}
  - Proof: {{project-snapshot}}
