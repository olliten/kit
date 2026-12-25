# Changelog

All notable changes to Kit are documented in this file.

## Unreleased

### Added
- **Unified `kit` CLI binary** (`npx kit <command>`): `init`, `check`, `status`, `verify`, `refs`, `generate`, `proof`, `consumers`, and `help` — auto-detecting `kit/config.md` and `kit/debt/legacy` from the working directory.
- **`kit status` / `kit check --summary`:** human- and agent-readable summary table of findings grouped by rule and top offending files.
- **`kit init`:** zero-friction scaffolding for `kit/config.md`, `spec/terms.md`, and `kit/debt/legacy/`.
- **`kit verify` live progress & signal cleanup:** streams progress to stderr during long runs and terminates child process groups cleanly on `SIGINT`/`SIGTERM`.
- **Four zero-magic-number structural cohesion checks** (PR #157):
  - `R4:internal-islands` (`cohesion.internalIslands`, scope `internal-islands`)
  - `R1:pure-helper-in-composition` (under `compositions.mode: strict`, scope `pure-composition-helpers`)
  - `R4:narrow-cohesion` (`cohesion.narrow`, scope `narrow-cohesion`)
  - `R4:topic-spread` (`cohesion.singleTopic`, scope `single-topic`)
- **Documentation overhaul:** developer-first `README.md`, `docs/philosophy.md`, `docs/agent-guide.md`, and complete `docs/reference.md` key coverage.

### Improved
- **Tighter `R4:narrow-cohesion`:** ignores co-imports from proof (`oracle/`) and `*.test.*`/`*.spec.*` files so tests cannot glue unrelated production exports together.
- **Tighter `R4:internal-islands`:** walks direct nested named helpers inside exported functions (closing the closure-hoisting bypass) and flags disconnected multi-function top-level pure helper subsystems (catching embedded engines behind single-export facades with zero magic numbers).
- **Clearer `kit status`:** surfaces a note when tests lack current verification evidence so cold-cache `R4:ungoverned-function` obligations are never mistaken for structural debt.
- **Extraction performance:** skipped redundant TypeScript type lookups in `cohesion-recorder` for single-export/test files and memoized `nativeType` lookups in `native-reading`.
- **Self-governance dogfooding:** enabled Kit's own strict `cohesion` and `compositions` checks in `self-config.md`.
