import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { topicSpread } from "../../src/core/readings/topic-spread.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const SPEC_FILES: Readonly<Record<string, string>> = {
  "spec/terms.md": [
    "# Terms",
    "- **shared-core** — core reading reused across topics.",
    "  - Role: derived",
    "  - Zone: core",
    "  - From: []",
    "- **clock-port** — substrate adapter reused across topics.",
    "  - Role: adapter",
    "  - Zone: substrate",
    "  - Of: []",
    "- **shell-single** — single-topic shell reading.",
    "  - Role: derived",
    "  - Zone: shell",
    "  - From: []",
    "- **shell-spread** — multi-topic shell reading.",
    "  - Role: derived",
    "  - Zone: shell",
    "  - From: []",
    "- **server-spread** — multi-topic substrate composition.",
    "  - Role: composition",
    "  - Zone: substrate",
    "  - Of: []",
    "",
  ].join("\n"),
  "spec/alpha.md": [
    "# Alpha",
    "Alpha promises.",
    "## Rules",
    "- Alpha claim. · {#alpha-claim}",
    "  - Implementation: {{shared-core}}, {{clock-port}}, {{shell-single}}, {{shell-spread}}, {{server-spread}}",
    "",
  ].join("\n"),
  "spec/beta.md": [
    "# Beta",
    "Beta promises.",
    "## Rules",
    "- Beta claim. · {#beta-claim}",
    "  - Implementation: {{shared-core}}, {{clock-port}}, {{shell-spread}}, {{server-spread}}",
    "- Target claim. · {#target-claim}",
    "  - State: target",
    "  - Implementation: {{shell-single}}",
    "",
  ].join("\n"),
  "src/core/readings/shared-core.ts": "export const sharedCore = (): number => 1;\n",
  "src/substrate/adapters/clock-port.ts": "export const clockPort = (): number => 1;\n",
  "src/shell/readings/shell-single.ts": "export const shellSingle = (): number => 1;\n",
  "src/shell/readings/shell-spread.ts": "export const shellSpread = (): number => 1;\n",
  "src/substrate/compositions/server-spread.ts": "export const serverSpread = (): number => 1;\n",
};

test("non-core readings and compositions serving multiple live topics trigger R4:topic-spread while core, adapters, single-topic, and target claims pass", () => {
  const snap = sourceFixture(SPEC_FILES);
  expect(topicSpread(snap).map((item) => item.debtKey)).toEqual([
    "R4:topic-spread:src/shell/readings/shell-spread.ts",
    "R4:topic-spread:src/substrate/compositions/server-spread.ts",
  ]);
  expect(topicSpread(snap)[0]?.fix).toContain("spec/alpha.md, spec/beta.md");
});

test("gate enforces topic-spread only when cohesion.singleTopic is true and scope-adoption registers single-topic", () => {
  const offSnap = sourceFixture(SPEC_FILES);
  expect(
    gate(offSnap, offSnap.config).findings.filter((f) => f.debtKey.startsWith("R4:topic-spread:")),
  ).toEqual([]);
  const onSnap = sourceFixture(SPEC_FILES, { cohesion: { singleTopic: true } });
  expect(
    gate(onSnap, onSnap.config).findings
      .filter((f) => f.debtKey.startsWith("R4:topic-spread:"))
      .map((f) => f.debtKey),
  ).toEqual([
    "R4:topic-spread:src/shell/readings/shell-spread.ts",
    "R4:topic-spread:src/substrate/compositions/server-spread.ts",
  ]);

  expect(ADOPTABLE_SCOPES).toContain("single-topic");
  expect(scopeOf("R4:topic-spread:src/shell/readings/shell-spread.ts", DEFAULT_CONFIG)).toBe("single-topic");
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("single-topic");
  expect(enforcedScopes({ ...DEFAULT_CONFIG, cohesion: { singleTopic: true } })).toContain("single-topic");

  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { singleTopic: true }\n```"),
  );
  expect(parsed.cohesion?.singleTopic).toBe(true);
  expect(() =>
    configuredKit(
      DEFAULT_CONFIG,
      kitConfig('```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { singleTopic: "all" }\n```'),
    ),
  ).toThrow(/cohesion\.singleTopic/);
});
