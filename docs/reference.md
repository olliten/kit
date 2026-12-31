# Reference

What `kit/config.md` can declare beyond the basics in the README, and the portable tools Kit ships. The spec in
`spec/` says what holds; this page says how to ask for it.

## Keys

A config's YAML fence declares only these keys. Any other key, at any level, is an error that names it, such as
`adapters[3].globalz`. Every config error answers the command on stderr with exit code 1, naming the file.

| Key | What it declares |
| --- | --- |
| `app` | The app's name, as Kit's output names it. |
| `roots.src`, `roots.spec`, `roots.oracle` | The code roots (one path or a list), the specification root and the proof root. |
| `terms` | The terms file; `spec/terms.md` when absent. |
| `claim-separator` | The text that separates a claim's promise from its anchor, such as `·`. |
| `ignore` | Relative paths the walk never lists or reads; an import into one is an error. |
| `exceptions` | Exact executable entrypoints outside every zone. |
| `bootstraps` | Exact application bootstrap paths (such as `src/index.ts`, `src/client/app.ts`) that assemble outer zones at startup; excluded as co-importers under `cohesion.narrow`. |
| `entries` | Exact runtime entrypoints whose transitive export reach governs `R1:unreachable-export` (scope `unreachable-exports`); also excluded as co-importers under `cohesion.narrow`. |
| `escapes.scope` | `all` holds the type escapes of every test file under a code root or legacy location, as debt keyed by the file (a claim proof's as proof debt); without it, only an entrypoint test's are held. Only `R1:type-escape` widens. |
| `proofs.mode` | `property` requires independent claim proofs (outside browser/integration tests) to quantify over inputs with property-based checks (`R4:property-proof`, scope `property-proofs`). |
| `proofs.branches` | When `true`, flags every recorded LCOV `BRDA` branch of a placed module that no qualifying independent claim proof runs (`R4:ungoverned-branch`, scope `ungoverned-branch`). |
| `proofs.attribution` | `runtime` derives claim-to-module attribution from independent V8 runs instead of manual `Implementation:` rows in `spec/*.md` (skipping static `unreferenced-module`, `unreached-module`, `proof-scope`, and `claim-cohesion` while keeping claim binding, function governance, branch governance, and excerpt cohesion). |
| `proofs.ports` | Nonempty list of exact relative port module paths; when declared, proof code under `roots.oracle` (outside the declared ports themselves) may import into non-oracle code roots only through those ports (`R4:port-boundary`, scope `port-boundary`). |
| `stripped` | Relative `.mts`, `.cts` or `.ts` modules, each with a committed `.mjs`, `.cjs` or `.js` twin that is the module with its types stripped as Node strips them; `kit generate` writes the twins, and a twin that differs fails as `R3:stripped-module`. The check reads the module in its twin's place. |
| `engines` | Temporary: `root` (the code measured, such as `src/core`), `map` (the page `kit generate` writes, such as `docs/engine-map.md`) and `topics` (each topic, by its file name without `.md`, mapped to its engine). `kit check` prints the share of files in one engine, the share with a dominant engine and the imports across engines; it never fails on them. Removed when the code moves to engine folders. |
| `comments.platforms` | The platform names a `platform:` comment may name, such as `[iOS, Safari, Node]`. |
| `limits.functionLines` | The most lines a named function's body may span; without it no function is measured. |
| `measures` | A ceiling for each named measure, as `<name>: {ceiling: <whole number from zero>}`; a measured finding the baseline records nothing for is admitted while each of its measures is within its ceiling. |
| `cohesion.importGroups` | When `true`, flags placed modules whose own exports (resolved through namespace objects and `import * as`, keeping exports over a shared param-bearing module-owned or narrow-field type joined while ignoring return-only output envelopes and peeling shared hubs that bridge 2+ substantial exclusive importer groups) partition into 2+ disjoint importer groups (`R4:import-groups`, scope `import-groups`). |
| `cohesion.internalIslands` | When `true`, strips exported dispatchers and flags placed readings or compositions whose private helpers split into 2+ disconnected domain islands touching disjoint non-primitive local runtime modules, keeping shared non-exported local types and export-body producer-to-consumer pipelines connected while preventing pure domain-free helpers from bridging disjoint domains (`R4:internal-islands`, scope `internal-islands`). |
| `cohesion.narrow` | When `true`, hardens `R4:disconnected-exports` by ignoring `bootstraps`/`entries` as co-importers, ignoring return-only output envelopes, and requiring overlapping field accesses when a shared project type has recorded field accesses (`R4:narrow-cohesion`, scope `narrow-cohesion`). |
| `cohesion.singleTopic` | When `true`, flags placed non-core (`shell` or `substrate`) readings or compositions outside the proof root that serve live claims from 2+ distinct spec topic files (`R4:topic-spread`, scope `single-topic`). |
| `cohesion.readingFanOut` | Positive whole number limiting distinct non-primitive local runtime imports per placed reading (`R4:reading-fanout`, scope `reading-fanout`). |
| `cohesion.readingForwarders` | When `true`, forbids pass-through re-exports, aliases, namespace-member forwards, and single-call forwarding wrappers of non-primitive local runtime values in placed readings (`R4:reading-forwarder`, scope `reading-forwarders`). |
| `cohesion.stringProtocols` | When `true`, flags tag prefixes ending in `:` (excluding external URI schemes) that leak across placed `core` modules — built via template literal/concatenation and parsed back via `.startsWith(...)` in a different core module or across 2+ core modules (`R4:string-protocol`, scope `string-protocols`); single-file boundary codecs pass. |
| `compositions.mode` | `strict` enforces flat, effectful compositions: no composition-to-composition runtime edges (`R2:composition-edge`), no pure composition modules (`R1:pure-composition`), no shell producers (`R1:shell-producer`, scope `strict-compositions`), and no pure private helper functions inside non-producer compositions (`R1:pure-helper-in-composition`, scope `pure-composition-helpers`). |
| `rules` | Rules switched off, each the rule's name mapped to `off` and the reason, such as `excerpt-cohesion: {off: <reason>}`; only `ungoverned-function`, `ungoverned-branch` and `excerpt-cohesion` may be, and a switched-off rule reports no finding. The authority rules `native-authority` and `ambient-global` may instead be scoped to production code, as `native-authority: {tests: off, reason: <reason>}`: the rule then reports nothing on a test file (`<name>.test.<extension>`) and everything else as before. |
| `pending` | Rows each naming a `claim` awaiting its proof, as `<topic file>:<anchor>`, or a `test` awaiting its claim's new anchor, as its path, and a nonempty `reason`, such as `- {claim: spec/proof.md:claims-have-one-home, reason: <reason>}`; its missing proof or unknown claim is reported as `Kit pending <key>: <reason>` and never fails, and a row whose finding is gone fails as `R3:paid-pending` until removed. |
| `refinements` | Refinement constructors: rows each naming a relative `module` and its `export`, such as `- {module: src/core/primitives/row-id.ts, export: rowIdOf}`; a type assertion is allowed only in a registered constructor, producing its branded result past a runtime check of the value, and a test calls the constructor directly. A row repeating an earlier one is a configuration error. |
| `generated` | Rows each naming a `module`, a placed relative `.ts` path, and the `claim` whose rows it is generated from, as `<topic file>:<anchor>`, such as `- {module: src/core/primitives/command-keys.ts, claim: spec/commands.md:command-keys}`; `kit generate` writes each module, and a module that differs from its rows rendered again fails as `R3:generated-module`. |
| `packages` | Package contracts: `name`, `capabilities`, and optionally `entrypointExports`. |
| `adapters` | Adapter registrations: `module`, `export`, `capability`, `kind`, `zones`, and optionally `contract.type`, `primitives`, `globals`, `packages`. |
| `dependency-exclusions` | Separations of local code: `from`, `to`, `imports`, `reach`. |
| `layout.legacy` | Existing code outside the code roots, kept as location debt. |
| `layout.tools` | Optional exact relative files or directories for repository tooling and config scripts outside governed roots and legacy locations; excluded from `R1:file-role` and `R1:legacy-size`, while still forbidding test files inside them and forbidding imports from governed code roots into them. |
| `legacy-zones` | Rows of `zone` with either a `root` or a list of `files`, never both. |
| `legacy-areas` | Spec files in an older claim grammar. |
| `legacy-test-roots` | Test directories discovery still includes beside the proof root. |
| `verify.checks`, `verify.tests` | The gate `kit verify` runs: whole-tree checks, each an `id`, a `command`, and optional `after: tests` or `needs`; and test groups with optional `id` (for `--defer-group`), `contexts`, `command` (`{test}` or `{tests}`, optionally `{dir}` and `{provider}`), `under`, `reaching`, and `capabilities`. |
| `verify.capacity`, `verify.tests[].capacity`, `verify.checks[].needs` | How much `kit verify` runs at once (a positive whole number, the machine's parallelism by default; a check or a test run alone takes one, a `{tests}` chunk half), how many of one group's commands run at once, and the checks a check waits to see pass first. |
| `verify.tests[].chunk` | How many of a `{tests}` group's due tests one invocation runs, 64 by default. Due tests start heaviest first by their last pass's seconds. |
| `verify.share` | A ref prefix on `origin`, such as `refs/kit-passes`, under which `kit verify` shares kept passes with every other clone. |
| `verify.env` | Names of the environment variables that shape what a run proves, such as property-test run counts. Every pass is kept under their values, so a pass kept under other values is never reused. |

## Unified CLI

Kit exposes a single binary (`npx kit <command>`) that auto-detects `kit/config.md` and `kit/debt/legacy` from the current working directory (override with `--root`, `--config`, `--baseline`):

- `npx kit init [--root <path>]` — scaffolds `kit/config.md`, `spec/terms.md`, and `kit/debt/legacy/.scopes` without overwriting existing files.
- `npx kit check [--tighten] [--report] [--summary] [--fresh]` — runs the structural gate against the baseline.
- `npx kit status` — shorthand for `kit check --summary`: prints findings grouped by rule and top offending files.
- `npx kit verify [--fresh] [--plan] [--defer-group <id>] [--no-share]` — runs configured checks and tests with live progress and read-observation reuse.
- `npx kit mutate <file>... [--dry-run] [--json] [--limit <n>] [--max-tests <k>]` — verdict-indexed branch mutation testing against held passes, reporting surviving or uncovered branches.
- `npx kit refs <path> [--hook]` — lists every spec claim and test naming a module.
- `npx kit generate` — renders `generated` claim-table modules and `stripped` JS twins.
- `npx kit consumers <dir>...` — runs this Kit against downstream app checkouts.


An app's plain-Node scripts read the config the way the commands do through
`src/substrate/compositions/configuration-runner.mjs`: `await configuration()` answers `kitConfig`,
`configuredKit` and `testRoots`, and the tests `kit verify` finds and their groups: `testDiscovery(root, under)` lists
the test files below those directories, and `testGroups(tests, groups, imports, capabilityModules(config))` gives
each its group's index.

## Claims as table rows

A claim may be a table row. Each data row is one claim, with its anchor closing the final cell:

```markdown
| Command | What it does | Available when |
| --- | --- | --- |
| Decline | Saves the reviewer's reason. | An article is open. · {#decline-needs-reason} |
```

All cells together state the claim and contribute their references. The same anchor binds the same proof file
whether the claim is a list item or a row. Optional `Implementation` and `Proof` columns hold comma-separated
module references; an empty cell omits that relationship. Headers declare no claims.

`Implementation` names modules providing the claimed behaviour; `Proof` names reusable machinery used to establish
it, such as shared generators, reference models or drivers. Each row appears at most once and lists distinct
references. The claim test is the outer proof entrypoint: it registers cases, wires modules and asserts results.

## A claim's rows

A list claim may hold its rows as one table, after its promise paragraph and before its module rows. The table
is data, not claims: no cell holds an anchor, and it has no `Implementation` or `Proof` column.

```markdown
- Each command has one key, and no two commands share it. · {#command-keys}

  | Command | Key | Shortcut label |
  | --- | --- | --- |
  | Open | `o` | O |
  | Close all | c | C |

  - Implementation: {{command-keys}}
```

The cells are part of the claim's text and references. The claim's tests, at
`oracle/<topic>/command-keys.test.ts` or `oracle/<topic>/command-keys.<variant>.test.ts`, prove the promise over
every row; a test named after a row names no claim. A table whose rows each close with an anchor is still a
table of claims, as above.

## Generated modules

A module may be generated from a claim's rows, so code reads each value from the one table that states it.
Declare it under `generated`, and name it in that claim:

```yaml
generated:
  - {module: src/core/primitives/command-keys.ts, claim: spec/commands.md:command-keys}
```

`kit generate` (`node <kit>/scripts/kit-generate.mjs [--root <path> --config <path>]`) writes it, rewriting only
a module whose text differs:

```ts
export const COMMAND_KEYS = [
  { command: "Open", key: "o", shortcutLabel: "O" },
  { command: "Close all", key: "c", shortcutLabel: "C" },
] as const;
```

The constant is the anchor in upper snake case; each row is one object whose keys are the header's fields in camel
case and whose values are the cells' text, with code spans and emphasis read as their words. The check renders
each module again from the current rows and compares it with the file: a hand edit, or rows changed without
running `kit generate`, is `R3:generated-module`, whose fix is to edit the rows and generate again. The module is
placed code under every other rule. A formatter that rewrites files should leave generated modules alone, since
the check compares their bytes.

## Several code roots

To govern shared test modules too, list the code roots:

```yaml
roots:
  src: [src, oracle]
  spec: spec
  oracle: oracle
```

Each code root uses the same zones and layers. Module identities then include the root, for example
`oracle/core/primitives/decline-cases`, and adapter registrations use those identities. Term names stay globally
unique. `roots.oracle` still selects claim proof files.

## Adapters

```yaml
adapters:
  - module: substrate/adapters/journal
    export: journal
    capability: journal
    kind: external          # or produce / apply, for write descriptions
    zones: [substrate]
    contract: {type: Journal}
    globals: [fetch]        # host globals only this adapter may use
    packages: [some-sdk]    # packages only this adapter may import; their handles may be passed to it
    primitives: [clock]     # clock or randomness sampled here
```

The contract type and every port its operations return are the only behaviour the core and readings may take,
and only the adapter's file constructs their values.

## Entrypoints

An exact file outside every zone may wire Shell and Substrate contracts, such as an application's startup or a
claim test:

```yaml
exceptions:
  - oracle/review-an-article/decline-needs-reason.test.ts
```

It keeps its topic binding and is checked for authority and compiler failures. No module may import it, its
dependencies gain no permission, and its violations can't be waived as legacy debt. It may construct test
doubles of a contract. For direct test registration, a package contract can select named runtime exports:

```yaml
packages:
  - name: vitest
    capabilities: [test-runner]
    entrypointExports: [test, expect]
```

This is available only in exact declared entrypoints. Aliases and type-only imports are supported; namespace
imports, dynamic imports, re-exports and package subpaths stay unresolved. A package owned by an adapter still
belongs to that adapter.

## Static assets

Bundlers such as Vite import local non-code assets (stylesheets, JSON data, raw text files). Declare their
suffixes explicitly so Kit classifies them as zero-capability local assets without relaxing unknown imports:

```yaml
assets: [".css", ".json", ".lego?raw"]
```

Each suffix must start with `.`; executable JavaScript/TypeScript suffixes (`.js`, `.mjs`, `.cjs`, `.jsx`,
`.ts`, `.mts`, `.cts`, `.tsx`) are rejected.

## Forwarders

A module whose statements only re-export, through `export … from`, `export * from` or an imported binding
exported again, beside imports whose every binding it exports again, defines nothing: its importers seem to
depend on it rather than on the modules that do the work. Each is one finding, `R2:forwarder:<path>`, under
every code root and legacy location, whose fix names the modules it re-exports:

```text
R2:forwarder:src/core/readings/sum.ts: Point each importer at the module it uses (src/core/readings/total.ts) and delete this forwarder.
```

A placed forwarder is a violation no baseline waives. A legacy one is debt: an app adopting Kit baselines the
forwarders it has, and a forwarder added later, such as one a split leaves behind, has no key there and fails.
A module that also declares anything, a type included, keeps an imported binding for itself or runs anything,
a bare `import "./x.js"` included, is not a forwarder, and neither is an empty one. Declaration files are not
read for it, and a declared entrypoint is exempt, so a package's public `index.ts` barrel stays a forwarder
only until it is listed under `exceptions`.

## Function size

```yaml
limits:
  functionLines: 120
```

With a limit declared, each named function whose body spans more lines is one finding,
`R3:function-size:<path>:<function>`, whose fix names the function, its lines and the limit:

```text
R3:function-size:src/core/readings/plan.ts:plan.step: plan.step spans 140 lines, over the limit of 120: move parts of it into functions declared outside its body.
```

A body's lines run from the line that opens it to the line that closes it, blank and comment lines included,
and count everything it holds, anonymous or named, so code moved into an inline closure stays in its holder. A
function is named as a runtime reports it, by its declaration, the binding or property it is assigned to, or
its method, after the named functions holding it, such as `plan.step`. Test files are not measured, nor is code
outside the code roots and legacy locations. The limit is a whole number above zero; Kit sets none, since what
fits depends on the app.

A placed function over the limit is a violation. A legacy one is debt whose baseline entry records its lines,
such as `"R3:function-size:src/old/plan.ts:plan": { "lines": 140 }`: it fails when it grows past them or when
the baseline records none, and `--tighten` lowers the record when it shrinks.

## Comments

```yaml
comments:
  platforms: [iOS, Safari, WebKit, Chrome, Firefox, Android, Node]
```

A comment is one line of at most 100 characters that starts with exactly one headline:

| Headline | Its shape | Example |
| --- | --- | --- |
| `cost:` | a number with a unit (`ms`, `s`, `KB`, `MB`, `items`, `ops`, `×`, `%`, …) | `// cost: one pass, since a year of steps is 40 MB` |
| `platform:` | names an entry of `comments.platforms` | `// platform: Safari fires blur before the click lands` |
| `order:` | "… before …" | `// order: read the config before the snapshot` |
| `workaround:` | an issue URL | `// workaround: https://github.com/microsoft/TypeScript/issues/9998` |

A tool directive passes with its reason: `// @ts-expect-error <reason>`, `// biome-ignore <rule>: <reason>`,
`// eslint-disable-next-line <rule> -- <reason>`; `eslint-enable` needs none, `@ts-ignore` is refused, and a
triple-slash `/// <reference … />` passes. In a JavaScript file, a JSDoc of type tags alone (`@type`, `@param`,
`@returns`, `@typedef`, `@template`, …) is the file's types and passes; a word of prose in it does not.

Every other comment fails: a block or JSDoc, a CSS comment, a run of line comments on adjacent lines, and a
comment without a headline. Comments are the scanner's, so a string, a template or a regular expression holding
`//` is none, and a shebang is none. Every source, style and test file under a code root, the proof root or a
legacy location is held, placed or not, as one finding per file, `R3:comment-shape:<path>`, whose measure
`comment-lines` counts the lines of its failing comments. A first baseline records what each file owes; the
measure may only shrink, and a file the baseline records nothing for starts exact. Citations, `{#anchor}`,
`[[topic]]`, `{{term}}`, a `.md` path or a module identity, stay a violation in a placed module or a proof.

## Measure ceilings

```yaml
measures:
  lines: {ceiling: 60}
  statements: {ceiling: 40}
  own: {ceiling: 20}
```

A baseline records each size of a finding as a named measure: a legacy function's `lines`, and a legacy module's
`statements` and `own`, its statements that are not calls into placed modules. Without a ceiling, a measured
finding the baseline records nothing for is new debt. With one, a finding whose entry records none of its
measures, each of which has a ceiling and is within it, is admitted: it does not fail, `kit check --tighten`
records it, and `--baseline-reference` accepts the new entry as not debt. The ceilings decide that, never the
baseline: an entry recording more than a ceiling, or a measure with none, is still a new obligation, and so is an
entry whose finding is above a ceiling.

A measure above its ceiling is new debt whose fix names the ceiling, and tightening never records it. Once
recorded, a measure is held to its entry like any other: raising it fails even within its ceiling, a smaller one
is paid until tightened, and `--debt-mode paydown` counts it as a reduction. A ceiling of zero admits only a
measure of zero.

## Dependency exclusions

```yaml
dependency-exclusions:
  - from: src
    to: oracle
    imports: all
    reach: direct
  - from: oracle/core/readings/reference.ts
    to: src/core/readings/actual.ts
    imports: runtime
    reach: transitive
```

Selectors name existing files or directories, without patterns. The first rule forbids direct production imports
of oracle code, including types. The second follows runtime dependencies through helpers and re-exports to keep a
reference model separate from the implementation it judges. Erased type contracts remain allowed. Transitive
checks retain uncertainty at opaque boundaries. Direct checks also use an ambient module's single declaration
home, such as Node built-in declarations; several homes retain uncertainty.

## Module names

A placed module passes `R3:export-name` when at least one name it declares and exports holds the words of its
file's name, in order and whole, case aside, or a declared plural of them. For example, `place-picker.ts` passes
with `createPlacePicker` or `PlacePickerOptions`, and `due-codec.ts` with `dueCodec = {encode, decode}`.
`check-run.ts` misses with `runCheck`. Re-exports never count. Misses are debt keyed by the path, so a new or
renamed module must pass.

`kit check` also prints how many placed modules hold two or more substantial groups of exports, where exports
imported by the same module join one group. `kit check --report` lists each such module's groups under
`exportGroups` as suggested splits. A group is substantial with three or more exports or two or more importers.
The report never fails.

## Adopting a new scope

When Kit begins to enforce a scope, an app adopts its existing findings once. The adoptable scopes are
`comment-shape` (`R3:comment-shape`), `escapes-in-tests` (`R1:type-escape` on a test that is no entrypoint, under
`escapes: {scope: all}`) and `proof-scope-per-test` (`R4:proof-scope`, as each test owns what its own code uses), `export-name`
(`R3:export-name`), and `retired-word:<word>` for each word a term retires (`R3:retired-word`), so a newly retired
word is adopted with the uses it has and then only drains.

```sh
kit check --tighten --baseline kit/debt/legacy --baseline-reference <approved baseline>
```

A baseline records the scopes it was tightened under in `.scopes` beside its files, or `<name>.scopes` beside a
single `.json` file. A baseline with no such file records none. `--tighten` records every finding of a scope the
head enforces and the baseline does not, then writes the head's scopes. `--baseline-reference` admits a new key
of a scope the reference does not record. A key under a recorded scope, or a measure grown past its approved
entry, is still growth. Make the adopting change on its own, because every key of an adopted scope is admitted
in that run.

## Legacy

- `layout: {legacy: [...]}`: existing code outside the code roots, kept in extraction, authority and size
  accounting as location debt. Declaring a layout also checks that source, tests and specs sit in their roots.
- `legacy-zones`: the zone a legacy prefix, or an exact list of legacy files, actually belongs to, so imports
  across placement keep zone boundaries.
- Unplaced code is debt counted against itself: `R1:file-role` for its location and `R1:legacy-size` for its size,
  so a new unplaced file fails as new debt. Its reach is its own. For `R4:proof-scope`, a claim's tests' imports
  stop at an unplaced module in a code root or legacy location (anywhere once a layout is declared; never a
  declared entrypoint): a placed module they reach only through it is not charged, while one they reach directly,
  or through other placed code, is. An import from a test, or from a placed module under the proof root, into
  unplaced code draws no `R1:migration-zone`; every other edge keeps its zone rules. No key declares shared test
  code; a config holding `harnesses` fails as any unknown key does.
- A baseline is `kit check --baseline <path>`: a file ending `.json` holding every debt key, or a directory such as
  `kit/debt/legacy/` holding one file per finding path, named by the path with `/` replaced by `+`. A directory
  lets agents paying down debt on different modules edit different files; `--tighten` rewrites only the files
  whose keys changed and removes emptied ones. To move a single file into a directory, write each finding path's
  keys to its own file and delete the old one.
- A baseline entry whose debt is paid fails `kit check`, one line per entry, with the fix "Run
  `kit check --tighten` to drop paid debt.": a key no legacy or proof debt finding holds any more, and a
  `legacy-size` or `function-size` entry recording more than its module holds or its function spans now, since
  a smaller module or function tightens its recorded size. `kit check --tighten` drops or shrinks each such entry and the same run passes. A key that also fails
  for another reason, such as a placed violation, shows that failure alone.
- An entry may carry a `reason` beside the value it records, never required:

  ```json
  {
    "R1:type-escape:lib/old.ts:a": { "reason": "awaits placing the parser" },
    "R1:legacy-size:lib/old.ts": { "statements": 40, "calls": 3, "reason": "awaits placing the parser" }
  }
  ```

  A key with no reason stays `null`, or its size. `--tighten` keeps an entry's reason, and `kit check --report`
  shows it on the entry's finding (`reason`) and on each paid entry listed under `stale`. A `reason` that isn't a
  nonempty string makes the baseline unreadable.
- `legacy-areas`: spec files in an older format, outside the topic shape until they gain Implementation rows.
- `legacy-test-roots`: test directories the runner should still discover; read by `testRoots()`, which apps
  load through the configuration runner.
- A `legacy-zones` row:

  ```yaml
  legacy-zones:
    - { root: src/client/, zone: shell }
    - { files: [src/boot.ts], zone: substrate }
  ```

## Verify

```yaml
verify:
  checks:
    - id: typecheck
      command: npx tsc --noEmit -p tsconfig.json
    - id: check
      command: node scripts/kit-check.mjs
      after: tests
  tests:
    command: npx vitest run {test} --coverage.enabled --coverage.all=false --coverage.provider=v8 --coverage.reporter=lcovonly --coverage.reportOnFailure --coverage.reportsDirectory={dir}
    under: oracle/
```

`kit verify` runs each check, and each test file under `under` alone, in parallel within its capacity, with a recorder preloaded
through `NODE_OPTIONS`, added to whatever the caller's environment sets there, that notes every path inside the
app the run reads, lists, probes or copies, in the run's processes, threads and child processes. The app root's
own listing is the path `.`; a recursive listing, a glob or a copy of a directory notes every directory under
it. A pass is kept beside the repository with the state of each of those paths, under the command, the runtime
and Kit's recording format, `RECORDING_FORMAT` in `src/core/readings/verdict-reuse.ts`, which changes only when
how a pass's states are recorded does; the next `kit verify` reuses it while every path is in the same state.

The runtime is the Node version, platform and architecture and the app's `package.json` without its `scripts`.
A check whose command runs package scripts (`npm …`, `yarn …`, `pnpm …`, `bun …`, `node --run …`; not `npx`) is
kept under the `scripts` object besides, so a script edit reruns those checks only. A `package.json` that only the
module loader, the test runner's loader or npm itself read is held without its scripts (key `<path>#manifest`);
one other code read is held whole.

Installed packages are held per package, not through the whole lockfile. A path under `node_modules` is noted as
the package it falls in, by its path in the lockfile (`node_modules/@scope/name`,
`node_modules/a/node_modules/b`), and the pass holds the key `#package:<that path>`, whose state is the package's
`package-lock.json` entry (version, resolved, integrity, link) and every path the lockfile installs that name at.
Reads by the runner's own process in a batch are every test's. The lockfile itself, when only a loader read it, as
Vite does to key its dependency cache, is held through those packages. With no `package-lock.json`, or one without
a `packages` map, the runtime holds the lockfile whole, as before.

A Kit release under the same format reuses every pass that used none of its files. A Kit installed among the
app's packages is noted file by file, like the app's own files, so a pass whose run loaded a Kit file (a
`kit check` check, a test or test config importing Kit) holds that file, and a release reruns only passes whose
runs used a file it changed. A Kit outside the app is outside what the recorder notes, so a run whose processes
loaded its code, other than the recorder and coverage provider it runs under, holds that Kit's source as the key
`#kit`. A failure is never kept, and neither is a pass during which a path it used changed. Worktrees of one
repository share what is kept.

What the recorder can't see, a reused check must not depend on:

- reads by programs that aren't Node, such as `git`, `grep` or a shell's globbing;
- reads by a Node process started with an environment that drops `NODE_OPTIONS`, `KIT_READS` or `KIT_ROOT`;
- what Node's own module loader reads to resolve a module, such as a `package.json` below the app root, and
  the paths a resolution tried and didn't find. The app root's `package.json` is part of the runtime, so its
  `type`, `exports` and `imports` are covered, and a package installed where an import of a held package looked
  changes that package's state;
- a package changed without a read the recorder notes: a native library loaded through `dlopen`, files a package
  fetched outside the app (such as browser downloads), a package linked from outside the app, a package first
  installed where an import that found nothing looked, or `node_modules` that no longer matches the lockfile.

Directory listings the test runner makes itself, such as vitest finding its test files, are not noted; a listing
any other installed package makes, such as `tsc` expanding `include`, is.

The tests may instead be a list of groups, each with its own command, such as a browser tier and a unit tier:

```yaml
  tests:
    - id: browser
      command: npx vitest run --config browser.config.ts {test}
      under: [oracle/, spec/]
      reaching: [spec/harness/full-stack.ts]
    - id: headless
      command: npx vitest run {test}
      under: [oracle/, spec/]
```

A test runs in the first group whose `under` holds it and whose `reaching` lists a module its imports reach,
directly or through the files they import, and otherwise in the first group whose `under` holds it that lists
none. A module is named by its path inside the app, with or without its extension.

Group IDs are optional, nonblank and unique. `kit verify --defer-group browser` uses this same classification
to defer exactly that group's tests. Every other group, including unnamed groups, and every whole-tree and
after-test check remain required. Unknown IDs, repeated selectors, an unassigned discovered test, or combining
group deferral with `--selection` fail. The output clears the exhaustive summary with `Kit verify null`, then
prints `Kit selection` with `scope: selected`, `selectionKind: deferred-groups`, `deferredGroups: [browser]`,
policy `deferred-group/browser/1`, and the complete selected/deferred inventory. It is never full verification
evidence, even when that group currently has no tests. Omitting the selector verifies every group.

A gate can be split across machines that have checked out the same commit. Each machine runs one shard and keeps a
record, and one machine merges the records:

```sh
kit verify --shard 1/3 --env-keys FC_NUM_RUNS --weights weights.json --record shard-1.json   # each machine, i = 1..3
kit verify --merge shard-1.json shard-2.json shard-3.json --env-keys FC_NUM_RUNS --weights-out weights.json
```

The split is the same on every machine, since it reads only the discovered tests, `n` and the optional weights
(`{"<test>": seconds}`). The heaviest test goes first, onto the lightest shard. A test the weights lack weighs
their mean, and with no weights the split is by count. Shard 1 also runs the whole-tree checks. The checks that
run after the tests run only at the merge, over every test's evidence. A shard or merge refuses a worktree with
changes.

The merge runs no test. It passes only when all of these hold:

- every shard from 1 to `n` is present once, on this commit and tree, with this discovery and one split;
- every shard ran under the same `--env-keys` values the merge runs under, such as property-test run counts;
  otherwise it names a foreign env;
- every discovered test and whole-tree check is in exactly one record and passed;
- every kept pass was kept under the command and runtime it runs under here, and still holds here.

Otherwise it fails with a `not merged` line for each missing, duplicated, failed, stale or foreign item. Its
`Kit verify` summary counts, for each group, the tests it takes and those merged. `--weights-out` writes the
durations the next split can take.

A group may instead, or as well, list `capabilities`: it then also takes the tests whose imports reach the module
of any `adapters` row registered with one of them, so a new test that drives the browser adapter lands in the
browser group wherever it lives, without its harness files being listed:

```yaml
  tests:
    - command: npx vitest run --config browser.config.ts {test}
      under: [oracle/, spec/]
      capabilities: [browser]
    - command: npx vitest run {test}
      under: [oracle/, spec/]
```

A group listing both takes a test that reaches either. A capability no adapter row registers fails
configuration, naming the entry, such as `verify.tests[0].capabilities[1]`. The imports are those `kit
check` reads, type-only ones included, so the choice is Kit's own and reads no test runner's configuration.
Since the command is part of what a pass is kept under, a test that comes to reach another group's module runs
again, and `kit check` looks for each test's pass under the command the same choice gives it. A test no group
takes is not run: `kit verify` prints `unassigned test:<path>` and counts it in its summary, and `--plan` names
each test's group as `in tests[<index>]`. The rules that read what tests ran apply when every group's command
writes coverage.

A path a run only probed is kept by whether it is absent, a file or a directory. A file a test only loaded, and
whose functions its coverage lists, is kept as the test ran it: its code with the bodies of the outermost
functions the test never ran left out, so an edit inside one of those reruns nothing. Its code is its tokens as
the TypeScript scanner reads them, with whether a line break comes before each, so an edit that only changes
whitespace or a comment, even inside a function the test ran, reruns nothing either; a string or template keeps
every character. A comment a tool reads still counts: one starting with `@`, `#`, `!` or `/` (`@ts-expect-error`,
`#__PURE__`, `# sourceMappingURL`, a license header, a triple-slash directive), one starting with a coverage hint
(`node:coverage`, `c8`, `istanbul`, `v8`), and every `/**` comment in a JavaScript file, whose JSDoc types a check
of JavaScript reads. A file the test also reads
as text, as a test of a checker reads its sources, is kept whole, comments and all, and so is a file a process other than the one
that loaded the test loaded or ran, such as a script the test starts: an in-process runner's coverage, such as
vitest's, doesn't show what such a process ran.

### Several tests in one runner

Starting a test runner costs seconds per test file. With vitest 1.x, a group whose command takes `{tests}`
instead of `{test}` runs each chunk of its due tests, up to 64, in one invocation, with a fresh process per file
and Kit's coverage provider writing each file's result and coverage apart:

```yaml
  tests:
    command: npx vitest run --pool=forks --poolOptions.forks.isolate=true {tests} --coverage.enabled --coverage.all=false --coverage.provider=custom --coverage.customProviderModule={provider} --coverage.reporter=lcovonly --coverage.reportOnFailure --coverage.reportsDirectory={dir}
    under: oracle/
```

Kit replaces `{provider}` with its provider's path, which extends `@vitest/coverage-v8` as installed beside Kit, so
the app installs it. A test's pass is kept under the command as it reads for that file alone, so a pass kept in a batch
is reused by a run of the file alone and the other way round.

Each pass stays as precise as a run of its file alone. The recorder in each process vitest starts for a file
learns which file from vitest's message to it and names it in its recording, and in those of the processes it
starts, so the test's own reads are its alone. What the runner's main process reads, lists or probes is kept by
every test of the invocation, except a use of another test file it was given; a file it loads, such as a module
it transforms, is kept by each test whose coverage shows it executed that file, and by every test when none did.
A file a process the test started loaded or ran is kept whole, since the test's coverage doesn't describe that
process. A failing test fails alone and the others are kept. A test whose coverage also holds another test file,
as when it imports one, or whose process ran several files, runs again alone, as every test of an invocation
does when it failed without a test failing or with unhandled errors; the summary counts them as `alone`.

The provider uses vitest 1.x's coverage provider interface and its worker message, so it is tied to that
version; `{test}` works with any runner.

### Measures from tests

A test in a `{tests}` group can record whole numbers by subject, which the ratchet then holds like a legacy
size. It sets them on the meta of its test, suite or file task, and the provider writes them into the test's own
directory under `{dir}`:

```ts
test("checkout stays linear", ({ task }) => {
  Object.assign(task.meta, { kitMeasures: { "checkout.submit": { opsH: 120, ops2H: 240, copies: 0 } } });
});
```

A test's records are merged; one that is no such mapping, or gives a subject's measure two values, fails the
test. The pass keeps the measures as it keeps its duration: they are never part of what its reuse holds, so a
reused pass replays them exactly and `kit check` finds the same whether the test ran or was reused. `kit check`
makes each subject a proof-debt finding, `M:measure:<proof path>:<subject>`, whose baseline entry records its
measures under `measures`, in the baseline file of the proof's path:

```json
{ "M:measure:oracle/speed/checkout.test.ts:checkout.submit": { "measures": { "opsH": 120, "ops2H": 240, "copies": 0 } } }
```

A measure the entry records may only shrink, and a new subject is new debt unless the ceilings admit each of
its measures. A test with no current pass leaves its entries unjudged. The evidence `kit check` runs after the
tests under holds every test's measures, so it reruns when one changes.

## Capacity and order

```yaml
verify:
  capacity: 4
  checks:
    - id: build
      command: npm run -s build
    - id: e2e-smoke
      command: npm run -s smoke
      needs: [build]
  tests:
    - command: npx vitest run --poolOptions.forks.maxForks=2 {tests} ...
      under: oracle/
      reaching: [spec/harness/shared-browser.ts]
      capacity: 1
```

`kit verify` keeps as much running as `capacity` allows, the machine's parallelism (`os.availableParallelism()`)
when undeclared. A whole-tree check, a test of a `{test}` group and a test run again alone each take one; a
chunk, up to 64 of a group's due tests run in one `{tests}` invocation, takes half the capacity (all of a
capacity of one), since the runner spreads it over several processes. So two chunks run at once: when one is down
to its last slow files, the next has already started, and a check fills what one chunk leaves. A runner whose
invocation uses every core by itself, as vitest's forks do by default, is best limited to about half of them
(`--poolOptions.forks.maxForks`), so two chunks fill the machine without crowding it.

A group's `capacity` bounds how many of its commands run at once, whatever the gate's capacity leaves: `1` for
tests that share one browser or one port, so its chunks run one after another while other groups' run beside
them.

Commands start in order as soon as they fit: the first chunk, then the checks, then the remaining chunks, taking
the groups in turn; a test run again alone goes before them all, so its chunk ends soon. A check that `needs`
others starts once each has passed or was reused. When one failed, the check fails without running, `not run:
it needs <id>, which failed.`, unless its own pass still holds and is reused. A need is a declared check; a check
run with the tests can't need one declared `after: tests`; needs can't form a cycle.

Each command records into a scratch directory of its own, so which reads are which test's is decided as before,
whatever overlaps it. A chunk's passes are kept as soon as it ends, and shared once it and the tests it runs again
alone have ended. A failing command fails alone. The output lines, the summary and `--plan` are unchanged.

## Runs

When the test command writes the test's LCOV report into `{dir}`, `kit verify` replaces `{dir}` with a directory
of the test's own and sets `NODE_V8_COVERAGE`, so processes the test starts count too, and keeps with each
test's pass the named functions of each placed module it ran. With vitest, that is the command above, with
`@vitest/coverage-v8` installed; `--coverage.all=false` keeps coverage from reading every source file, which
would make each test's pass depend on the whole tree. With `node --test`, it is `node --test
--experimental-test-coverage --test-reporter=lcov --test-reporter-destination={dir}/lcov.info {test}`.

`kit check` reads what each test under the proof root ran from its pass while it still holds. Nothing is
committed. While any such test has no pass that holds, the two rules that read what tests ran wait, and the
check says how many tests they wait for; `kit verify` runs `kit check` after the tests, so the gate always has
them. Their findings are debt that may only shrink:

- `ungoverned-function`: a named function no independent test of a claim naming its module runs. A proof
  qualifies only if its transitive runtime imports reach no declared application entrypoint. The graph
  follows helpers, side effects and legacy modules without stopping at declaration-sensitive proof reach;
  compiler-established erased imports do not count. Each test qualifies separately, before claim variants
  combine their execution evidence. Claim proofs are proof entrypoints, not application entrypoints.
- `excerpt-cohesion`: a module holding, for two or more claims, code that only that claim runs and that no
  code other claims run holds. Adapters are exempt.

Independence here is a structural import check. It does not establish public-interface invocation or detect
application startup hidden behind an opaque child process, dynamic load or remote service. Existing compiler
and capability checks still apply. Browser-page execution requires browser evidence; Node coverage alone
does not establish it.

When no test command records runs, `kit check` explicitly reports execution obligations as not established.
It also prints each switched-off execution rule and its declared reason. Neither state establishes execution
compliance; configure recording and use `kit verify` for the execution evidence.

A check with `after: tests`, such as `kit check`, runs once the tests' passes are kept, and is not kept itself
when a test's pass was not.

## Sharing passes

```yaml
verify:
  share: refs/kit-passes
```

Any ref prefix under `refs/` works. One outside `refs/heads/` keeps the shared refs from looking like branches
and from starting the workflows that run on a pushed branch.

With `share`, clones that start with an empty store, such as agents' cloud sessions, reuse each other's passes
through `origin`. Each runtime and UTC day has one ref, `<share>/<YYYY-MM-DD>-<runtime digest, 16 characters>`,
whose tree holds each pass at `verdicts/<kind>/<key>.json`, the text the local store holds. Before planning,
`kit verify` fetches today's and yesterday's ref and keeps every pass the local store lacks; a file that is not
a pass kept under its own key is ignored. Once each chunk's passes are kept, it adds every pass it kept or
reused that today's ref lacks, as one commit on the tip pushed without force, so a run stopped part way has
still shared what it kept, so a day's ref holds the passes still in use. A push the
remote refuses because the tip moved reads the ref again and adds on top, up to four times; a path already
there stays. No `origin`, no network or a push refused for another reason is said on its own line, `Shared no
passes:` or `Published no passes:` (`Published no more passes:` after an earlier chunk's were), the run
publishes nothing more, and the gate goes on with the local store. The summary counts `shared:
{read, published}`. `--plan` reads and never publishes; `--fresh` and `--no-share` neither read nor publish.

Anyone who can push to `origin` can publish a pass, so a shared pass is as trustworthy as the people with push
access; a scheduled `kit verify --fresh` checks that every kept pass still passes. The refs only grow within a
day, and old days' refs are never read again: delete them on `origin` as you like. A clone's own copies of
them, under `refs/kit-shared/`, are removed by its next reading.

`kit verify --plan` lists what would run. `--fresh` reuses and keeps nothing; without a selector it runs
every group. Its exit code is 1
when a check fails. A check that depends on something no file holds, such as the network, the clock or an
environment variable, should not be a reused check.
