# Language

Every word the code and the spec use for a module is a term, defined once in the terms file with its role
and zone. Topics and claims refer to terms as `{{term}}` and to topics as `[[topic]]`. A comment never
describes behaviour; it carries one checked headline.

## Terms

- A term is defined once; case and repeated spaces don't make a second definition, and punctuation does. · {#terms-are-defined-once}
  - Implementation: {{name-check}}, {{term-inventory}}, {{term}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}

- Each list in the terms file is in alphabetical order, so agents adding different terms edit different
  lines. · {#terms-are-alphabetical}
  - Implementation: {{term-inventory}}, {{term-order}}, {{finding}}
  - Proof: {{fixture-snapshot}}

- An app without its configured terms file has a finding naming that file; an empty terms file is enough. · {#terms-file-is-required}
  - Implementation: {{term-model}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}

- A retired word in a name, an exported symbol, spec prose or a placed file's comment is a finding whose fix
  names the term that replaced it. An inflection the configured plurals make, such as `suggestions`, is a use of the
  retired word itself. It is debt keyed by its path and the word, so a word retired from a term is
  adopted once with the uses it has, as its own scope, `retired-word:<word>`, and then only drains: a new use is
  refused. · {#retired-words-are-findings}
  - Implementation: {{name-check}}, {{gate}}, {{scope-adoption}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}

## Modules

- A module's whole name is a term with its role and zone; known words inside the name don't declare a
  missing term, and a declared plural applies to the whole name. · {#modules-are-whole-terms}
  - Implementation: {{term-model}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}

- A placed module and its term bind both ways, and the term's From and Of name the module's actual direct
  owners; a supporting type or a selected field creates no other module, and a term grants no authority. · {#modules-bind-to-terms}
  - Implementation: {{term-model}}, {{exported-symbol}}, {{term-recorder}}, {{term-inventory}}, {{import-recorder}}, {{authority-recorder}},
    {{fact-walk}}, {{behaviour-reading}}, {{contract-reading}}, {{native-reading}}, {{compiler}}, {{capability-check}}
  - Proof: {{fixture-snapshot}}, {{recorded-terms}}, {{recorded-imports}}, {{recorded-authority}}, {{project-snapshot}}, {{processes}}

- A supporting exported type needs no term for its ordinary words, and a retired word in it is still a
  finding. · {#supporting-symbols-need-no-terms}
  - Implementation: {{name-check}}, {{exported-symbol}}, {{term-model}}, {{read-snapshot}}, {{kit-configuration}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}

- A placed module is named for what it exports: at least one name it declares and exports, a value or a type,
  holds the words of the file's name, in order and whole, case aside, or a declared plural of them. A family with
  no head exports its concept under the file's name, as `dueCodec` holds `encode` and `decode`. A re-export
  never counts. A module that misses is debt keyed by its path, `R3:export-name`, so a new or renamed module
  must comply and an existing miss only drains. · {#a-module-is-named-for-an-export}
  - Implementation: {{export-name-check}}, {{gate}}, {{scope-adoption}}, {{finding}}, {{placement-of}}, {{compiler}}
  - Proof: {{source-fixture}}, {{fixture-files}}, {{temporary-project}}

- Kit reports which own exported runtime values of a placed reading or composition go together by the modules
  that reach them at runtime — through named imports, namespace-object property uses, or `import * as` member
  accesses, including same-file declarations exposed through a pure namespace object literal: two exports are
  joined when one importer reaches both, when both access a common field of a shared project-defined type, or
  when both reference a type declared in the same module (or an external project type with no recorded field
  accesses) that at least one export accepts as a parameter; return-only output envelopes do not join disjoint
  groups. When shared hub exports imported by multiple modules are the only bridge between two or more
  substantial exclusive importer groups (each holding three or more exports imported by a single module), Kit
  separates those exclusive groups from the shared hub. A module with two or more substantial groups, each
  holding three or more exports or imported by two or more modules, is reported with its groups; an export
  nobody imports is in no group. By default the report never fails a check and records no debt; when the config
  declares `cohesion: {importGroups: true}`, each group of a split module is a ratcheted obligation keyed by
  its module and first export (`R4:import-groups`), adopted once under `import-groups`.
  · {#exports-group-by-their-importers}
  - Implementation: {{export-groups}}, {{cohesion-reach}}, {{gate}}, {{kit-configuration}}, {{config-schema}}, {{scope-adoption}}, {{check-run}}, {{placement-of}}, {{compiler}}
  - Proof: {{source-fixture}}, {{fixture-files}}, {{temporary-project}}

## References

- `[[topic]]` and `{{term}}` each resolve to exactly one target in their own namespace; a missing or
  ambiguous target is a finding, and code, inline code and escaped examples are not references
  ({{semantic-references}}, {{reference}}, {{topic}}). · {#references-resolve}
  - Implementation: {{term-inventory}}, {{claim-inventory}}, {{module-references}}, {{claim-proof-binder}}, {{dependency-check}}, {{finding}},
    {{placement-of}}
  - Proof: {{binding-findings}}
- Claims in several topics may name one module, and regrouping topics changes no import permission or
  source binding. · {#topics-share-modules}
  - Implementation: {{capability-check}}, {{semantic-references}}, {{term-inventory}}, {{term-model}}, {{module-references}}, {{claim-proof-binder}}
  - Proof: {{fixture-snapshot}}, {{binding-findings}}

## Comments

- A comment cites nothing: a claim anchor, a topic or term link, a Markdown file or a module identity in a
  placed module's or a proof's comment is a finding whose fix says what to delete, since the spec alone
  describes behaviour and the spec names the code, never the reverse. · {#comments-cite-nothing}
  - Implementation: {{comment-check}}, {{comment}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}

- A comment is one line of at most 100 characters that starts with exactly one headline: `cost:` with a number
  and a unit, `platform:` naming an entry of the config's `comments.platforms`, `order:` as "… before …", or
  `workaround:` with an issue URL. Any other comment, a block, a JSDoc, a run of line comments on adjacent lines,
  a CSS comment or one without a headline, is a finding whose fix names the four headlines and says that
  behaviour belongs in the spec and reasons in tests or commit messages. · {#comments-have-a-headline}
  - Implementation: {{comment-shape}}, {{comment-debt}}, {{comment}}, {{kit-configuration}}, {{finding}}
  - Proof: {{fixture-snapshot}}

- A tool directive, `biome-ignore`, `@ts-expect-error` or `eslint-disable`, is a comment when it gives a
  nonempty reason; `@ts-ignore` is refused whatever its reason. A JSDoc is never one, in a JavaScript file
  either: JavaScript that needs types is generated from TypeScript. · {#directives-give-a-reason}
  - Implementation: {{comment-shape}}, {{comment-debt}}, {{comment}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}

- Every source, style and test file under a code root, the proof root or a legacy location is held, placed or
  legacy. Comments are the language scanner's, so text in a string, a template or a regular expression is never
  one, and a shebang is not one. A file's comments that break the shape are one finding keyed by its path,
  measuring their lines as `comment-lines`: existing debt that only drains, and a file that has none starts
  exact. · {#comment-debt-only-drains}
  - Implementation: {{comment-debt}}, {{comment-shape}}, {{read-snapshot}}, {{compiler}}, {{comment}}, {{gate}}, {{ratchet}}, {{measures}}
  - Proof: {{source-fixture}}, {{fixture-files}}, {{temporary-project}}

- A debt marker in a comment, as a whole word in capitals, is a finding whose fix moves it to a debt list. · {#comments-carry-no-debt}
  - Implementation: {{comment-check}}, {{finding}}, {{placement-of}}
  - Proof: {{fixture-snapshot}}
