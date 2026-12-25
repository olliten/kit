# Working on Kit

Kit is built in its own structure; its config is `self-config.md`. Work in the two phases of
`docs/philosophy.md`:

1. **Plan.** Edit only the shared files: the topic's claims in `spec/`, the module lines in `spec/terms.md`,
   contract types in `primitives`, and adapter registrations in `self-config.md`.
   When a claim names a module others already name, a claim needing a different part of it gets a new module.
2. **Work.** Write one claim's test file or one term's module per agent, at the paths the plan names.

Reading a module shows the claims it keeps; `npm run refs -- <module>` lists them too. Run `npm run status`
for a readable summary of remaining debt in `self-debt/legacy`.

Before every push, `npm run verify` passes. It runs the typecheck, every test, recording which functions each
runs, and then `npm run check`, reusing each pass whose run read nothing that has changed since. The check's
only baseline, `self-debt/legacy`, holds ratcheted debt that only drains; any other finding is yours to fix.
