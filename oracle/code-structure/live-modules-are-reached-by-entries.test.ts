import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import { entryReach } from "../../src/core/readings/entry-reach.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const baseSpec = {
  "spec/terms.md": [
    "# Terms",
    "- **used** — reached by entry.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: []",
    "- **unused** — never imported by entry.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: []",
    "- **shape** — pure type module.",
    "  - Role: fact",
    "  - Zone: core",
    "  - Of: []",
    "- **planned** — target module.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: []",
    "",
  ].join("\n"),
  "spec/app.md": [
    "# App",
    "App promises.",
    "## Core",
    "- Used works. · {#used-works}",
    "  - Implementation: {{used}}",
    "- Unused works. · {#unused-works}",
    "  - Implementation: {{unused}}",
    "- Shape exists. · {#shape-exists}",
    "  - Implementation: {{shape}}",
    "- Planned works. · {#planned-works}",
    "  - State: target",
    "  - Implementation: {{planned}}",
    "",
  ].join("\n"),
};

function reachFindings(files: Readonly<Record<string, string>>, config: Partial<KitConfig> = {}) {
  const snapshot = sourceFixture({ ...baseSpec, ...files }, config);
  return gate(snapshot, snapshot.config).findings.filter(
    (item) => item.debtKey.startsWith("R1:unreachable-module:") || item.debtKey.startsWith("R1:missing-entry:"),
  );
}

test("config parses exact relative entries and rejects invalid or duplicate paths", () => {
  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots:\n  src: src/\n  spec: spec/\n  oracle: oracle/\nentries:\n  - src/index.ts\n  - src/app.ts\n```\n"),
  );
  expect(parsed.entries).toEqual(["src/app.ts", "src/index.ts"]);
  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots:\n  src: src/\n  spec: spec/\n  oracle: oracle/\nentries:\n  - src/index.ts\n  - src/index.ts\n```\n"),
    ),
  ).toThrow(/must not repeat/);
  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig("```yaml\nroots:\n  src: src/\n  spec: spec/\n  oracle: oracle/\nentries:\n  - src/*\n```\n"),
    ),
  ).toThrow(/exact relative source path/);
});

test("live runtime modules reachable from entries pass while unreachable ones and missing entries fail", () => {
  const files = {
    "src/index.ts": 'import { used } from "./core/readings/used.js";\nexport const out = used();\n',
    "src/core/readings/used.ts": "export function used(): number {\n  return 1;\n}\n",
    "src/core/readings/unused.ts": "export function unused(): number {\n  return 2;\n}\n",
    "src/core/primitives/shape.ts": "export interface Shape {\n  readonly id: string;\n}\n",
    "src/core/readings/planned.ts": "export function planned(): number {\n  return 3;\n}\n",
  };
  const found = reachFindings(files, { entries: ["src/index.ts", "src/missing.ts"] });
  expect(found.map((item) => [item.debtKey, item.category])).toEqual([
    ["R1:missing-entry:src/missing.ts", "placed-violation"],
    ["R1:unreachable-module:src/core/readings/unused.ts", "placed-violation"],
  ]);
  expect(reachFindings(files)).toEqual([]);
});

test("pending claims and proof modules under oracle are exempt from entry reachability", () => {
  const files = {
    "src/index.ts": 'import { used } from "./core/readings/used.js";\nexport const out = used();\n',
    "src/core/readings/used.ts": "export function used(): number {\n  return 1;\n}\n",
    "src/core/readings/unused.ts": "export function unused(): number {\n  return 2;\n}\n",
    "oracle/core/readings/helper.ts": "export function helper(): number {\n  return 0;\n}\n",
  };
  const snapshot = sourceFixture(
    { ...baseSpec, ...files },
    {
      srcRoot: ["oracle", "src"],
      entries: ["src/index.ts"],
      pending: [{ claim: "spec/app.md:unused-works", reason: "awaiting wiring" }],
    },
  );
  expect(entryReach(snapshot)).toEqual([]);
});
