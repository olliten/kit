# Philosophy & Workflow

## Why Kit exists

Most conventions in a codebase exist so a person can read it. Agents don't read that way: an agent starts each task with no memory of the codebase and finds code by searching. What agents tell each other isn't in the repo for the next one.

Agents drift in a specific way. An agent solves the task in front of it. It doesn't know the codebase has a word for the thing, so it adds a second word. It doesn't know a function already does this, so it adds a wrapper. Each choice is defensible alone. Together they are two names for one concept, two paths to one effect, and indirection nobody designed. The next agent reads that and understands less. With several agents at once, this compounds.

A document doesn't prevent it: the first app Kit was written for had the architecture in its instructions, and its agents drifted anyway. A check prevents it, if it runs on every change and fails the one that starts the drift. That is Kit. A person decides what the product promises and what the words mean, in the spec. Agents write the code. The check keeps the two consistent.

The same structure is what lets agents work in parallel. One module per file and one test file per claim mean two tasks on different claims edit different files. Effects behind adapters mean a module's imports and the contract types it takes show every effect it can cause, so an agent can change one module knowing what else it can affect. And a headless core means most tests run in a plain process, so every agent's change goes through the gate without waiting on the others.

## Humans and agents

| What a developer does | A person | An agent | So Kit makes the codebase | What that costs |
|---|---|---|---|---|
| **Reads** code | Opens a file and scrolls. Prefers a feature on one screen | Starts with no memory. Searches, opens the few files the task needs, ignores the rest | One module per file, hundreds of files | A person reads this codebase worse than a conventional one |
| **Places** a module | Picks the folder it belongs to. A shared module belongs to several, so it ends up in `utils/`, and the tree stops meaning anything | Picks the folder that looks right for this task. Another agent, another task, picks another | The path answers one question only, what the module may do: `src/<zone>/<layer>/<name>.ts`. Twelve folders, the same in every app | The tree says nothing about features |
| **Groups** modules into a feature | The folder tree, decided once, reorganised at great cost | Nothing. It sees files, not features | A topic states one feature's claims, and each claim names the modules it depends on, from any zone | Regrouping is a spec edit, which a person ratifies |
| **Finds** where things live | Browses the tree | Searches a name | The path follows from the role; `kit refs` lists the claims a module keeps | Names must be true, or search finds nothing |
| **Remembers** the design | In their head since last month; docs are a reminder | Nothing between sessions. A doc not read this time doesn't exist | Everything that matters is in the repo, in a form the check reads: topics, terms, claims | The spec is the design. Cut it badly and the check enforces that |
| **Decides** a change | Sees the whole; bends a rule when it makes sense | Sees the task; can't tell deliberate structure from accident | Decisions live in a core with no effects, where a check can see them. Rules are absolute | No exceptions; changing a rule means changing Kit |
| **Proves** a change works | Runs the suite before pushing; tolerates a slow one | Runs it on every change, many times an hour. How long the suite takes sets how fast everything merges | Decisions in a headless core, so most tests run in a plain process. The browser covers only the shell | Browser and transport are still proved, separately and less often |
| **Reviews** work | Reads the diff | Writes faster than anyone can read | The person reviews the spec: promises and words. The check reviews the code | Quality below the claim goes unreviewed |
| **Works alongside** others | A few people, who share a running picture of the code | Many at once, each with its own picture; a conflict is a failed merge | Two tasks on different claims edit different files | Real only once the check runs in CI |
| **Lives with** the codebase | It degrades slowly, and someone refactors | It degrades at the rate it's changed, and no agent is in a position to see that | A change that would degrade it fails | A rule an agent can't satisfy stops it until a person rules |

## Working in two phases

**Phase 1, the plan, is serial and a person reviews it.** It edits only the shared files:

- the topic (`spec/<topic>.md`): the claims, and the modules each claim names;
- `spec/terms.md`: a line for each new module, with its role and zone;
- contract types in `primitives`, so a test and a module can be written against the same signatures;
- adapter registrations in `kit/config.md`, since which effects exist is a design decision.

The reviewer also judges granularity. When a claim names a module that other claims already name, ask whether it needs the same code or a different part of it; a different part is a new module, planned now. `kit refs <path>` shows which claims a module already keeps.

**Phase 2, the work, is parallel.** Each agent writes one claim's test file or one term's module. Paths follow from the plan: `oracle/<topic>/<anchor>.test.ts` and `src/<zone>/<layer>/<term>.ts`. Two agents never edit the same file. A phase-2 change that needs to edit a shared file means the plan was incomplete: it goes back to phase 1.

### Example: adding a feature

Suppose an agent gets the task *decline a whole article with one reason*:

1. **Plan.** Add one claim to `spec/review-an-article.md`:
   ```markdown
   - A decline cannot be saved without a reason in the reviewer's own words. · {#decline-needs-reason}
     - Implementation: {{decline}}, {{surface}}
     - Proof: {{decline-cases}}
   ```
   Add a term line for each new module in `spec/terms.md`. A person reviews this diff: it is the design.
2. **Work, in parallel.** One agent writes `oracle/review-an-article/decline-needs-reason.test.ts` (the definition of done). Another writes `src/core/compositions/decline.ts`. Because `core` has no effects, the test runs without a browser.
3. **Gate.** `npx kit check` exits 0 and `npx kit verify` passes.
