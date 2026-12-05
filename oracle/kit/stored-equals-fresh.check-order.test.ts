import { afterEach, describe, expect, test } from "vitest";
import type { Snapshot } from "../../src/core/primitives/snapshot.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { type SmallApp, smallApp } from "../substrate/compositions/extraction-proof.js";

// The compiler widens a union of object literals by giving a literal that lacks a property an optional
// `undefined` one, and keeps that property for the whole program by name, declared by whichever literal it
// widened first. A test's reach must not depend on that: whatever the checker checked first, a module the test
// never uses is never reached, and a read through the store equals a read without it.

const apps: SmallApp[] = [];
afterEach(() => {
  for (const app of apps.splice(0)) app.dispose();
});
const open = (files: Readonly<Record<string, string>>): SmallApp => {
  const app = smallApp(files);
  apps.push(app);
  return app;
};

// A module nothing imports, whose own union of literals lacks `cursor` in one part.
const FAR = [
  "export const state = { at: 0 };",
  "export function far(): number {",
  "  const memo = state.at === 0 ? {} : { cursor: state.at };",
  "  return Object.keys(memo).length;",
  "}",
  "",
].join("\n");
const FAR_EDITED = FAR.replace("{ at: 0 }", "{ at: 1 }");

// The test's module, whose union of literals also lacks `cursor` in one part, read in three ways.
const SHAPES: Readonly<Record<string, string>> = {
  "a property read": "return open(on).cursor;",
  "a destructuring": "const { cursor } = open(on);\n  return cursor;",
  "an optional chain": "return open(on)?.cursor;",
};
const near = (body: string): string =>
  [
    "function open(on: boolean) {",
    "  return on ? { rows: 1 } : { rows: 2, cursor: 3 };",
    "}",
    "export function pick(on: boolean): number | undefined {",
    `  ${body}`,
    "}",
    "",
  ].join("\n");

const NEAR = "src/core/readings/a-near.ts";
const TEST_FILE = "oracle/near/near-picks.test.ts";
const testOf = (on: boolean): string => `import { pick } from "../../src/core/readings/a-near.js";\nexport const picked = pick(${on});\n`;

// An app holding the two modules and the test. The compiler checks files in their order, so an unrelated module
// named `0-far.ts` is checked before the test's module and one named `z-far.ts` after it.
const project = (body: string, far: string): Record<string, string> => ({
  "tsconfig.json":
    '{"compilerOptions":{"target":"ES2022","module":"NodeNext","moduleResolution":"NodeNext","lib":["ES2022"],"strict":true,"noEmit":true,"skipLibCheck":true},"include":["src/**/*.ts","oracle/**/*.ts"]}',
  [NEAR]: near(body),
  [far]: FAR,
  [TEST_FILE]: testOf(true),
  "spec/terms.md": "# Terms\n\n- **a-near** — picks a cursor.\n- **z-far** — counts a memo.\n",
  "spec/near.md": "# Near\n\nNear.\n\n## Picking\n\n- A pick reads a cursor ({{a-near}}). · {#near-picks}\n",
});
const FAR_FIRST = "src/core/readings/0-far.ts";
const FAR_LAST = "src/core/readings/z-far.ts";

const proofOf = (snapshot: Snapshot) =>
  (snapshot.compiler?.projects ?? []).flatMap((project) => project.proofs ?? []).find((proof) => proof.file === TEST_FILE);

describe("a test's reach is the same whatever the checker checked first", () => {
  for (const [shape, body] of Object.entries(SHAPES)) {
    test(`through ${shape}, a module checked before the test's own adds nothing to its reach`, () => {
      const first = proofOf(open(project(body, FAR_FIRST)).fresh());
      const last = proofOf(open(project(body, FAR_LAST)).fresh());
      expect(last?.reached).toEqual([TEST_FILE, NEAR]);
      expect(first?.reached).not.toContain(FAR_FIRST);
      expect(first?.uses?.filter((use) => use.to === FAR_FIRST)).toEqual([]);
      expect(first).toEqual(last);
    });

    test(`through ${shape}, a stored read that checks only an edited unrelated module and the test equals a fresh read`, () => {
      // A fresh read checks the test's module before the unrelated one. The stored read reuses the test's module
      // and checks the edited unrelated module before it computes the edited test's reach.
      const read = open(project(body, FAR_LAST));
      read.stored();
      read.put(FAR_LAST, FAR_EDITED);
      read.put(TEST_FILE, testOf(false));
      const { snapshot, receipt } = read.stored();
      const fresh = read.fresh();
      expect(receipt.files.reused).toBeGreaterThan(0);
      expect(proofOf(fresh)?.reached).toEqual([TEST_FILE, NEAR]);
      expect(proofOf(snapshot)?.reached).not.toContain(FAR_LAST);
      expect(proofOf(snapshot)).toEqual(proofOf(fresh));
      expect(snapshot).toEqual(fresh);
    });
  }
});

test("after an edit to an unrelated module and the test, kit check finds what kit check --fresh finds", async () => {
  const app = open(project(SHAPES["a property read"] ?? "", FAR_LAST));
  app.put("kit/config.md", "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nterms: spec/terms.md\nignore: evidence/\n```\n");
  app.put("kit/legacy.json", "{}\n");
  const engineRoot = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
  const check = async (...flags: string[]) => {
    const result = await runCheck({
      engineRoot,
      args: ["--root", app.root, "--config", `${app.root}/kit/config.md`, "--baseline", `${app.root}/kit/legacy.json`, "--report", ...flags],
      cwd: app.root,
    });
    const report: { findings: unknown; receipt: { files: { reused: number; computed: number } } } = JSON.parse(result.stdout);
    return report;
  };
  await check();
  app.put(FAR_LAST, FAR_EDITED);
  app.put(TEST_FILE, testOf(false));
  const stored = await check();
  const fresh = await check("--fresh");
  expect(stored.receipt.files.reused).toBeGreaterThan(0);
  expect(fresh.receipt.files.reused).toBe(0);
  expect(stored.findings).toEqual(fresh.findings);
});
