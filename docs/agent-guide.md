# Kit Guide for Coding Agents

Drop a link to this file (`node_modules/kit/docs/agent-guide.md`) into your repository's `AGENTS.md` or `CLAUDE.md`.

## Operating contract

1. **Start from `spec/`.** Read the relevant `spec/<topic>.md` and `spec/terms.md` before opening code.
2. **Check blast radius first.** Run `npx kit refs <module-path>` before editing a placed module to see every claim and test that relies on it.
3. **Follow every finding's fix.** Kit findings tell you what broke and how to fix it:
   - Never raise a debt baseline, weaken a rule, disable a check, or weaken `spec/` to make code pass.
   - Never add `// eslint-disable` or `as any` without a registered refinement or reasoned directive.
4. **Place new code cleanly.**
   - `src/<zone>/<layer>/<term>.ts` (`zone`: `core` | `shell` | `substrate`; `layer`: `primitives` | `readings` | `adapters` | `compositions`).
   - One module per file, named for a term in `spec/terms.md`.
   - Keep pure logic out of `compositions` — put derived computations in `readings` and side effects behind registered `adapters`.
   - Keep inputs narrow (avoid god-structs that glue unrelated exports together).
5. **Drain debt and tighten.**
   - Run `npx kit status` to see remaining legacy debt grouped by rule and top offending files.
   - Whenever you pay down recorded legacy debt, run `npx kit check --tighten` and commit the smaller baseline.
   - Only newly enabled scopes are admitted once into `kit/debt/legacy/.scopes` via `--tighten`.
6. **Verify before shipping.** Run `npx kit check` (and `npx kit verify` or the repo's full gate) with zero violations.
