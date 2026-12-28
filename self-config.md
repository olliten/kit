# Kit configuration

The Kit app's declarations. Roots are relative to this app, independently of any app's declarations.

```yaml
app: kit
roots:
  src: [oracle/, scripts/, src/]
  spec: spec/
  oracle: oracle/
terms: spec/terms.md
claim-separator: "·"
legacy-areas: []
cohesion:
  importGroups: true
  internalIslands: true
  narrow: true
  singleTopic: true
  readingFanOut: 6
  readingForwarders: true
compositions:
  mode: strict
escapes:
  scope: all
comments:
  platforms: [Node, TypeScript, Vitest, V8, Playwright, Chromium, git]
verify:
  checks:
    - id: typecheck
      command: node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
    - id: check
      command: node scripts/kit-check.mjs --evidence {evidence}
      after: tests
  tests:
    command: node scripts/kit-proof.mjs run --pool=forks --poolOptions.forks.isolate=true {tests} --coverage.enabled --coverage.all=false --coverage.provider=custom --coverage.customProviderModule={provider} --coverage.reporter=lcovonly --coverage.reportOnFailure --coverage.reportsDirectory={dir}
    under: oracle/
exceptions:
  - oracle/code-structure/imports-point-inward.test.ts
  - oracle/code-structure/imports-have-no-cycles.test.ts
  - oracle/kit/source-fixtures-own-their-files.test.ts
  - oracle/code-structure/window-authority-stays-in-shell.test.ts
  - scripts/kit.mts
  - scripts/kit-browser.mts
  - scripts/kit-check.mts
  - scripts/kit-consumers.mts
  - scripts/kit-verify.mts
  - scripts/kit-refs.mts
  - scripts/kit-proof.mts
  - scripts/kit-generate.mts
bootstraps:
  - scripts/kit.mts
  - scripts/kit-check.mts
  - scripts/kit-consumers.mts
  - scripts/kit-verify.mts
  - scripts/kit-refs.mts
  - scripts/kit-generate.mts
stripped:
  - scripts/kit.mts
  - scripts/kit-browser.mts
  - scripts/kit-check.mts
  - scripts/kit-consumers.mts
  - scripts/kit-generate.mts
  - scripts/kit-proof.mts
  - scripts/kit-refs.mts
  - scripts/kit-verify.mts
  - src/core/readings/browser-function-evidence.ts
  - src/core/readings/browser-map.ts
  - src/core/readings/config-values.ts
  - src/core/readings/fact-keys.ts
  - src/substrate/adapters/browser-capture.ts
  - src/substrate/adapters/coverage-provider.mts
  - src/substrate/adapters/processes.ts
  - src/substrate/adapters/read-recorder.mts
  - src/substrate/adapters/source-loader.mts
  - src/substrate/adapters/text-files.ts
  - src/substrate/compositions/browser-proof.ts
  - src/substrate/compositions/configuration-runner.mts
dependency-exclusions:
  - from: src
    to: oracle
    imports: all
    reach: direct
packages:
  - name: vitest
    capabilities: [test-runner]
    entrypointExports: [describe, test, expect, beforeAll, afterAll, afterEach]
  - name: mdast-util-from-markdown
    capabilities: []
  - name: mdast-util-gfm-table
    capabilities: []
  - name: micromark-extension-gfm-table
    capabilities: []
  - name: node:crypto
    capabilities: []
  - name: node:fs
    capabilities: [filesystem]
  - name: node:path
    capabilities: [process-environment]
  - name: node:os
    capabilities: [process-environment]
  - name: typescript
    capabilities: [compiler, filesystem, process-environment]
  - name: js-yaml
    capabilities: []
  - name: node:url
    capabilities: []
  - name: node:v8
    capabilities: []
  - name: node:buffer
    capabilities: []
  - name: playwright-core
    capabilities: [browser-driving]
adapters:
  - module: src/substrate/adapters/browser-capture
    export: browserCapture
    capability: browser-driving
    kind: external
    zones: [substrate]
    contract: {type: BrowserCapture}
  - module: src/substrate/adapters/browser-runtime
    export: browserRuntime
    capability: browser-driving
    kind: external
    zones: [substrate]
    contract: {type: BrowserRuntime}
  - module: src/substrate/adapters/browser-runtime
    export: browserRuntime
    capability: filesystem
    kind: external
    zones: [substrate]
    contract: {type: BrowserRuntime}
  - module: oracle/substrate/adapters/module-doubles
    export: moduleDoubles
    capability: test-runner
    kind: external
    zones: [substrate]
    contract: {type: ModuleDoubles}
    globals: [process]
    packages: [vitest/dist/index.js]
  - module: src/substrate/adapters/proof-runner
    export: proofRunner
    capability: test-runner
    kind: external
    zones: [substrate]
    contract: {type: ProofRunner}
    globals: [process]
    packages: [vitest/node]
  - module: oracle/substrate/adapters/temporary-project
    export: temporaryProjects
    capability: filesystem
    kind: external
    zones: [substrate]
    contract: {type: TemporaryProjects}
  - module: oracle/substrate/adapters/temporary-project
    export: temporaryProjects
    capability: process-environment
    kind: external
    zones: [substrate]
    contract: {type: TemporaryProjects}
  - module: src/substrate/adapters/filesystem
    export: filesystem
    capability: filesystem
    kind: external
    zones: [substrate]
    contract: {type: Filesystem}
  - module: src/substrate/adapters/compiler
    export: compilerWorkspace
    capability: compiler
    kind: external
    zones: [substrate]
    contract: {type: CompilerWorkspace}
    globals: [process]
    packages: [node:module]
  - module: src/substrate/adapters/compiler
    export: compilerWorkspace
    capability: filesystem
    kind: external
    zones: [substrate]
    contract: {type: CompilerWorkspace}
  - module: src/substrate/adapters/compiler
    export: compilerWorkspace
    capability: process-environment
    kind: external
    zones: [substrate]
    contract: {type: CompilerWorkspace}
  - module: src/substrate/adapters/source-loader.mts
    export: sourceLoader
    capability: source-loading
    kind: external
    zones: [substrate]
    globals: [process]
    packages: [vite, vite-node, node:child_process, node:v8]
  - module: src/substrate/adapters/text-files
    export: textFiles
    capability: filesystem
    kind: external
    zones: [substrate]
    contract: {type: TextFiles}
  - module: src/substrate/adapters/processes
    export: processes
    capability: processes
    kind: external
    zones: [substrate]
    contract: {type: Processes}
    globals: [process]
    packages: [node:child_process]
  - module: src/substrate/adapters/git-head
    export: gitHead
    capability: processes
    kind: external
    zones: [substrate]
    contract: {type: GitHead}
    globals: [process]
    packages: [node:child_process]
  - module: src/substrate/adapters/git-refs
    export: gitRefs
    capability: processes
    kind: external
    zones: [substrate]
    contract: {type: GitRefs}
    globals: [process, Buffer]
    packages: [node:child_process]
  - module: src/substrate/adapters/calendar
    export: calendar
    capability: calendar
    kind: external
    zones: [substrate]
    contract: {type: Calendar}
    primitives: [clock]
  - module: src/substrate/adapters/evidence-store
    export: evidenceStore
    capability: filesystem
    kind: external
    zones: [substrate]
    contract: {type: EvidenceStore}
    globals: [process]
    primitives: [clock]
  - module: src/substrate/adapters/evidence-store
    export: evidenceStore
    capability: process-environment
    kind: external
    zones: [substrate]
    contract: {type: EvidenceStore}
  - module: src/substrate/adapters/toolchain
    export: toolchain
    capability: filesystem
    kind: external
    zones: [substrate]
    contract: {type: Toolchain}
    globals: [process]
  - module: src/substrate/adapters/toolchain
    export: toolchain
    capability: compiler
    kind: external
    zones: [substrate]
    contract: {type: Toolchain}
  - module: src/substrate/adapters/read-recorder.mts
    export: readRecorder
    capability: read-recording
    kind: external
    zones: [substrate]
    globals: [process]
    packages: [node:module, node:worker_threads, node:buffer]
  - module: src/substrate/adapters/coverage-provider.mts
    export: coverageProvider
    capability: coverage-reporting
    kind: external
    zones: [substrate]
    packages: ["@vitest/coverage-v8"]
  - module: src/substrate/adapters/terminal-input
    export: terminalInput
    capability: filesystem
    kind: external
    zones: [substrate]
    contract: {type: TerminalInput}
  - module: src/substrate/adapters/stopwatch
    export: stopwatch
    capability: stopwatch
    kind: external
    zones: [substrate]
    contract: {type: Stopwatch}
    globals: [performance]
    primitives: [clock]
```

