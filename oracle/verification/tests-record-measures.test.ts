import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";
import { invocationIdentity, invocationPasses, invocationText } from "../../src/core/readings/invocation-passes.js";
import { measuresOf, recordedEntry } from "../../src/core/readings/measures.js";
import { type GateFinding, paidDebt, ratchetFindings, tightenedBaseline } from "../../src/core/readings/ratchet.js";
import { measureFindings, measureKeyPrefix, testMeasures } from "../../src/core/readings/test-measures.js";
import { verdictOf } from "../../src/core/readings/verdict-reuse.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { runVerify } from "../../src/substrate/compositions/verify-run.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

const COMMAND = "node node_modules/vitest/vitest.mjs run --pool=forks --poolOptions.forks.isolate=true {tests} " +
  "--coverage.enabled --coverage.all=false --coverage.provider=custom --coverage.customProviderModule={provider} " +
  "--coverage.reporter=lcovonly --coverage.reportOnFailure --coverage.reportsDirectory={dir}";
const config = (ceilings = "") =>
  "```yaml\nroots: {src: src/, spec: spec/, oracle: tests/}\nterms: spec/terms.md\n" + ceilings +
  `verify:\n  checks: []\n  tests:\n    command: ${COMMAND}\n    under: tests/\n\`\`\`\n`;
// A test recording through its own task, and one through its file's, as a headless proof records per action.
const own = (ops: number) =>
  'import { expect, test } from "vitest";\n' +
  `test("a", ({ task }) => { Object.assign(task.meta, { kitMeasures: { "cart.add": { opsH: ${ops}, copies: 0 } } }); expect(1).toBe(1); });\n`;
const filed = 'import { test } from "vitest";\n' +
  'test("b", ({ task }) => { Object.assign(task.file?.meta ?? {}, { kitMeasures: { "cart.remove": { opsH: 3 } } }); });\n' +
  'test("b again", ({ task }) => { Object.assign(task.meta, { kitMeasures: { "cart.remove": { "growth‰": 1000 } } }); });\n';

function app() {
  const project = temporaryProjects.open("kit-measures-");
  projects.push(project);
  project.link(fileURLToPath(new URL("../../node_modules", import.meta.url)), "node_modules");
  project.write({
    ".git/HEAD": "ref: refs/heads/main\n",
    "package.json": JSON.stringify({ type: "module" }),
    "kit/config.md": config(),
    "kit/ceilings.md": config("measures: {opsH: {ceiling: 100}, copies: {ceiling: 0}, \"growth‰\": {ceiling: 1100}}\n"),
    "spec/terms.md": "# Terms\n",
    "tests/a.test.ts": own(5),
    "tests/b.test.ts": filed,
  });
  const verify = () =>
    runVerify({ engineRoot: project.root, args: ["--root", project.root, "--config", join(project.root, "kit/config.md")], cwd: project.root });
  const baseline = join(project.root, "kit/debt/legacy");
  const check = (name = "config", ...flags: string[]) => runCheck({ engineRoot: project.root, cwd: project.root,
    args: ["--root", project.root, "--config", join(project.root, `kit/${name}.md`), "--baseline", baseline, ...flags] });
  return { project, verify, check, baseline };
}
const summary = (stdout: string) => JSON.parse(stdout.slice(stdout.indexOf("Kit verify ") + 11));
const measured = (stderr: string) => stderr.split("\n").filter((line) => line.startsWith("M:"));
// The bare app's test names break a placed rule no baseline waives, the same on every check, so the measures alone
// are judged and every other line must stay what it was.
const others = (stderr: string) => stderr.split("\n").filter((line) => line !== "" && !line.startsWith("M:"));

