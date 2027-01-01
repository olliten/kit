# Verification

An app declares the checks its gate requires. `kit verify` runs them and keeps each pass with what its run read,
so a later gate runs only what an edit can have changed.

## The gate

- The bounded proof runner executes the supplied Vitest test filters, execution and coverage options in one
  run, with the governed root given by the caller. It loads no application configuration, discovered workspace,
  environment file or PostCSS configuration: its workspace and PostCSS plugins are explicitly empty. Requests
  to load configuration or a workspace, watch, or start a browser or UI are rejected; application journeys keep
  their declared runner. Its exit status reports the actual run, including failures and unhandled errors.
  · {#the-proof-runner-has-bounded-inputs}
  - Implementation: {{proof-runner}}, {{proof-run}}
  - Proof: {{temporary-project}}, {{processes}}, {{module-doubles}}

- A test group may declare the runtime `contexts` its proofs require, as distinct lowercase names using
  letters, digits and hyphens. The command identity includes those names. Each required context is captured
  for that test in `<name>-context.json`; missing or incomplete capture grants no independent execution
  credit even when the Node test process completed. `KIT_CONTEXTS` gives the command those names separated
  by commas, and `KIT_COVERAGE`, `KIT_RUNTIME` and `KIT_TEST` identify its report directory, runtime and proof.
  Each test's encoded report directory exists before execution. `KIT_FUNCTIONS` names the supplied original
  named-function facts, including source offsets; mapped proof machinery reads the corresponding original
  source bytes so its evidence holds the sources that establish those identities.
  · {#required-runtime-contexts-are-captured}
  - Implementation: {{verification-configuration}}, {{verify-run}}, {{check-run}}, {{execution-context}}
  - Proof: {{temporary-project}}

- An app declares its gate under `verify`: whole-tree checks, each an id and one command, optionally run after
  the tests, and its tests as one group or a list of groups, each the command that runs one test file `{test}`,
  which may also write the test's coverage into `{dir}`, or several test files `{tests}` with Kit's coverage
  provider `{provider}` writing into `{dir}`, for every test under one or more relative directories, and
  optionally the modules inside the app and the capabilities of registered adapters whose reach selects it, and
  optionally `share`, the ref prefix on `origin` its passes are shared under, and `capacity`, how much runs at
  once. A check may name the checks it `needs`, and a group its own `capacity`. A malformed declaration, or group,
  a capacity that is no positive whole number, a need no declared check meets, one of a check run with the tests
  on a check run after them, or needs in a cycle, or a capability no adapter registers fails configuration naming
  where, and `kit verify` without one says what to declare. Groups may have distinct nonblank `id` values;
  unnamed groups retain their ordinary classification. · {#the-gate-is-declared}
  - Implementation: {{verification-configuration}}, {{kit-configuration}}, {{config-schema}}, {{verify-run}}
  - Proof: {{temporary-project}}
- A test runs under the command of the first group, in declared order, whose directories hold it and whose
  modules its imports reach, directly or through the files they import, where a group's modules are those it
  names and the modules of the adapters registered with a capability it names, and otherwise of the first such
  group that names neither. `kit check` reads each test's pass under the command the same choice gives it, so a
  test that comes to reach another group's module runs again under that group's command. A test no group takes
  is not run, and `kit verify` names it, counts it and fails. · {#tests-run-in-the-group-their-reach-selects}
  - Implementation: {{test-groups}}, {{verify-run}}, {{check-run}}, {{verification-configuration}}, {{kit-configuration}}, {{read-snapshot}}
  - Proof: {{temporary-project}}
- A browser proof records its runs through `kit/browser`: `browserProof(context, {maps})`, given a Playwright
  Chromium browser context and the path of the app's map artifact, starts precise function coverage on every
  page the context has or opens, and `done()`, called once before the context closes, takes it from each page,
  attributes it through the map artifact and writes into the test's own report directory, named by
  `KIT_COVERAGE` and `KIT_TEST`, an LCOV report of the named functions the pages ran and `browser-context.json`:
  whether the capture is complete, the original sources the pages loaded, `KIT_RUNTIME`, and the browser's
  version and executable digest, which are diagnostic. Outside `kit verify`, with none of those variables set,
  it does nothing. A capture it cannot complete is written incomplete, never left out, so a proof that adopted
  it is never credited as Node alone. Reading the map artifact, the maps and every original source they name, it
  makes the test's pass hold them whole; the browser itself is held through the installed `playwright-core` that
  pins it, and one installed or chosen otherwise is not seen. · {#browser-proofs-record-their-runs}
  - Implementation: {{browser-proof}}, {{browser-capture}}
  - Proof: {{temporary-project}}
- An app's map artifact names the scripts its pages are served, as data: `version: 1`, `scripts`, each the
  SHA-256 `scriptHash` of a script's exact bytes, the app-relative `base` its map's sources resolve against and
  the app-relative path of its `map`, and optionally `external`, URL prefixes of scripts that are not the app's.
  Any other shape, version, key, a digest that is not 64 lowercase hexadecimal digits, a path that leaves the
  app, or a digest named twice is no map artifact, and a capture given one is incomplete.
  · {#a-browser-map-names-served-scripts}
  - Implementation: {{browser-map}}
- A recorder preloaded into a check's processes, added to the Node options the caller's environment gives, records
  every path inside the app the check reads, lists, probes, copies or loads, the app root itself as `.`, in its
  own process, its worker threads and the processes it starts, nothing of the repository's own bookkeeping, and
  of installed packages only the package each path under `node_modules` falls in, except a Kit installed among
  them, whose files it records as the app's. A recursive listing, a glob or a copy of a directory lists every
  directory under it, and a copy reads every file. A load is a read only the module loader made, Node's own or the
  test runner's, or npm's own of a package manifest; any other code's read is a read, whatever stack trace limit
  it set. A directory listing the test runner makes, such as finding its tests, is not recorded; one any other
  installed package makes, such as a compiler expanding its configuration's globs, is. A path that spells the
  root's own location inside the root, as a resolver asking whether the root holds itself does, is recorded with
  that location as the mark `#root`, which names wherever the app is, so a recording names no folder. Loaded
  without being asked to record, it changes nothing. Module hooks registered with `module.register` load code in
  a thread the recorder does not see, so a check whose process registers them reads what the recorder cannot
  name: its pass is reported as not kept, and it runs again every time. · {#reads-are-observed}
  - Implementation: {{read-recorder}}, {{verdict-reuse}}, {{verify-run}}, {{processes}}
  - Proof: {{temporary-project}}, {{processes}}
- `kit verify` keeps a passing check with the state of every path its run used: a file's content or a
  directory's listing for a path it read or listed, and only whether it is absent, a file or a directory for a
  path it only probed. It reuses the check while each path is still in that state, under the same command,
  runtime and recording format, and runs the rest together; a failure is never kept, a pass during which a path it read changed, from a state
  an earlier pass kept, or a file it read since its run started, is reported and not kept, and runs on different trees each keep
  theirs. A check declared
  `after: tests` runs once the tests' passes are kept, and is not kept itself when a test's pass was not. Its
  reuse also holds the exact invocation evidence input but the root's location: runtime and scripts, and each test's
  command, held states, named functions and attributable execution context. That input omits elapsed time;
  durations remain diagnostic data in the persistent passes. Serialization orders its identities and offers
  only those fields. Kit hashes and writes the canonical version 1 JSON in pieces and reads a test record at a
  time, so the complete artifact does not have to fit in one string. The artifact bytes and root-independent
  identity stay the same. A malformed or truncated artifact, or a duplicate envelope field or test identity,
  grants no invocation credit. `--plan` can reuse an after-test check only when every selected test already has a valid
  pass establishing that same input; otherwise it plans to run the check.
  `--fresh` reuses and keeps nothing persistently, but supplies its own passing test evidence to checks run
  after tests. Their command may use `{evidence}` for this invocation's evidence file; `kit check --evidence`
  validates its format, governed root, runtime, expected test commands and held states before granting credit.
  A changed input invalidates evidence and is counted separately from intentionally unpersisted evidence; the
  summary names each check run and not kept with why, and for an invalidated one the changed path.
  `--plan` says what would run, and it exits 1 when a check fails. A pass holds a tree, not a folder: the same
  tree verified in another folder that shares the store, such as another worktree of the repository, reuses
  every pass and keeps no new one. · {#verdicts-hold-while-their-reads-hold}
  - Implementation: {{verify-run}}, {{check-run}}, {{invocation-evidence}}, {{invocation-passes}}, {{verdict-reuse}}, {{verdict}}, {{evidence-store}}, {{filesystem}}, {{toolchain}}, {{processes}}, {{read-recorder}}, {{stopwatch}}, {{text-files}}
  - Proof: {{temporary-project}}
- A pass is kept under the recording format, a version Kit declares and changes only when what a pass keeps, or how its states,
  a script's ran code or their digests are recorded, changes, never under Kit's source as a whole: a release of a
  Kit, under the same format, reuses every pass that used none of its files. A Kit installed among the app's
  packages is recorded as the app's own files are, so a check whose processes read or loaded one of its files,
  other than the recorder and coverage provider it runs under, such as a check that runs `kit check` or a test
  whose configuration imports Kit, holds that file's state, and a release reruns only the passes whose runs used a
  file it changed. A Kit outside the app, whose files no recording names, is held whole instead: a check whose
  processes loaded its code holds its pass while that Kit's source is the same. · {#passes-are-kept-under-the-recording-format}
  - Implementation: {{verdict-reuse}}, {{verify-run}}, {{held-state}}, {{read-recorder}}, {{toolchain}}
  - Proof: {{temporary-project}}
- A pass holds the installed packages its run used, not the lockfile whole: a path under `node_modules` is
  recorded as the package it falls in, the path up to the name after its last `node_modules`, with the scope of a
  scoped one, and the pass holds that package's entry in `package-lock.json`, its version, resolved source,
  integrity and link, or that it has none, and every path the lockfile installs that name at, so installing it
  nearer an importer is seen. An install that changes a package the run used reruns it, and one that changes only
  others reuses it; a lockfile only the module loader read, as Vite does to key its own cache, is held through
  those packages alone. A check is kept under the runtime: Node's version, platform and architecture, and the
  app's Node loader fields (`name`, `main`, `type`, `imports`, `exports`), including their order where the
  resolver uses it. A command running package scripts through `npm`, `yarn`, `pnpm`, `bun` or `node --run` also
  holds the scripts, so a script edit reruns only those. A manifest read as resolver metadata retains its
  non-script metadata and dependency names and categories. When the resolved package graph is tracked,
  changing only dependency version declarations does not invalidate a pass whose used packages stayed the
  same. An explicit manifest read or JSON import as data holds its whole content; an unknown role does too.
  With no lockfile, or one without a `packages` map, the runtime holds the lockfile whole instead. A package
  changed without a read the recorder sees, such as a native library a binding opens, a file it fetched outside
  the app, a package linked from outside the app, a name first installed where an import that found nothing
  looked, or files installed otherwise than their lockfile entry says, is not seen. · {#passes-hold-the-packages-they-read}
  - Implementation: {{read-recorder}}, {{verdict-reuse}}, {{held-state}}, {{toolchain}}, {{verify-run}}
  - Proof: {{temporary-project}}
- `kit verify --selection <file>` validates a versioned selection against the digest of every discovered test
  identity before running it. Unknown or duplicate selected tests, a stale inventory, an empty policy identity,
  or a discovered test no group takes fail even when the test is deferred. Whole-tree checks still run. The
  result names the discovered, selected and deferred tests, selection policy and verification scope; a deferred
  test receives no pass. Without a selection, all discovered tests are selected. Selected verification prints
  `Kit verify null` before its `Kit selection` result. The null clears any earlier exhaustive summary a nested
  command printed for an older consumer; it is no full verification evidence. Selected counts never occupy
  the exhaustive summary, so an exhaustive consumer cannot mistake partial evidence for a full pass.
  `kit verify --defer-group <id>` selects the complete complement of one declared group using the same
  discovery and import-based classification. Every other group's tests, including unnamed groups, and all
  whole-tree and after-test checks remain required. Unknown group IDs, repeated selectors or combining
  group deferral with an explicit selection fail. Its partial result declares SDK-derived
  `selectionKind: deferred-groups`, `deferredGroups`, policy `deferred-group/<encoded-id>/1` with the ID
  URI-encoded, and the selected/deferred identities; a caller's
  explicit selection policy cannot supply those fields. With no selector, verification remains exhaustive.
  · {#a-selection-names-what-it-defers}
  - Implementation: {{selection}}, {{verification-selection}}, {{verify-run}}, {{test-groups}}, {{fact-keys}}
  - Proof: {{deferred-group-fixture}}, {{temporary-project}}, {{processes}}, {{text-files}}
- `verify.env` names the environment variables that shape what a run proves, such as property-test run counts.
  Every pass, of a check or a test, is kept under their values beside the runtime, an unset one apart from an
  empty one, so a pass kept under other values is never reused, and `kit check` looks for each test's pass under
  the values it runs with. A name that is no environment variable's fails configuration. Without `env`, passes
  are kept under the runtime alone, as before. A variable the list leaves out is not seen.
  · {#passes-are-kept-under-the-run-environment}
  - Implementation: {{verification-configuration}}, {{config-schema}}, {{default-config}}, {{verdict-reuse}}, {{verify-run}}, {{check-run}}, {{processes}}
  - Proof: {{temporary-project}}
- `kit verify --shard <i>/<n> --record <file>` runs one part of a gate split across machines. The split sorts every
  discovered test and, given `--weights <file>`, a JSON map of tests to seconds, places each test, heaviest first
  and then by name, on the shard whose tests weigh least so far, the lowest such shard on a tie. A test the map lacks
  weighs the mean of those it holds, and with no map every test weighs one, so the split is by count. The split reads
  nothing a machine keeps, so every machine computes the same one, and its identity is the digest of the discovery,
  `n` and the weights. Shard 1 also runs the checks without `after`; no shard runs a check that runs after the
  tests. A shard refuses a worktree with changes, a missing record path, an index outside 1 to `n`, and a selection
  or deferred group beside it. Its record holds the commit and tree it ran on, `i` and `n`, the discovery and split
  identities, the run environment, and each check it owns with its outcome, its seconds and its pass, reused or run.
  The run environment is the digest of the variables `--env-keys <A,B>` names and their values, an unset one apart
  from an empty one, such as the property-test run counts a gate sets. A pass's seconds are the time its own
  invocation took; in a `{tests}` invocation, a file's own time as Kit's coverage provider reads it from vitest,
  collecting, setting up and running it, or else the invocation's time shared evenly. It prints `Kit verify null`
  before its `Kit shard` result, as a selection does. · {#a-shard-runs-its-part-of-the-split}
  - Implementation: {{shard-split}}, {{shard-record}}, {{shard-merge}}, {{git-head}}, {{verify-run}}, {{verification-selection}}, {{batch-attribution}}, {{coverage-provider}}
  - Proof: {{temporary-project}}, {{processes}}
- `kit verify --merge <record>...` passes a split gate only where one run of it on the same tree would pass, and runs
  no test. It fails, naming each, unless the records are shards 1 to `n` of one split, each once, all on the commit
  and clean tree checked out here, and all under the run environment the merge requires: the same `--env-keys`
  with the values the merge itself runs under, else it names a foreign env; the discovery here is theirs and a group takes every discovered test; every
  discovered test is in exactly one record and passed there; every check without `after` is in exactly one record
  and passed there; each kept pass was kept under the command and runtime it would run under here and still holds
  here, as a reused pass must; and no record names a test or check this gate lacks. A test that passed but whose pass
  was not kept counts as unrecorded, as in one run, and keeps the after-tests checks from keeping theirs. Passes that
  hold are kept in this machine's store, and then the checks that run after the tests run over every test's evidence,
  as one run's do. Its `Kit verify` result counts, for each group, the tests merged and those the group takes.
  `--weights-out <file>` writes each merged pass's seconds, the weights a later split takes.
  · {#a-merge-passes-only-what-one-run-would}
  - Implementation: {{shard-merge}}, {{shard-record}}, {{git-head}}, {{verify-run}}, {{verdict-reuse}}, {{held-state}}, {{evidence-store}}
  - Proof: {{temporary-project}}, {{processes}}
- A script a test only loaded, whose functions the test's coverage lists, is kept as the test ran it: its code
  with the body of every outermost function the test never ran left out, where a function counts as run when a
  function the coverage shows ran starts inside it. Its code is its tokens as the language's scanner reads them,
  each with whether a line break comes before it, and the comments a tool reads: one whose text starts with `@`,
  `#`, `!` or `/`, such as `@ts-expect-error`, `#__PURE__`, `# sourceMappingURL`, a license header or a
  triple-slash directive, one starting with a coverage hint (`node:coverage`, `c8`, `istanbul`, `v8`), and in a
  JavaScript file every `/**` comment, whose types a check of JavaScript reads. The pass holds while that code is
  the same, so an edit inside a function the test never ran, or one that only changes another comment or
  whitespace, reruns nothing, and an edit to code it ran, to a string, to the module's top level, or to which
  functions the file has reruns it. A file the test also reads as text is kept whole, comments and all, and so is
  a file another process than the one that loaded the test loaded or ran, such as a child the test starts, whose
  run the test's coverage need not show. A test that reads an unrun function's text, or a comment, through the
  running code, such as `Function.prototype.toString`, is not seen. · {#a-pass-holds-while-the-code-it-ran-holds}
  - Implementation: {{verify-run}}, {{held-state}}, {{ran-code}}, {{function-span}}, {{code-token}}, {{coverage-report}}, {{compiler}}, {{read-recorder}}, {{verdict-reuse}}, {{text-files}}, {{filesystem}}
  - Proof: {{temporary-project}}
- Within one `kit verify`, a kept key's state is read once for each version of its path, however many passes
  plan to hold or keep it, and a script's functions once for each version, however many tests' coverage lists
  it. A version is the path's device, inode, size, and modification and change times, trusted only once it
  changed before the file system's clock last moved past the start of the plan or round reading it, since an
  edit within the same tick can leave all of them the same; a path changed since is read each time, so an edit
  during the run is always seen. The summary counts the states read and those reused. · {#a-state-is-read-once-per-version}
  - Implementation: {{verify-run}}, {{held-state}}, {{filesystem}}
  - Proof: {{temporary-project}}
- A group whose command takes `{tests}` runs a chunk's due tests in one invocation of vitest 1.x, with a fresh
  process per test file and Kit's provider writing each file's result, coverage and executed scripts apart; a
  test's pass is kept under the command as it reads for that file alone. Each test's encoded-path directory
  under `{dir}` may contain several LCOV reports, whose execution evidence is combined only for that test;
  sibling directories and chunk-wide reports grant it no execution credit. A recording is a test's when its process
  learned from the runner's first message naming it among the files that process runs that it runs that test
  alone, or was started by such a process; the runner's own reads, listings and probes are every test's but
  those it made of another test of the invocation, and a file it loaded is each test's that executed it, or every
  test's when none did. A file a process the test's process started loaded or ran is kept whole. A failing test
  fails alone and leaves the others kept; a test whose process ran another test file, whose coverage holds
  another, or whose invocation failed without a test failing or with unhandled errors, runs again alone. Only a
  process a test's process started runs under V8's own coverage, written into that test's directory; the runner
  and its workers do not, since the provider gives each test's own coverage and V8's slows every process it
  covers. The
  provider depends on vitest 1.x's coverage provider interface and worker message; `{test}` serves any
  runner. · {#a-group-runs-its-tests-in-one-runner}
  - Implementation: {{verify-run}}, {{batch-attribution}}, {{coverage-provider}}, {{read-recorder}}
  - Proof: {{temporary-project}}
- A test a `{tests}` group runs may record measures, whole numbers from zero by subject,
  `{<subject>: {<measure>: <number>}}`, as `kitMeasures` on the meta of its vitest file, suite or test task, and
  Kit's coverage provider writes them into the test's own directory under `{dir}`. A test's records are merged,
  and one that is no such mapping, or gives one subject's measure two values, fails the test. Its pass keeps them
  as an output, as it keeps its duration, never as an input its reuse holds, so a reused pass replays them
  exactly. `kit check` turns each subject into proof debt keyed `M:measure:<proof path>:<subject>`, held by the
  baseline and the ceilings as any measured finding, whose entry records them under `measures` in the baseline
  file of the proof's path; a test with no pass leaves its entries as they are. The evidence a check after the
  tests is kept under holds every test's measures, so it runs again when one changes. · {#tests-record-measures}
  - Implementation: {{test-measures}}, {{coverage-provider}}, {{verify-run}}, {{check-run}}, {{verdict-reuse}}, {{invocation-passes}}, {{measures}}, {{ratchet}}, {{finding}}
  - Proof: {{temporary-project}}
- `kit verify` runs its commands within a capacity, the machine's parallelism unless `verify` declares one: a
  whole-tree check or a test its group runs alone takes one of it, and a chunk, up to the group's `chunk` of its due
  tests, 64 unless declared, that its `{tests}` command runs in one invocation over several processes, takes half
  of it, or all of a capacity
  of one, so a chunk starts while another finishes and no more than two run at once. A group's `capacity` bounds
  how many of its commands run at once, such as one for tests that share a browser; a group with `exclusive: true`
  takes all of the capacity, one test at a time unless `chunk` is declared, so nothing else runs beside it. A command starts as soon as it
  fits, in order: a chunk, the checks, then the other chunks, the groups' in turn, each group's due tests taken
  heaviest first by the seconds of their newest kept pass, holding or not, a test with none first and ties in
  discovery order, so the slowest start early and none trails the run; a test run again alone starts
  before them, and a check that `needs` others once each has passed or was reused, and, unless its own pass is
  reused, fails without running when one failed. Each command records into a directory of its own, so its reads
  are attributed as if nothing else ran; a chunk's passes are kept, and shared, once it and the tests it runs
  again alone have ended, whatever else runs, and a failing command loses no other's pass. The output, the summary
  and `--plan` are the same however the commands overlapped. · {#commands-run-within-a-capacity}
  - Implementation: {{verify-run}}, {{command-schedule}}, {{verification-configuration}}, {{config-schema}}, {{default-config}}, {{evidence-store}}, {{verdict-reuse}}, {{processes}}
  - Proof: {{temporary-project}}
- With `share` declared, a pass is shared through `origin`: one ref per runtime and UTC day,
  `<share>/<day>-<runtime>` with the runtime's digest cut to 16 characters, whose tree holds each kept pass at
  `verdicts/<kind>/<key>.json` as the store holds it. Before planning, `kit verify` lists today's and yesterday's
  ref. A check that no pass in the store holds then tries the listed passes of its kind the store lacks, and keeps
  the first that holds, so a pass another clone kept is reused like its own; a pass no check can use is never
  fetched or kept. Planning tries a check's passes newest first and stops at the first that holds. Once each
  chunk's passes are kept it adds to today's ref every pass it kept or reused that the ref lacks, as one commit on
  the tip pushed without force, so a run stopped after a chunk has shared what it kept. A push refused because the tip moved reads the ref again and adds on top, a few times, after a pause that grows with each try and whose length differs from clone to clone; a
  pass already at a path stays. A race still lost after those tries skips only that addition: the next one, and the
  last, after every chunk has ended, add what it missed. No origin, no network or a push refused for another reason
  is said in the output and the run publishes nothing more; a race the last addition lost is said too. Either way the
  run goes on with its own store, so sharing never fails the gate; the summary counts what was read and
  published. A reading removes the clone's copies of every other ref beside the two it reads. `--plan` reads and does not publish, and `--fresh` and `--no-share` neither read nor publish. · {#passes-are-shared-through-refs}
  - Implementation: {{pass-sharing}}, {{shared-passes}}, {{git-refs}}, {{calendar}}, {{verify-run}}, {{evidence-store}}, {{toolchain}}, {{verification-configuration}}, {{stopwatch}}
  - Proof: {{temporary-project}}
- `kit mutate <file>...` tests whether each branch in the named TypeScript source files has observable meaning
  in the app's proofs. For each `if` condition, conditional expression, logical `&&`/`||`, and nullish coalescing
  `??` branch, it selects held passing test verdicts from the evidence store whose recorded branch hits cover that
  line (falling back to tests whose recorded runs executed the file), ordered by distinct branch arms hit on that
  line, then fastest runtime, then fewest branches hit in the file, runs them (stripping Vitest `--coverage.*`
  flags and batching `{tests}` groups with `--bail=1`) while applying one mutation at a time
  and always restoring the original file, stops at the first failing test (`killed`),
  and reports every surviving or uncovered branch. `--dry-run` plans mutants and candidate tests without modifying
  files or running tests; `--json` prints structured results; `--limit <n>` caps mutants per run and
  `--max-tests <k>` caps candidate tests per mutant. Exits 0 when every tested mutant is killed (or on `--dry-run`),
  1 when any mutant survives or is uncovered, and 2 on usage or config error. · {#mutations-prove-branch-meaning}
  - Implementation: {{mutation}}, {{mutation-plan}}, {{mutate-run}}, {{verdict-reuse}}, {{verification-configuration}}, {{kit-configuration}}, {{evidence-store}}, {{processes}}, {{text-files}}, {{toolchain}}, {{stopwatch}}, {{coverage-provider}}
  - Proof: {{temporary-project}}

