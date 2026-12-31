# Kit

The Kit is built in its own structure and checks itself. It names no app concept: an app's layout lives in
its config, and its debt in its own baseline.

## Reading an app

- A root declaration the checks do not support is an error, never an ignored root; configuration
  accepts only the supported root fields and shapes. `roots.src` accepts one code-root path or a set of
  paths, checked together in one snapshot and graph; extraction, authority, structural checks, references
  and debt accounting cover every selected code root. The spec and proof roots remain single paths. · {#declared-roots-are-checked}
  - Implementation: {{kit-configuration}}, {{config-values}}, {{read-snapshot}}, {{capability-check}}, {{name-check}}, {{comment-check}}, {{module-references}}, {{proof-reach}}, {{placement-of}}, {{term-model}}, {{legacy-size}}, {{ratchet}}, {{measures}}
  - Proof: {{fixture-snapshot}}, {{source-fixture}}

- A configuration declares only the keys Kit reads. An unknown key at any level is an error naming its full
  path, such as `adapters[3].globalz`, and every configuration error, in the YAML, a section or a row, answers
  the command on stderr with exit code 1: never a finding a baseline could hold, never a stack trace. `app`
  names the app in Kit's output. · {#config-keys-are-known}
  - Implementation: {{config-schema}}, {{kit-configuration}}, {{config-values}}, {{legacy-zone-configuration}}, {{read-config}}, {{check-run}}, {{command}}
  - Proof: {{temporary-project}}

- An app's plain-Node script loads the Kit configuration and its test roots through the configuration runner,
  without a build, and reads the values the commands read. The runner also gives the tests `kit verify` would
  find under a set of directories, and the group each test runs in, so a script selecting tests never copies those
  rules. Loading Kit's modules discovers no application, environment or PostCSS configuration.
  · {#apps-load-the-config-from-plain-node}
  - Implementation: {{configuration-runner}}, {{kit-configuration}}, {{test-roots}}, {{test-discovery}}, {{test-groups}}, {{source-loader}}, {{filesystem}}
  - Proof: {{temporary-project}}

- An app switches a rule off only by declaring it, with its reason: under `rules`, the rule's name maps to
  `off` and why, as nonempty text. Only the rules that read what tests ran, `ungoverned-function` and
  `excerpt-cohesion`, may be switched off; another rule's name, another key, or a missing or empty reason is a
  configuration error naming its key. A rule switched off reports no finding and retains its baseline keys;
  the check prints its name and reason so its absence is explicit.
  Either rule may instead be scoped off browser modules, as `browser: off` with a nonempty `reason`: it stays
  engaged for non-browser modules, drops its findings on modules inheriting Window host authority,
  `browser-driving`, or any capability whose registered adapter holds Window authority, retains those modules'
  baseline keys through tightening while draining non-browser debt, and prints its name and reason; mixing `off`
  with `browser` or `reason`, using another `browser` value, or leaving `reason` missing or empty is a
  configuration error naming its key.
  The authority rules `native-authority` and `ambient-global` may instead be scoped to production code, as
  `tests: off` with a nonempty `reason`: the rule then reports nothing on a file Kit reads as a test, one named
  `<name>.test.<extension>`, and everything it did on every other file; a value other than `off`, a
  missing key or reason, or another key is a configuration error naming its key.
  Missing or unqualified execution evidence never pays an existing execution obligation or establishes
  migration progress. Enabled rules assess available evidence without waiting for unrelated tests;
  uncertain cohesion obligations remain until their relevant independent proofs establish the reduction.
  Tightening preserves those uncertain entries and entries of a disabled execution rule.
  · {#a-rule-is-switched-off-by-declaration}
  - Implementation: {{rule-switch}}, {{kit-configuration}}, {{config-schema}}, {{gate}}, {{check-run}}, {{ratchet}}
  - Proof: {{temporary-project}}, {{recorded-functions}}, {{project-snapshot}}, {{recorded-authority}}

- Test discovery includes the configured proof root and only explicitly configured
  `legacy-test-roots`, with no application directory names built in. Each is a relative directory
  without patterns or dot segments; invalid declarations fail instead of dropping proofs. Legacy
  discovery grants no placement or capability permission. · {#proof-discovery-is-configured}
  - Implementation: {{test-roots}}, {{config-values}}

- An app may opt into directory roles with `layout: { legacy: [...], tools?: [...] }`. Source and shared proof code
  belong in its governed code roots, tests in its proof root, and Markdown in its specification root
  rather than code roots. The proof root is one governed code root; the specification root is separate.
  Other Markdown and non-code assets are not specifications merely by existing in the repository.
  Exact relative legacy files or directories retain their misplaced files as location debt; new location
  debt fails the ratchet. Exact relative tool files or directories hold non-test repository tooling and
  configuration outside governed roots and legacy locations without counting as location debt or legacy
  size; tests inside them still fail, and any import from a governed code root into a tool location fails
  as a placed violation. Missing, overlapping or malformed layout locations fail configuration. Neither legacy
  nor tool locations grant module placement, capability or executable-entrypoint permission. Without a layout
  declaration, existing configuration keeps its behavior. · {#directory-roles-are-configured}
  - Implementation: {{layout-check}}, {{kit-configuration}}, {{layout-configuration}}, {{legacy-size}}, {{placement-of}}, {{ratchet}}, {{measures}}, {{read-snapshot}}
  - Proof: {{source-fixture}}

- {{read-snapshot}} reads an app on disk, the tally example with violations planted in a copy, as its files,
  imports, claims, terms and references through {{filesystem}} and {{compiler}}, and the check finds exactly the
  planted findings ({{snapshot}}, {{file}}). · {#read-snapshot-fixture}
  - Implementation: {{dependency-check}}, {{name-check}}, {{comment-check}}, {{module-references}}, {{claim-proof-binder}}
  - Proof: {{authored-example}}, {{binding-findings}}, {{temporary-project}}, {{text-files}}
- The real snapshot reader discovers every case input it is given, and readings over that data run without
  changing it ({{read-snapshot}}). · {#readings-use-data}
  - Proof: {{case-inventory}}, {{source-loader}}, {{capability-app}}, {{temporary-project}}
- A file's compiler facts and a test's reach are stored under a key of what they depend on. A file's facts
  depend on its own content and on the outline of every file its imports reach: its text without the bodies of
  functions whose return type it declares, which no importer can see. A test's reach is keyed the same way on the
  test, and is kept with the digest of each file whose code it followed, one entry per set of digests, and
  reused only while each still has its digest. Each key also holds what Kit takes each file for, and
  the project, which holds the extraction producer and its transitive dependencies rather than unrelated
  checkers or gate policy, the
  compiler, the config without its gate and the app's name, the project's options, every declaration file the program loads, every file declaring
  globals or ambient modules, and the registered adapter modules. What belongs to no one file, such as the config's own errors, is also keyed on
  the text of every compiler config the project reads and the files it compiles. A read reuses every file and test whose key
  still matches and computes the rest, so a change recomputes exactly the files and tests whose key it
  changes, and worktrees of one repository share the store. · {#facts-are-keyed-on-their-inputs}
  - Implementation: {{fact-keys}}, {{file-facts}}, {{project-facts}}, {{read-snapshot}}, {{evidence-store}}, {{root-token}}, {{fact-walk}}, {{compiler}}, {{toolchain}}, {{verdict-reuse}}
  - Proof: {{extraction-proof}}, {{small-app}}, {{temporary-project}}
- A read through the store equals a read without it, as a snapshot and in its findings, after any sequence of
  edits: the compiler's member and union order, which depends on what it checked first, is never kept. `kit
  check --fresh` reads without the store, and an entry the store can't read is computed again. · {#stored-equals-fresh}
  - Implementation: {{project-facts}}, {{read-snapshot}}, {{check-run}}, {{evidence-store}}, {{toolchain}}, {{stopwatch}}
  - Proof: {{extraction-proof}}, {{small-app}}, {{snapshot-comparison}}
- Every run on a machine shares one store, which keeps at most `KIT_STORE_MAX_BYTES`, 2 GiB unless set, by
  evicting its least recently used entries. A run lists, reads and evicts beside others that write: the file an
  entry is written to before it takes its place is never listed, read or evicted, and an entry that moves or goes
  while the store is listed is passed over, so runs sharing a store never fail each other.
  · {#runs-share-one-store}
  - Implementation: {{evidence-store}}
  - Proof: {{temporary-project}}, {{processes}}, {{text-files}}
- A path the config ignores is never listed or read by {{read-snapshot}}, and an import into it is an error,
  never a missing edge. · {#ignored-paths-are-unread}
  - Implementation: {{kit-configuration}}, {{read-snapshot}}, {{ignored-import}}
  - Proof: {{small-app}}, {{temporary-project}}
- `kit refs` lists the claims that name a module, each with its topic and tests; as a read hook it adds that
  list to what an agent sees when it opens the module, and adds nothing for any other file. · {#refs-list-a-modules-claims}
  - Implementation: {{refs-description}}, {{refs-run}}, {{text-files}}, {{source-loader}}, {{terminal-input}}
  - Proof: {{temporary-project}}, {{processes}}
- `kit consumers <app>…` checks each app checkout against this Kit, with the app's own config and baseline, and
  lists per app the findings that would fail it, grouped by check, beside the Kit commit the app pins, or the
  config error when this Kit does not accept the app's config; an app that fails does not fail the run. · {#consumers-show-each-apps-work}
  - Implementation: {{consumer-report}}, {{consumers-run}}, {{processes}}
  - Proof: {{authored-example}}, {{temporary-project}}
- Paths given to `kit check` resolve against the directory it runs in; with none, the Kit checks itself. A
  launcher in `scripts/` hands its command the arguments, working directory and input, and answers the terminal
  with the command's output and exit status. Unless the caller set a heap size, a command runs with a heap of at
  least 4 GB, since a first read of a large app holds the compiler's checked program, near 2 GB for some apps on
  its own. · {#paths-from-the-caller}
  - Implementation: {{check-paths}}, {{config-values}}, {{source-loader}}
  - Proof: {{authored-example}}, {{temporary-project}}, {{processes}}, {{text-files}}, {{module-doubles}}
- The unified `kit` CLI dispatches `check`, `status`, `init`, `verify`, `mutate`, `refs`, `generate`, `proof`, `consumers`,
  and `help` from one binary, auto-defaulting `--root .`, `--config kit/config.md` and `--baseline kit/debt/legacy`
  when run in a directory holding `kit/config.md` and those flags are omitted; `status` runs `check --summary`, and
  unknown commands answer with exit code 2. · {#cli-dispatches-subcommands}
  - Implementation: {{cli-dispatch}}, {{source-loader}}
  - Proof: {{temporary-project}}, {{processes}}
- `kit check --summary` (and `kit status`) prints a readable summary of findings grouped by rule and top offending
  files, exiting 0 without mutating any baseline. · {#status-summarizes-findings}
  - Implementation: {{debt-summary}}, {{check-run}}
  - Proof: {{temporary-project}}
- `kit init` scaffolds `kit/config.md`, `spec/terms.md`, and `kit/debt/legacy/.scopes` in an app without
  overwriting existing files, naming the app from `package.json` when present. · {#init-scaffolds-an-app}
  - Implementation: {{init-scaffold}}, {{init-run}}, {{text-files}}
  - Proof: {{temporary-project}}

## Checking itself

- Source fixtures own separate temporary directories, write supplied relative paths only inside their
  directory with the declared compiler settings and roots, and dispose the directory on return or
  failure. A recorded fixture compiles its files and records only what one recorder reads, so a proof need not
  read a whole snapshot: its checked sources are the code files and the entrypoints, claim proofs among them, its
  directory is gone before it returns, and recorders of the same files share one compilation. A fixture that
  doesn't compile is an error. · {#source-fixtures-own-their-files}
  - Implementation: {{source-fixture}}, {{program-fixture}}, {{fixture-files}}, {{temporary-project}}, {{fact-walk}}, {{read-snapshot}}, {{compiler}}
  - Proof: {{recorded-authority}}, {{recorded-contracts}}, {{recorded-escapes}}, {{recorded-imports}}, {{recorded-terms}}

- Kit's production source is placed and its imports obey the dependency rules; its claims, modules and
  tests bind with no finding, claims that share no code share no module, its placed modules bind to terms without supporting-word terms, its terms
  are defined once, its names and prose use no retired word, and its comments cite nothing, carry no
  debt and each carry a headline, with no comment debt recorded. It dogfoods its own strict cohesion and
  composition rules, with zero placed violations and only ratcheted legacy debt recorded in `self-debt/legacy`.
  These checks use one snapshot of the actual configured repository. · {#kit-checks-itself}
  - Implementation: {{claim-cohesion}}, {{comment-check}}, {{dependency-check}}, {{gate}}, {{kit-configuration}}, {{name-check}}, {{placement-of}}, {{proof-reach}}, {{read-snapshot}}, {{term-model}}
  - Proof: {{binding-findings}}
- Each app under `examples/` is an example Kit governs like any other app: it declares its own `kit/config.md`
  and an empty `kit/debt/legacy.json`, and `kit check` passes on it, so an example can't drift from the rules
  it shows. A deliberate violation lives in the proof that needs it, never in an example. · {#examples-pass-their-check}
  - Implementation: {{check-run}}
  - Proof: {{temporary-project}}, {{authored-example}}, {{processes}}, {{text-files}}, {{verify-run}}

## Measuring

- While the config declares `engines`, Kit measures how the code files under its `root` fall into engines. This is
  a temporary aid for deciding a layout by engine. A claim's topic belongs to the engine `engines.topics` gives it,
  and a topic not listed there is shared. A file a claim names counts that claim for the claim's engine, and a file
  no claim names counts its import neighbours' claims, both ways. A file is in one engine when only one engine's
  claims count for it, and that engine dominates when it holds at least two thirds of them. `kit generate`
  writes `engines.map`, a page listing each engine's files, the files of several engines, and the shared files.
  `kit check` prints three numbers: the share of files in one engine, the share with a dominant engine, and how
  many imports join files whose leading engines differ. The measure never fails a check. It is removed when the
  code moves to engine folders, at about 80% in one engine, or when the maintainer drops it.
  · {#engines-are-measured-until-the-layout-decides}
  - Implementation: {{engine-map}}, {{generate-run}}, {{check-run}}, {{kit-configuration}}, {{config-schema}}, {{proof-reach}}, {{placement-of}}
  - Proof: {{temporary-project}}, {{source-fixture}}, {{fixture-files}}