test("a test's measures become findings keyed by its proof and subject, replayed alike from a reused pass", async () => {
  const { project, verify, check, baseline } = app();
  const first = await verify();
  expect(first.exitCode, first.stderr).toBe(0);
  expect(summary(first.stdout)).toMatchObject({ ran: 2, reused: 0, recorded: 2 });
  const report: { readonly findings: readonly GateFinding[] } = JSON.parse((await check("config", "--report")).stdout);
  expect(report.findings.filter((item) => item.rule === "M")).toMatchObject([
    { debtKey: "M:measure:tests/a.test.ts:cart.add", category: "proof-debt", measures: { opsH: 5, copies: 0 } },
    { debtKey: "M:measure:tests/b.test.ts:cart.remove", category: "proof-debt", measures: { opsH: 3, "growth‰": 1000 } },
  ]);
  // Everything the rules find in this bare app is approved debt, so only the measures are judged.
  const approved = Object.fromEntries(report.findings.filter((item) => item.rule !== "M").map((item) => [item.debtKey, null]));
  project.write({ "kit/debt/legacy/approved.json": JSON.stringify(approved) });
  const unrecorded = await check();
  const placed = others(unrecorded.stderr);
  expect(placed.every((line) => line.startsWith("R3:test-name:"))).toBe(true);
  expect(measured(unrecorded.stderr)).toEqual([
    "M:measure:tests/a.test.ts:cart.add: cart.add measures opsH 5, copies 0. The baseline records no opsH, copies for it, so it is new debt.",
    "M:measure:tests/b.test.ts:cart.remove: cart.remove measures opsH 3, growth‰ 1000. The baseline records no opsH, growth‰ for it, so it is new debt.",
  ]);

  // The ceilings admit them, and tightening records each in its proof's own baseline file.
  const tightened = await check("ceilings", "--tighten");
  expect(measured(tightened.stderr)).toEqual([]);
  expect(others(tightened.stderr)).toEqual(placed);
  expect(JSON.parse(readFileSync(join(baseline, "tests+a.test.ts.json"), "utf8")))
    .toEqual({ "M:measure:tests/a.test.ts:cart.add": { measures: { opsH: 5, copies: 0 } } });
  expect(JSON.parse(readFileSync(join(baseline, "tests+b.test.ts.json"), "utf8")))
    .toEqual({ "M:measure:tests/b.test.ts:cart.remove": { measures: { opsH: 3, "growth‰": 1000 } } });
  const held = await check();
  expect(measured(held.stderr)).toEqual([]);
  expect(others(held.stderr)).toEqual(placed);

  // A reused pass replays its measures exactly: the check reads the same whether the tests ran or not.
  const again = await verify();
  expect(summary(again.stdout)).toMatchObject({ ran: 0, reused: 2 });
  expect(JSON.parse((await check("config", "--report")).stdout).findings.filter((item: GateFinding) => item.rule === "M"))
    .toEqual(report.findings.filter((item) => item.rule === "M"));

  // A measure that grows fails against its entry, one that shrinks is paid until tightened.
  project.write({ "tests/a.test.ts": own(7) });
  expect(summary((await verify()).stdout)).toMatchObject({ ran: 1, reused: 1 });
  const grown = await check();
  expect(measured(grown.stderr)).toEqual([
    "M:measure:tests/a.test.ts:cart.add: cart.add measures opsH 7, copies 0. Its baseline records opsH 5, and a measure may only shrink.",
  ]);
  project.write({ "tests/a.test.ts": own(4) });
  await verify();
  const paid = await check();
  expect(measured(paid.stderr)).toEqual([
    "M:measure:tests/a.test.ts:cart.add: This measure has shrunk: its baseline records opsH 5, and it now measures 4. Run `kit check --tighten` to drop paid debt.",
  ]);
  expect(measured((await check("config", "--tighten")).stderr)).toEqual([]);
  expect(JSON.parse(readFileSync(join(baseline, "tests+a.test.ts.json"), "utf8")))
    .toEqual({ "M:measure:tests/a.test.ts:cart.add": { measures: { opsH: 4, copies: 0 } } });
}, 240_000);

