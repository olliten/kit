# Kit

**Architecture as a check, for codebases that agents write.**

Kit enforces structural boundaries, capability authority, module cohesion, and spec-to-test traceability on TypeScript codebases — failing any change that starts architectural drift before it merges.

```text
$ npx kit check
R1:pure-helper-in-composition:src/shell/compositions/app-state.ts:closePalette:
  closePalette is pure inside a composition: move it to a core or shell reading.
R4:narrow-cohesion:src/shell/readings/client-input.ts:DRAG_EVENTS:
  Exports {DRAG_EVENTS, ...} connect only through a bootstrap/entry import or disjoint fields
  of a shared type: split the module and narrow its input types.
```

## Quickstart

### 1. Install

```sh
npm install -D github:olliten/kit#<commit-sha>
```

### 2. Initialize

```sh
npx kit init
```

This creates `kit/config.md`, `spec/terms.md`, and `kit/debt/legacy/` without touching existing code. Existing files are tracked as legacy debt that can only shrink.

### 3. Record baseline & check

```sh
npx kit check --tighten   # record existing debt once
npx kit status            # readable debt summary by rule and file
npx kit check             # gate every PR / commit (fails on new drift or unpaid tightened debt)
npx kit verify            # run tests + record function-level proof coverage
```

## How a Kit codebase is shaped

```text
spec/
  terms.md                           one definition per domain word & placed module
  <topic>.md                         product promises (claims) naming implementing modules
src/
  core/      {primitives, readings, adapters, compositions}/<term>.ts   pure decisions
  shell/     {primitives, readings, adapters, compositions}/<term>.ts   UI & DOM/Window
  substrate/ {primitives, readings, adapters, compositions}/<term>.ts   I/O & transport
oracle/
  <topic>/<claim-anchor>.test.ts     one proof file per claim
kit/
  config.md                          app declarations (roots, adapters, rules, verify)
  debt/legacy/                       drain-only baseline, one file per offending path
```

```text
  spec/<topic>.md ──names──▶ src/<zone>/<layer>/<term>.ts ◀──proves── oracle/<topic>/<anchor>.test.ts
         │                               │
         └────────── defines ────────────▼
                                   spec/terms.md
```

- **Zones** control effects: `core` has no effects, `shell` owns UI/Window authority, `substrate` owns I/O. Imports point inward to `core`.
- **Layers** control structure: `primitives` (types/constants) ← `readings` (pure derived facts) ← `adapters` (one external capability behind a contract) ← `compositions` (wiring effects together).

## Four design pillars

- **Headlessness:** Every product decision lives in pure `core/` and is proved in plain Node — no browser, database, or server boot required. Browser tests cover only the thin `shell/`.
- **Modularity:** One concept, one term, one file. Zero-magic-number cohesion rules (`importGroups`, `internalIslands`, `narrow`, `singleTopic`) and `compositions: {mode: strict}` prevent god-structs and megafiles structurally, without arbitrary LOC caps.
- **State machines:** Interactions, modals, focus, and async workflows are modeled as pure state transitions in `core/` (current state + event → next state + effect description). `shell/` renders state and dispatches events; `substrate/` executes effects.
- **Spec tables:** Rules and mappings can be written directly as Markdown tables in `spec/<topic>.md` — either one claim per row, or a claim holding a data table that `npx kit generate` compiles into a typed `as const` module, keeping spec and code byte-identical.

```markdown
- Each command has one shortcut key. · {#command-keys}

  | Command | Key |
  | --- | --- |
  | Open | `o` |
  | Close | `c` |

  - Implementation: {{command-keys}}
```

## Rules at a glance

| Family | What Kit enforces |
|---|---|
| **R1 · Placement & Authority** | Only registered adapters create authority or construct contract values. Core and readings take data or registered contracts, never arbitrary callbacks. Under `compositions: {mode: strict}`, compositions stay flat, effectful, and free of pure helper functions. |
| **R2 · Dependencies** | Layer order (`primitives ← readings ← compositions`, `adapters → primitives`), inward zone direction, no cycles, no forwarder-only barrel files. |
| **R3 · Language & Comments** | Every placed module maps to one term in `spec/terms.md`. Comments explain *why*, never *what* (`cost:`, `platform:`, `order:`, `workaround:` or reasoned directives). Optional `limits.functionLines`. |
| **R4 · Cohesion & Proof** | Every claim has a proof reaching its named modules; every placed module is named by a claim; claims sharing no code share no module. Optional zero-magic-number cohesion rules: `importGroups`, `internalIslands`, `narrow`, `singleTopic`. With `kit verify`, every named function is run by an independent proof. |
| **Convergence (Ratchet)** | Legacy code and newly adopted rule scopes live in `kit/debt/legacy/` and may only shrink. Paying debt requires `kit check --tighten` so baselines never go stale. |

## CLI commands

| Command | What it does |
|---|---|
| `npx kit init` | Scaffolds `kit/config.md`, `spec/terms.md`, and `kit/debt/legacy/` in an app |
| `npx kit check` | Runs all structural checks against the baseline (`--tighten`, `--report`, `--fresh`) |
| `npx kit status` | Prints a human- and agent-readable summary of findings grouped by rule and top files |
| `npx kit verify` | Runs configured checks and tests with read-observation caching and coverage capture |
| `npx kit refs <path>` | Lists every spec claim and test file that names a module (also supports Claude/agent read hooks via `--hook`) |
| `npx kit generate` | Renders claim-table modules (`generated`) and stripped `.mjs` twins (`stripped`) |
| `npx kit consumers <dir>...` | Checks downstream app checkouts against a local Kit build |

All commands auto-detect `kit/config.md` and `kit/debt/legacy` from the current directory (override with `--root`, `--config`, `--baseline`).

## Documentation

- **Why Kit exists & agent workflow:** [`docs/philosophy.md`](docs/philosophy.md)
- **Full configuration & feature reference:** [`docs/reference.md`](docs/reference.md)
- **Agent instructions (copy/link into your repo):** [`docs/agent-guide.md`](docs/agent-guide.md)
- **Language-independent method:** [`docs/method.md`](docs/method.md)
- **Design decisions:** [`docs/decisions.md`](docs/decisions.md)
- **Executable spec & examples:** [`spec/`](spec/) · [`examples/`](examples/)

## Developing Kit

Kit is built in its own structure (`self-config.md`) and governs itself on every change:

```sh
npm run typecheck   # TypeScript check
npm run verify      # all oracle proofs + coverage capture + self-check
npm run check       # structural self-check against self-debt/legacy
```

Optional browser-runtime proofs use Chromium via `playwright-core`: install explicitly with `npm exec -- playwright-core install chromium` (or set `PLAYWRIGHT_BROWSERS_PATH`). Ordinary CLI commands do not load a browser.
