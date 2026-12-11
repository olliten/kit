# Proof

A topic states what one part of the product promises, as claims, and every claim has a test. The modules
a claim depends on are named in it, so each module's claims are found from its name.

## Topics

- A topic is a `# ` title, an intro of at most three sentences, then only `## ` sections and claims, each a list
  item. A claim may follow its closing paragraph with one table of its cases, whose header names each field
  once, and then one unordered list of plain `Implementation:` and `Proof:` rows, each occurring at most once and
  containing a nonempty comma-separated list of distinct module references. A table outside a claim, an anchor in
  a table, other nested blocks, a module heading or prose after the intro are findings. · {#topics-have-one-shape}
  - Implementation: {{topic-shape}}, {{claim-inventory}}, {{finding}}
  - Proof: {{fixture-snapshot}}

- Every placed module is named as `{{name}}` by at least one claim, in any topic; a module no claim names is
  a finding, and a module's claims are derived from those names, never written into the module. · {#modules-are-named-by-claims}
  - Implementation: {{module-references}}, {{claim-proof-binder}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}, {{binding-findings}}

## Claims

- A claim is a list item whose promise paragraph closes with its anchor, declared once and proved by one or more
  tests at `oracle/<topic>/<anchor>.test.ts` or `oracle/<topic>/<anchor>.<variant>.test.ts`; a claim without a
  test, a repeated claim and a test that names no claim of its topic are findings ({{claim}}, {{claim-inventory}}, {{claim-proof-binder}}).
  Implementation names modules providing the claimed behavior, and Proof names shared proof machinery; neither
  relationship assigns a code root, and both contribute to the same reference inventory. · {#claims-have-one-home}
  - Implementation: {{read-snapshot}}, {{module-references}}, {{finding}}
  - Proof: {{binding-findings}}, {{fixture-snapshot}}
- A claim awaiting its proof, or a test awaiting its claim's new anchor, is pending only by declaration, with
  its reason: each row under `pending` names a `claim` as its topic file and anchor, such as
  `spec/proof.md:claims-have-one-home`, or a `test` path, and a nonempty `reason`. That claim's missing proof,
  or that test's unknown claim, is reported as pending, one line each, and never fails; an undeclared one fails
  as before. A row whose finding is gone, because the proof arrived or the test names its claim again, is paid
  and fails until it is removed. A row naming neither or both, holding another key, without a nonempty reason
  or repeating an earlier row is a configuration error naming its key. · {#a-pending-claim-is-declared}
  - Implementation: {{pending-claims}}, {{kit-configuration}}, {{config-schema}}, {{gate}}, {{ratchet}}, {{check-run}}
  - Proof: {{temporary-project}}, {{verify-run}}
- In a configured legacy area, an anchored paragraph followed by explanatory bullets, or a
  `### law · id — explanation` heading, declares a claim; new topics keep the strict grammar
  ({{claim-inventory}}). A legacy claim with Implementation or Proof rows follows the same module-reference,
  claim-proof and proof-reach rules as a topic claim; other legacy claims remain outside those checks. · {#legacy-claims-keep-their-grammar}
  - Implementation: {{claim-proof-binder}}, {{proof-reach}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}, {{temporary-project}}, {{processes}}
- A claim's text is what its declaration holds, in source order: a list claim's promise paragraph and the cells
  of its cases, without its anchor and without its Implementation and Proof rows. A legacy claim adds its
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
  anonymous function belongs to the named function that holds it. · {#every-function-is-governed}
  - Implementation: {{function-governance}}, {{independent-runs}}, {{execution-context}}, {{runs}}, {{claim-runs}}, {{function-recorder}}, {{finding}}, {{placement-of}}, {{proof-reach}}, {{fact-walk}}, {{compiler}}
  - Proof: {{recorded-functions}}, {{project-snapshot}}
- Claims that share a module share its code. A named function only one claim's tests run, and that no named
  function other claims run holds, is that claim's excerpt; a module that holds the excerpts of two or more
  claims is several modules, and each excerpt moves to its own. Code that every claim runs is the module's
  shared core and stays. Only qualifying independent runs establish ownership. Each exclusive function is an
  obligation keyed by its module, claim and stable function identity, so existing debt cannot hide an added
  excerpt and individual removals can pay it down. An adapter is defined by its operations, so it is exempt.
  · {#claims-keep-their-excerpts-apart}
  - Implementation: {{excerpt-cohesion}}, {{independent-runs}}, {{claim-runs}}, {{function-recorder}}, {{finding}}, {{placement-of}}, {{proof-reach}}, {{fact-walk}}, {{compiler}}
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

