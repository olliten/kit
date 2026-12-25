import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { readingFanout } from "../../src/core/readings/reading-fanout.js";
import { ADOPTABLE_SCOPES, enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const FIXTURE: Readonly<Record<string, string>> = {
  "src/core/primitives/types.ts": "export interface Tag { readonly id: string }\nexport const ZERO = 0;\n",
  "src/core/readings/a.ts": "export const a = (): number => 1;\n",
  "src/core/readings/b.ts": "export const b = (): number => 2;\n",
  "src/core/readings/c.ts": "export const c = (): number => 3;\n",
  "src/core/readings/within.ts": [
    'import type { Tag } from "../primitives/types.js";',
    'import { ZERO } from "../primitives/types.js";',
    'import { a } from "./a.js";',
    'import { b } from "./b.js";',
    'import type { c as C } from "./c.js";',
    "export const within = (tag: Tag, _ref?: typeof C): number => ZERO + a() + b() + tag.id.length;",
    "",
  ].join("\n"),
  "src/core/readings/over.ts": [
    'import { a } from "./a.js";',
    'import { b } from "./b.js";',
    'import { c } from "./c.js";',
    "export const over = (): number => a() + b() + c();",
    "",
  ].join("\n"),
  "src/core/compositions/wire.ts": [
    'import { a } from "../readings/a.js";',
    'import { b } from "../readings/b.js";',
    'import { c } from "../readings/c.js";',
    "export const wire = (): number => a() + b() + c();",
    "",
  ].join("\n"),
};

test("placed readings exceeding cohesion.readingFanOut trigger R4:reading-fanout while primitives, type-only imports, and compositions pass", () => {
  const snap = sourceFixture(FIXTURE, { cohesion: { readingFanOut: 2 } });
  const findings = readingFanout(snap);
  expect(findings.map((item) => item.debtKey)).toEqual(["R4:reading-fanout:src/core/readings/over.ts"]);
  expect(findings[0]?.fix).toContain("3 non-primitive runtime modules");
  expect(findings[0]?.fix).toContain("over the limit of 2");
});

test("gate enforces reading-fanout only when cohesion.readingFanout is configured, validates whole numbers > 0, and registers reading-fanout scope", () => {
  const offSnap = sourceFixture(FIXTURE);
  expect(readingFanout(offSnap)).toEqual([]);
  expect(
    gate(offSnap, offSnap.config).findings.filter((f) => f.debtKey.startsWith("R4:reading-fanout:")),
  ).toEqual([]);

  const onSnap = sourceFixture(FIXTURE, { cohesion: { readingFanOut: 2 } });
  expect(
    gate(onSnap, onSnap.config).findings
      .filter((f) => f.debtKey.startsWith("R4:reading-fanout:"))
      .map((f) => f.debtKey),
  ).toEqual(["R4:reading-fanout:src/core/readings/over.ts"]);

  expect(ADOPTABLE_SCOPES).toContain("reading-fanout");
  expect(scopeOf("R4:reading-fanout:src/core/readings/over.ts", DEFAULT_CONFIG)).toBe("reading-fanout");
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("reading-fanout");
  expect(enforcedScopes({ ...DEFAULT_CONFIG, cohesion: { readingFanOut: 6 } })).toContain("reading-fanout");

  const parsed = configuredKit(
    DEFAULT_CONFIG,
    kitConfig("```yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { readingFanOut: 6 }\n```"),
  );
  expect(parsed.cohesion?.readingFanOut).toBe(6);

  for (const invalid of ["0", "-2", "1.5", '"6"', "true"]) {
    expect(() =>
      configuredKit(
        DEFAULT_CONFIG,
        kitConfig(`\`\`\`yaml\nroots: { src: src, spec: spec, oracle: oracle }\ncohesion: { readingFanOut: ${invalid} }\n\`\`\``),
      ),
    ).toThrow(/cohesion\.readingFanOut/);
  }
});