test("a record that is no mapping of whole numbers, or gives a measure two values, fails its test", async () => {
  const { project, verify } = app();
  project.write({
    "tests/a.test.ts": 'import { test } from "vitest";\ntest("a", ({ task }) => { Object.assign(task.meta, { kitMeasures: { "cart.add": { opsH: 1.5 } } }); });\n',
    "tests/b.test.ts": 'import { test } from "vitest";\n' +
      'test("b", ({ task }) => { Object.assign(task.meta, { kitMeasures: { s: { opsH: 1 } } }); });\n' +
      'test("c", ({ task }) => { Object.assign(task.meta, { kitMeasures: { s: { opsH: 2 } } }); });\n',
  });
  const result = await verify();
  expect(result.exitCode).toBe(1);
  expect(summary(result.stdout)).toMatchObject({ failed: 2, recorded: 0 });
  expect(result.stderr).toContain("Record kitMeasures as {<subject>: {<measure>: <whole number from zero>}}.");
  expect(result.stderr).toContain("It recorded s's opsH as both 1 and 2.");
}, 240_000);

test("measures are merged by subject, kept beside a pass's states and offered to checks after the tests", () => {
  expect(testMeasures(JSON.stringify([{ s: { a: 1 } }, { s: { b: 0 }, t: { a: 2 } }, { s: { a: 1 } }])))
    .toEqual({ measures: { s: { a: 1, b: 0 }, t: { a: 2 } } });
  for (const text of ["{}", "[[1]]", '[{"s": {"a": -1}}]', '[{"s": 3}]', "no"]) expect(testMeasures(text)).toHaveProperty("failure");

  const pass = { check: "test:tests/a.test.ts", seconds: 1, states: { "tests/a.test.ts": "x" }, measures: { s: { b: 2, a: 1 } } };
  expect(verdictOf(JSON.stringify(pass))).toEqual(pass);
  expect(verdictOf(JSON.stringify({ ...pass, measures: { s: { a: "1" } } }))).toBeNull();
  const { seconds: _, ...timeless } = pass;
  const evidence = (measures: Record<string, Record<string, number>>) => ({
    version: 1 as const, root: "/app", runtime: "r", scripts: "{}",
    tests: { "tests/a.test.ts": { command: "c", verdict: { ...timeless, measures } } },
  });
  // A measure is part of what a check after the tests is kept under, and the evidence carries it back exactly.
  expect(invocationIdentity(evidence({ s: { a: 1, b: 2 } }))).toBe(invocationIdentity(evidence({ s: { b: 2, a: 1 } })));
  expect(invocationIdentity(evidence({ s: { a: 1, b: 3 } }))).not.toBe(invocationIdentity(evidence({ s: { a: 1, b: 2 } })));
  const supplied = invocationPasses(invocationText(evidence({ s: { a: 1, b: 2 } })), "/app", "r", "{}", new Map([["tests/a.test.ts", "c"]]));
  expect(supplied.get("tests/a.test.ts")?.measures).toEqual({ s: { a: 1, b: 2 } });

  // A finding's measures are read and recorded under `measures`, beside the sizes baselines have always held.
  const [finding] = measureFindings(new Map([["tests/a.test.ts", verdictOf(JSON.stringify(pass)) ?? undefined]]));
  expect(finding).toMatchObject({ debtKey: "M:measure:tests/a.test.ts:s", path: "tests/a.test.ts", measures: { a: 1, b: 2 } });
  expect(measuresOf(recordedEntry({ reason: "Waits for the index." }, { a: 1, lines: 3 })))
    .toEqual({ a: 1, lines: 3 });
  if (finding === undefined) return;
  const entry = { [finding.debtKey]: { measures: { a: 1, b: 2, c: 5 } } };
  // A measure the test no longer records keeps its entry's value, so tightening never widens the budget.
  expect(tightenedBaseline(entry, [finding])).toEqual(entry);
  expect(paidDebt(entry, [finding])).toEqual([]);
  expect(ratchetFindings([finding], entry, [], [])).toEqual([]);
  // A test with no pass leaves its entries resting rather than paid.
  expect(measureKeyPrefix("tests/a.test.ts")).toBe("M:measure:tests/a.test.ts:");
  expect(paidDebt(entry, [], [measureKeyPrefix("tests/a.test.ts")])).toEqual([]);
});
