import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { commentDebt } from "../../src/core/readings/comment-debt.js";
import { paidDebt, ratchetFindings, tightenedBaseline } from "../../src/core/readings/ratchet.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const LEGACY = [
  "#!/usr/bin/env node",
  'const url = "http://example.com // not a comment";',
  "const pattern = /\\/\\/ nor this, /;",
  "const block = `/* nor this */ ${url}`;",
  "// One pass over the steps.",
  "// It sums them.",
  "export const total: number = 1; // cost: 1 ms per step",
  "/** The total. */",
  "export const value: string = block + pattern.source;",
  "",
].join("\n");

const snapshot = sourceFixture({
  "src/main.ts": LEGACY,
  "src/core/readings/answer.ts": "// order: read the steps before the total\nexport const answer: number = 42;\n",
  "src/core/readings/sum.ts": "// Adds the steps.\nexport const sum: number = 1;\n",
  "src/look.css": '/* the brand colour */\n.a { content: "/* not a comment */"; }\n',
  "oracle/topic/claim.test.ts": "// Checks the claim.\nexport {};\n",
});
const debt = commentDebt(snapshot);
const measures = Object.fromEntries(debt.map((f) => [f.debtKey, f.measures]));

test("every source, style and test file is held, placed or legacy, and only the scanner's comments count", () => {
  expect(measures).toEqual({
    "R3:comment-shape:oracle/topic/claim.test.ts": { "comment-lines": 1 },
    "R3:comment-shape:src/core/readings/sum.ts": { "comment-lines": 1 },
    "R3:comment-shape:src/look.css": { "comment-lines": 1 },
    "R3:comment-shape:src/main.ts": { "comment-lines": 3 },
  });
});

test("the gate reports a file's comments as debt, never as a placed violation", () => {
  const found = gate(snapshot, snapshot.config).findings.filter((f) => f.debtKey.startsWith("R3:comment-shape:"));
  expect(found.map((f) => [f.debtKey, f.category])).toEqual(debt.map((f) => [f.debtKey, "legacy-debt"]));
});

const baseline = {
  "R3:comment-shape:oracle/topic/claim.test.ts": { measures: { "comment-lines": 1 } },
  "R3:comment-shape:src/core/readings/sum.ts": { measures: { "comment-lines": 1 } },
  "R3:comment-shape:src/look.css": { measures: { "comment-lines": 1 } },
  "R3:comment-shape:src/main.ts": { measures: { "comment-lines": 5 } },
};

test("recorded comment debt holds, and a file that drained is paid until tightened", () => {
  expect(ratchetFindings(debt, baseline, [], [])).toEqual([]);
  expect(paidDebt(baseline, debt).map((p) => p.debtKey)).toEqual(["R3:comment-shape:src/main.ts"]);
  expect(tightenedBaseline(baseline, debt)["R3:comment-shape:src/main.ts"]).toEqual({
    measures: { "comment-lines": 3 },
  });
});

test("a file with no recorded comment debt starts exact, and recorded debt never grows", () => {
  const withoutStyle = Object.fromEntries(
    Object.entries(baseline).filter(([key]) => key !== "R3:comment-shape:src/look.css"),
  );
  expect(ratchetFindings(debt, withoutStyle, [], []).map((f) => f.debtKey)).toEqual(["R3:comment-shape:src/look.css"]);
  const lower = { ...baseline, "R3:comment-shape:src/main.ts": { measures: { "comment-lines": 2 } } };
  expect(ratchetFindings(debt, lower, [], []).map((f) => f.debtKey)).toEqual(["R3:comment-shape:src/main.ts"]);
});

test("a file outside every code root, the proof root and legacy locations is not held", () => {
  const outside = sourceFixture({ "tools/run.ts": "// Runs it.\nexport {};\n" }, { ...DEFAULT_CONFIG });
  expect(commentDebt(outside)).toEqual([]);
});
