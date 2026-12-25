# Convergence

Existing code reaches the structure one module at a time. Every finding has a key, findings in legacy code
and its size are debt that may only shrink, and placed code is held to every rule.

## Findings

- Configured legacy code locations remain in extraction, authority and size accounting without becoming
  module roots or acquiring layers. Existing unplaced code inside a target root remains ordinary debt;
  location debt and architectural debt drain independently. Neither a legacy location nor its baseline
  can waive a placed violation or reachable checker limit. · {#legacy-locations-stay-under-the-ratchet}
  - Implementation: {{layout-check}}, {{legacy-size}}, {{capability-context}}, {{placement-of}}, {{read-snapshot}}, {{source-size}}, {{access-authority}}, {{authority-graph}}, {{zone-authority-check}}, {{zone-permission}}, {{ratchet}}, {{measure-ceilings}}, {{measures}}
  - Proof: {{source-fixture}}

- A finding carries its rule, path and fix, and a debt key made of rule, check, path and detail
  ({{finding}}). · {#finding-debt-key}
- The check rejects new legacy debt, every violation in placed code or a declared executable entrypoint,
  and every checker limit reachable through imports from either; a baseline can't waive the last two,
  except as a proof's debt ({{finding}}, {{ratchet}}). · {#ratchet-keeps-architecture-obligations}
  - Implementation: {{startup-check}}, {{capability-context}}, {{access-authority}}, {{global-authority}}, {{import-authority}}, {{edge-check}}, {{dependency-check}}, {{authority-graph}}, {{zone-authority-check}}, {{zone-permission}}, {{placement-of}}, {{read-snapshot}}, {{gate}}
  - Proof: {{source-fixture}}, {{fixture-snapshot}}
- A legacy zone row may list exact legacy files instead of a prefix: only those files take its zone, a new file
  beside them takes none, and each listed file is debt, so the row may shrink but a file added to it is new debt
  the ratchet rejects; a listed path that is placed or missing is a finding ({{registration-check}}, {{capability-context}}, {{finding}}). · {#legacy-zone-rows-only-shrink}
  - Implementation: {{edge-check}}, {{dependency-check}}, {{ratchet}}, {{measure-ceilings}}, {{measures}}, {{import-recorder}}, {{fact-walk}}, {{compiler}}, {{legacy-zone-configuration}}, {{config-values}}
  - Proof: {{recorded-imports}}, {{project-snapshot}}
- Code outside the zones, legacy or a declared entrypoint, hands placed code data or a registered adapter's
  contract, never other behaviour. Its runtime import of a placed export that takes a callable, an accessor or
  an object with operations, through a parameter, a writable property or a mutable collection, is a finding
  keyed by the importer and the export: debt in legacy code, a violation in an entrypoint. A type-only import
  is none. · {#outside-code-hands-placed-code-data}
  - Implementation: {{handover-check}}, {{import-recorder}}, {{fact-walk}}, {{compiler}}, {{finding}}, {{ratchet}}, {{measure-ceilings}}, {{measures}}
  - Proof: {{recorded-imports}}, {{project-snapshot}}
- A claim proof's own violations, and the checker limits reachable only through proofs, are debt keyed by the
  proof: the baseline holds them, they may only shrink, and a new proof starts exact. A limit also reachable
  from placed code or a declared entrypoint stays an obligation no baseline waives, so a proof's debt never
  covers the code it proves. · {#proofs-converge-under-the-ratchet}
  - Implementation: {{ratchet}}, {{measure-ceilings}}, {{measures}}, {{capability-context}}, {{placement-of}}, {{finding}}
  - Proof: {{source-fixture}}
- A legacy module's size is debt that may only shrink. A change may add to a legacy module only statements
  that call into placed modules; new code is placed first ({{legacy-size}}, {{source-size}},
  {{finding}}, {{ratchet}}, {{check-run}}, {{command}}). · {#legacy-does-not-grow}
  - Proof: {{source-fixture}}
- Each size a baseline records for a finding is a named integer measure: a legacy function's lines, and a
  legacy module's statements and its own, those that are not calls into placed modules. A held measure fails
  when it exceeds what its entry records, and only a module's statements may grow, by calls into placed code;
  tightening keeps the smaller of each, and a reference counts any larger measure as growth. Entries keep the
  fields baselines have always held, `lines`, or `statements` and `calls`, so a baseline written before reads,
  fails and tightens as it did. · {#sizes-are-named-measures}
  - Implementation: {{measure-ceilings}}, {{measures}}, {{ratchet}}, {{debt-comparison}}, {{baseline-files}}, {{finding}}
- An app may declare a ceiling for a named measure, `measures: {<name>: {ceiling: <whole number>}}`, from zero.
  A measured finding whose baseline entry records none of its measures, each of which has a ceiling and is
  within it, is admitted: it does not fail, `--tighten` records it, and `--baseline-reference` accepts its new
  entry as not debt, judged by the ceilings and the finding, never by the baseline. A measure above its ceiling
  or with none is new debt that tightening never records; a recorded measure still fails when it grows, within
  its ceiling or not, and paydown counts one lowered as a real reduction. · {#ceilings-admit-measures}
  - Implementation: {{measure-ceilings}}, {{measures}}, {{ratchet}}, {{debt-comparison}}, {{kit-configuration}}, {{config-schema}}, {{check-run}}
  - Proof: {{temporary-project}}
- A baseline may be a directory holding one file per finding path, each with the debt keys and sizes of the
  findings on that path, read together as one record; a baseline file ending `.json` is read whole as before.
  Tightening rewrites only the files whose keys changed and removes a file left with none, so agents paying down
  debt on different modules edit different files. · {#baseline-is-one-file-per-path}
  - Implementation: {{baseline-files}}, {{check-run}}, {{ratchet}}, {{text-files}}, {{check-paths}}
  - Proof: {{authored-example}}, {{temporary-project}}
- A baseline entry is paid when tightening changes it. A paid entry fails the check with the fix to run
  `kit check --tighten`, one line per entry, in either baseline form. Tightening drops or shrinks each such entry, so the check after it passes. · {#paid-debt-fails-until-tightened}
  - Implementation: {{ratchet}}, {{measures}}, {{baseline-files}}, {{check-run}}
  - Proof: {{temporary-project}}
- A baseline entry may carry a reason, a `reason` string beside the value it records, and no entry needs one.
  Tightening keeps an entry's reason, and the report shows it beside the entry's finding, or beside the paid
  entry it is left on; a reason that isn't a nonempty string is an error. · {#debt-may-carry-a-reason}
  - Implementation: {{ratchet}}, {{baseline-files}}, {{check-run}}
  - Proof: {{temporary-project}}
- `kit check --baseline-reference <path>` compares the baseline this run leaves with the approved reference file or
  directory as well as checking the actual findings. With `--tighten`, one call writes and proves the drain. New keys and larger existing budgets fail; paying one
  obligation cannot buy a new one. The caller supplies the approved reference; Kit does not infer Git history.
  · {#a-baseline-cannot-approve-its-own-growth}
  - Implementation: {{debt-policy}}, {{debt-comparison}}, {{baseline-files}}, {{ratchet}}, {{check-run}}, {{text-files}}
  - Proof: {{temporary-project}}
- Debt mode is `ratchet` by default. `--debt-mode paydown` additionally requires at least one resolved approved
  obligation or reduced existing size budget associated with the source, claim or proof-dependency paths in
  `--footprint <file>`, a JSON list supplied by the caller. Paydown requires an approved baseline reference and
  nonempty footprint. Deleting an entry alone, renaming, formatting, or reducing unrelated debt does not count;
  the actual findings must establish the reduction. Neither mode permits new debt or weaker checks.
  · {#paydown-requires-a-real-reduction}
  - Implementation: {{debt-policy}}, {{debt-comparison}}, {{ratchet}}, {{check-run}}
  - Proof: {{temporary-project}}
- A scope Kit begins to enforce is adopted once: its existing findings become debt without counting as growth. The
  adoptable scopes are comment shape (`R3:comment-shape`), type escapes in a test that is no entrypoint, held only
  under `escapes: {scope: all}`, proof scope as each test owns what its own code uses (`R4:proof-scope`), a
  module named for an export (`R3:export-name`), disconnected exports (`R4:disconnected-exports`), property proofs
  (`R4:example-test`), held only under `proofs: {mode: property}`, unreachable exports (`R1:unreachable-export`),
  held only when `entries` is declared (`unreachable-exports`), import groups (`R4:import-groups`), held only under
  `cohesion: {importGroups: true}` (`import-groups`), strict compositions (`R2:composition-edge`,
  `R1:pure-composition` and `R1:shell-producer`), held only under `compositions: {mode: strict}`
  (`strict-compositions`), pure helpers in compositions (`R1:pure-helper-in-composition`), held only under
  `compositions: {mode: strict}` (`pure-composition-helpers`), internal domain islands (`R4:internal-islands`),
  held only under `cohesion: {internalIslands: true}` (`internal-islands`), narrow cohesion (`R4:narrow-cohesion`),
  held only under `cohesion: {narrow: true}` (`narrow-cohesion`), single-topic non-core modules
  (`R4:topic-spread`), held only under `cohesion: {singleTopic: true}` (`single-topic`), ungoverned functions
  (`R4:ungoverned-function`), held when `ungoverned-function` is not switched `off` (`ungoverned-function`),
  excerpt cohesion (`R4:excerpt-cohesion`), held when `excerpt-cohesion` is not switched `off`
  (`excerpt-cohesion`), each word a term retires
  (`R3:retired-word`, one scope per word), and each retiring
  claim (`R3:retiring-citation` and `R3:retiring-proof`, one scope per retiring claim anchor). A
  baseline records the scopes it was tightened under beside its entries, in `.scopes` for a directory or
  `<name>.scopes` for a file; a baseline with none records no scope. `kit check --tighten` records each finding
  of a scope the head enforces and the baseline does not, and records the head's scopes. Against
  `--baseline-reference`, a new key is not growth when its scope is enforced by the head and absent from the
  reference's scopes; a key under a scope the reference records, or a grown measure, stays growth. In the run that
  adopts a scope, every key of it is admitted. Kit reads no history, so it cannot see what else that change
  touches: the change that adopts carries only the Kit pin, the Kit config and the baseline files, and keeping it
  so is the caller's. · {#new-scopes-are-adopted-once}
  - Implementation: {{scope-adoption}}, {{debt-comparison}}, {{ratchet}}, {{check-run}}, {{baseline-files}}, {{placement-of}}, {{text-files}}
  - Proof: {{temporary-project}}