Filesystem and process-environment are real requirements of the native compiler host. Compiler includes the broader native compiler/host/sys authority, not merely the two methods selected by this adapter. Hashing with `node:crypto` reads nothing, so it is declared pure; TypeScript and the other Node packages are not. The Markdown parser declaration describes its supplied-text default parsing, not immunity from effects in supplied extension callbacks.

The dependency and source-fixture proofs are checked entrypoints, not rule waivers. Their test registration and assertions
use only the declared Vitest exports. The runner is effectful; shared proof modules gain no runner permission.

The launchers in `scripts/` are entrypoints: each loads one Kit composition through the source loader. The
launchers, the loader, the read recorder, the coverage provider and the configuration runner run as their
stripped `.mjs` twins, since an app loads them from `node_modules`, where Node strips no types. YAML parsing, URL conversion and V8 serialization compute
on what they are given, so they are declared pure.

The temporary-project adapter owns temporary directories and writes. Locating the operating system's
temporary directory uses process-environment authority; `node:os` is not declared pure.

The coverage provider runs inside vitest: it extends the installed `@vitest/coverage-v8`, which an app installs
beside Kit, and writes each test file's report apart, so it holds the file system the reports need.

The git-refs adapter runs `git` against `origin` alone, so it holds the processes capability as the processes
adapter does, and the git-head adapter runs it on the clone alone, for the commit a split gate's shards share; the calendar reads the wall clock only to name the day a shared pass is published under.
