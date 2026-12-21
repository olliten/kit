import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { topicShape } from "../../src/core/readings/topic-shape.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { runVerify } from "../../src/substrate/compositions/verify-run.js";
import { snapshotOf } from "../core/readings/fixture-snapshot.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const engine = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

interface ReportFinding {
  readonly debtKey: string;
  readonly category: string;
  readonly blocking: boolean;
  readonly reason?: string;
}

interface CheckReport {
  readonly findings: readonly ReportFinding[];
}

const reportOf = (stdout: string): CheckReport => JSON.parse(stdout);
const keysOf = (stderr: string): string[] =>
  stderr
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(": ")[0] ?? "");
const pendingLines = (stdout: string): string[] =>
  stdout.split("\n").filter((line) => line.startsWith("Kit pending "));

function baselineKeys(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => name.endsWith(".json"))
    .flatMap((name) => {
      const parsed: Record<string, unknown> = JSON.parse(readFileSync(join(directory, name), "utf8"));
      return Object.keys(parsed);
    })
    .sort();
}

function syncDirectory(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  if (!existsSync(from)) return;
  for (const name of readdirSync(from))
    writeFileSync(join(to, name), readFileSync(join(from, name), "utf8"));
}

interface AppOptions {
  readonly files?: Readonly<Record<string, string>>;
  readonly terms?: string;
  readonly textSpec?: string;
  readonly legacyAreas?: readonly string[];
  readonly pending?: string;
  readonly verify?: boolean;
  readonly baselineDir?: boolean;
}

function app(options: AppOptions = {}) {
  const project = temporaryProjects.open("kit-claim-state-");
  projects.push(project);
  const legacy = options.legacyAreas ?? [];
  const verifyBlock = options.verify
    ? "verify:\n  checks: []\n  tests:\n    under: oracle/\n    command: node --experimental-strip-types --no-warnings --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination={dir}/lcov.info {test}\n"
    : "rules:\n  ungoverned-function: {off: \"Claim state fixture.\"}\n  excerpt-cohesion: {off: \"Claim state fixture.\"}\n";
  const baseline = options.baselineDir ? "kit/debt" : "kit/debt.json";
  const baseFiles: Record<string, string> = {
    ".git/HEAD": "ref: refs/heads/main\n",
    "src/core/readings/count.ts": "export const count = (text: string): number => text.length;\n",
    "oracle/text/sums.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\nif (count("a") !== 1) throw new Error("A character is counted.");\n',
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        types: [],
        skipLibCheck: true,
        noEmit: true,
        allowImportingTsExtensions: true,
      },
      include: ["src/**/*.ts", "oracle/**/*.ts"],
    }),
    "package.json": JSON.stringify({ type: "module" }),
    "kit/config.md":
      "```yaml\nroots:\n  src: [src/, oracle/]\n  spec: spec/\n  oracle: oracle/\nterms: spec/terms.md\n" +
      `legacy-areas: [${legacy.join(", ")}]\nadapters: []\npackages: []\n` +
      verifyBlock +
      (options.pending ?? "") +
      "```\n",
    "spec/terms.md":
      options.terms ??
      "# Terms\n\n- **count** — the length of a text.\n  - Role: derived\n  - Zone: core\n  - From: []\n",
    "spec/text.md":
      options.textSpec ??
      "# Text\n\nA text is counted.\n\n## Counting\n\n- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n",
  };
  if (!options.baselineDir) baseFiles["kit/debt.json"] = "{}\n";
  project.write({ ...baseFiles, ...(options.files ?? {}) });
  if (options.baselineDir) {
    project.directory("kit/debt");
    project.directory("kit/reference");
  }
  const request = (...flags: string[]) => ({
    engineRoot: engine,
    args: [
      "--root",
      project.root,
      "--config",
      join(project.root, "kit/config.md"),
      "--baseline",
      join(project.root, baseline),
      ...flags,
    ],
    cwd: project.root,
  });
  const verify = async () => {
    const proof = await runVerify(request());
    expect(proof.exitCode, proof.stderr).toBe(0);
    return proof;
  };
  const check = (...flags: string[]) => runCheck(request(...flags));
  return {
    project,
    debt: join(project.root, baseline),
    reference: join(project.root, "kit/reference"),
    verify,
    check,
  };
}

test("an omitted State is live and requires proof as before", async () => {
  const fixture = app({
    verify: true,
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- A text's words are counted. · {#words}\n",
  });
  await fixture.verify();
  const unproven = await fixture.check();
  expect(unproven.exitCode).toBe(1);
  expect(keysOf(unproven.stderr)).toEqual(["R3:missing-proof:spec/text.md:words"]);

  fixture.project.write({ "oracle/text/words.test.ts": "export {};\n" });
  await fixture.verify();
  const proved = await fixture.check();
  expect(proved.stderr).toBe("");
  expect(proved.exitCode).toBe(0);
}, 120_000);

test("a target list claim reports missing proof as pending, then fails as paid-target once proved until State: target is removed", async () => {
  const fixture = app({
    verify: true,
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- A text's words are counted. · {#words}\n  - State: target\n",
  });
  await fixture.verify();
  const unproven = await fixture.check();
  expect(unproven.stderr).toBe("");
  expect(unproven.exitCode).toBe(0);
  expect(pendingLines(unproven.stdout).some((line) => line.startsWith("Kit pending R3:missing-proof:spec/text.md:words:"))).toBe(true);
  const unprovenReport = reportOf((await fixture.check("--report")).stdout);
  expect(unprovenReport.findings).toContainEqual(
    expect.objectContaining({
      debtKey: "R3:missing-proof:spec/text.md:words",
      category: "pending",
      blocking: false,
    }),
  );

  fixture.project.write({ "oracle/text/words.test.ts": "export {};\n" });
  await fixture.verify();
  const paid = await fixture.check();
  expect(paid.exitCode).toBe(1);
  expect(keysOf(paid.stderr)).toEqual(["R3:paid-target:spec/text.md:words"]);
  const paidReport = reportOf((await fixture.check("--report")).stdout);
  expect(paidReport.findings).toContainEqual(
    expect.objectContaining({
      debtKey: "R3:paid-target:spec/text.md:words",
      blocking: true,
    }),
  );

  fixture.project.write({
    "spec/text.md":
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- A text's words are counted. · {#words}\n",
  });
  await fixture.verify();
  const live = await fixture.check();
  expect(live.stderr).toBe("");
  expect(live.exitCode).toBe(0);
}, 120_000);

test("a target claim in a claim table behaves like a target list claim, while an empty State cell stays live", async () => {
  const fixture = app({
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "| Rule | State | Implementation |\n| --- | --- | --- |\n" +
      "| A text's characters are counted. | | {{count}} · {#sums} |\n" +
      "| A text's words are counted. | target | · {#words} |\n",
  });
  const unproven = await fixture.check();
  expect(unproven.stderr).toBe("");
  expect(unproven.exitCode).toBe(0);
  expect(pendingLines(unproven.stdout).some((line) => line.startsWith("Kit pending R3:missing-proof:spec/text.md:words:"))).toBe(true);
  expect(reportOf((await fixture.check("--report")).stdout).findings).toContainEqual(
    expect.objectContaining({
      debtKey: "R3:missing-proof:spec/text.md:words",
      category: "pending",
      blocking: false,
    }),
  );

  fixture.project.write({ "oracle/text/words.test.ts": "export {};\n" });
  const paid = await fixture.check();
  expect(paid.exitCode).toBe(1);
  expect(keysOf(paid.stderr)).toEqual(["R3:paid-target:spec/text.md:words"]);

  fixture.project.write({
    "spec/text.md":
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "| Rule | State | Implementation |\n| --- | --- | --- |\n" +
      "| A text's characters are counted. | | {{count}} · {#sums} |\n" +
      "| A text's words are counted. | | · {#words} |\n" +
      "| A text's lines are counted. | | · {#lines} |\n",
  });
  const emptyCellLive = await fixture.check();
  expect(emptyCellLive.exitCode).toBe(1);
  expect(keysOf(emptyCellLive.stderr)).toEqual(["R3:missing-proof:spec/text.md:lines"]);
}, 120_000);

test("a target claim may carry no Implementation or Proof rows and does not satisfy modules-are-named-by-claims", async () => {
  const withImpl = app({
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- A text's words are counted. · {#words}\n  - State: target\n  - Implementation: {{count}}\n",
  });
  const implResult = await withImpl.check();
  expect(implResult.exitCode).toBe(1);
  expect(keysOf(implResult.stderr).some((key) => !key.startsWith("R3:missing-proof:"))).toBe(true);

  const withProof = app({
    terms:
      "# Terms\n\n- **count** — the length of a text.\n  - Role: derived\n  - Zone: core\n  - From: []\n" +
      "- **helper** — shared proof helper.\n  - Role: derived\n  - Zone: core\n  - From: []\n",
    files: {
      "oracle/core/readings/helper.ts": "export const helper = (): string => \"a\";\n",
      "oracle/text/sums.test.ts":
        'import { count } from "../../src/core/readings/count.ts";\nimport { helper } from "../core/readings/helper.ts";\nif (count(helper()) !== 1) throw new Error("A character is counted.");\n',
    },
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n  - Proof: {{helper}}\n" +
      "- A text's words are counted. · {#words}\n  - State: target\n  - Proof: {{helper}}\n",
  });
  const proofResult = await withProof.check();
  expect(proofResult.exitCode).toBe(1);
  expect(keysOf(proofResult.stderr).some((key) => !key.startsWith("R3:missing-proof:"))).toBe(true);

  const tableWithImpl = app({
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "| Rule | State | Implementation |\n| --- | --- | --- |\n" +
      "| A text's characters are counted. | | {{count}} · {#sums} |\n" +
      "| A text's words are counted. | target | {{count}} · {#words} |\n",
  });
  const tableImplResult = await tableWithImpl.check();
  expect(tableImplResult.exitCode).toBe(1);
  expect(keysOf(tableImplResult.stderr).some((key) => !key.startsWith("R3:missing-proof:"))).toBe(true);

  const unreferenced = app({
    terms:
      "# Terms\n\n- **count** — the length of a text.\n  - Role: derived\n  - Zone: core\n  - From: []\n" +
      "- **orphan** — an unreferenced counter.\n  - Role: derived\n  - Zone: core\n  - From: []\n",
    files: {
      "src/core/readings/orphan.ts": "export const orphan = (text: string): number => text.length;\n",
    },
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- A text's words use {{orphan}}. · {#words}\n  - State: target\n",
  });
  const orphanResult = await unreferenced.check();
  expect(orphanResult.exitCode).toBe(1);
  expect(keysOf(orphanResult.stderr)).toEqual(["R4:unreferenced-module:src/core/readings/orphan"]);

  const tableUnreferenced = app({
    terms:
      "# Terms\n\n- **count** — the length of a text.\n  - Role: derived\n  - Zone: core\n  - From: []\n" +
      "- **orphan** — an unreferenced counter.\n  - Role: derived\n  - Zone: core\n  - From: []\n",
    files: {
      "src/core/readings/orphan.ts": "export const orphan = (text: string): number => text.length;\n",
    },
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "| Rule | State | Implementation |\n| --- | --- | --- |\n" +
      "| A text's characters are counted. | | {{count}} · {#sums} |\n" +
      "| A text's words use {{orphan}}. | target | · {#words} |\n",
  });
  const tableOrphanResult = await tableUnreferenced.check();
  expect(tableOrphanResult.exitCode).toBe(1);
  expect(keysOf(tableOrphanResult.stderr)).toEqual(["R4:unreferenced-module:src/core/readings/orphan"]);
}, 120_000);

test("a pending config row naming a target claim fails as R3:paid-pending", async () => {
  const fixture = app({
    pending: 'pending:\n  - {claim: spec/text.md:words, reason: "Declared twice."}\n',
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- A text's words are counted. · {#words}\n  - State: target\n",
  });
  const checked = await fixture.check();
  expect(checked.exitCode).toBe(1);
  expect(keysOf(checked.stderr)).toEqual(["R3:paid-pending:spec/text.md:words"]);
}, 120_000);

test("semantic references in a target claim's text are still checked", async () => {
  const bad = app({
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- A text's words use {{missing-term}} from [[missing-topic]]. · {#words}\n  - State: target\n",
  });
  const checked = await bad.check();
  expect(checked.exitCode).toBe(1);
  expect(keysOf(checked.stderr)).toEqual([
    "R3:missing-term-reference:spec/text.md:missing-term",
    "R3:missing-topic-reference:spec/text.md:missing-topic",
  ]);

  const good = app({
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- A text's words relate to {{count}} in [[text]]. · {#words}\n  - State: target\n",
  });
  const ok = await good.check();
  expect(ok.stderr).toBe("");
  expect(ok.exitCode).toBe(0);
}, 120_000);

test("a retiring claim stays proved across list, table, and legacy-area declarations", async () => {
  const listReplacement = app({
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- Old character count stays proved. · {#old}\n  - State: retiring -> {#sums}\n  - Implementation: {{count}}\n",
  });
  const listMissing = await listReplacement.check();
  expect(listMissing.exitCode).toBe(1);
  expect(keysOf(listMissing.stderr)).toContain("R3:missing-proof:spec/text.md:old");

  const listReason = app({
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- Old rule stays proved until deleted. · {#old}\n  - State: retiring — Replaced by manual review.\n",
  });
  const reasonMissing = await listReason.check();
  expect(reasonMissing.exitCode).toBe(1);
  expect(keysOf(reasonMissing.stderr)).toContain("R3:missing-proof:spec/text.md:old");

  const tableRetiring = app({
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "| Rule | State | Implementation |\n| --- | --- | --- |\n" +
      "| A text's characters are counted. | | {{count}} · {#sums} |\n" +
      "| Old rule in table. | retiring -> {#sums} | {{count}} · {#old} |\n",
  });
  const tableMissing = await tableRetiring.check();
  expect(tableMissing.exitCode).toBe(1);
  expect(keysOf(tableMissing.stderr)).toContain("R3:missing-proof:spec/text.md:old");

  const legacyRetiring = app({
    legacyAreas: ["spec/legacy.md"],
    files: {
      "spec/legacy.md":
        "# Legacy\n\n" +
        "- Legacy rule stays proved. · {#legacy-old}\n" +
        "  - Explanatory note kept in legacy prose.\n" +
        "  - State: retiring -> {#sums}\n" +
        "  - Implementation: {{count}}\n",
    },
  });
  const legacyMissing = await legacyRetiring.check();
  expect(legacyMissing.exitCode).toBe(1);
  expect(keysOf(legacyMissing.stderr)).toContain("R3:missing-proof:spec/legacy.md:legacy-old");
}, 120_000);

test("retiring replacement validation rejects missing, self, and retiring anchors, and accepts live and target anchors", async () => {
  const missingTarget = app({
    files: { "oracle/text/old.test.ts": "export {};\n" },
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- Old rule. · {#old}\n  - State: retiring -> {#missing}\n",
  });
  const missingChecked = await missingTarget.check();
  expect(missingChecked.exitCode).toBe(1);
  expect(keysOf(missingChecked.stderr).some((key) => key.startsWith("R3:retiring-target:spec/text.md:old"))).toBe(true);

  const selfTarget = app({
    files: { "oracle/text/old.test.ts": "export {};\n" },
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- Old rule. · {#old}\n  - State: retiring -> {#old}\n",
  });
  const selfChecked = await selfTarget.check();
  expect(selfChecked.exitCode).toBe(1);
  expect(keysOf(selfChecked.stderr).some((key) => key.startsWith("R3:retiring-target:spec/text.md:old"))).toBe(true);

  const retiringTarget = app({
    files: {
      "oracle/text/old.test.ts": "export {};\n",
      "oracle/text/older.test.ts": "export {};\n",
    },
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- Older rule. · {#older}\n  - State: retiring — No longer needed.\n" +
      "- Old rule. · {#old}\n  - State: retiring -> {#older}\n",
  });
  const retiringChecked = await retiringTarget.check();
  expect(retiringChecked.exitCode).toBe(1);
  expect(keysOf(retiringChecked.stderr).some((key) => key.startsWith("R3:retiring-target:spec/text.md:old"))).toBe(true);

  const tableMissingTarget = app({
    files: { "oracle/text/old.test.ts": "export {};\n" },
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "| Rule | State | Implementation |\n| --- | --- | --- |\n" +
      "| A text's characters are counted. | | {{count}} · {#sums} |\n" +
      "| Old rule. | retiring -> {#missing} | · {#old} |\n",
  });
  const tableChecked = await tableMissingTarget.check();
  expect(tableChecked.exitCode).toBe(1);
  expect(keysOf(tableChecked.stderr).some((key) => key.startsWith("R3:retiring-target:spec/text.md:old"))).toBe(true);

  const validTargets = app({
    files: { "oracle/text/old.test.ts": "export {};\n" },
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- A text's words are counted. · {#planned}\n  - State: target\n" +
      "- Old rule. · {#old}\n  - State: retiring -> {#sums}, {#planned}\n",
  });
  const validReport = reportOf((await validTargets.check("--report")).stdout);
  expect(validReport.findings.filter((item) => item.debtKey.startsWith("R3:retiring-target:"))).toEqual([]);
}, 120_000);

test.each([
  "  - State: target\n",
  "  - State: retiring -> {#other}\n",
  "  - State: retiring -> {#first}, {#second}\n",
  "  - State: retiring — Replaced by a simpler rule.\n",
])("valid State rows pass topic shape: %s", (row) => {
  expect(topicShape(snapshotOf({ prose: ["# Tally\n\n- A total is exact. · {#total}\n" + row] }))).toEqual([]);
});

test.each([
  "  - State:\n",
  "  - State: live\n",
  "  - State: draft\n",
  "  - State: retiring\n",
  "  - State: retiring ->\n",
  "  - State: retiring -> #other\n",
  "  - State: retiring — \n",
  "  - State: retiring —   \n",
  "  - State: target\n  - State: target\n",
  "  - State: target\n  - State: retiring — Replaced.\n",
])("malformed or duplicate State rows fail topic shape: %s", (row) => {
  expect(topicShape(snapshotOf({ prose: ["# Tally\n\n- A total is exact. · {#total}\n" + row] }))).not.toEqual([]);
});

test("retiring claims emit retiring-citation and retiring-proof as legacy-debt across list, table, and legacy-area claims", async () => {
  const fixture = app({
    legacyAreas: ["spec/legacy.md"],
    files: {
      "oracle/text/old-list.test.ts":
        'import { count } from "../../src/core/readings/count.ts";\nif (count("a") !== 1) throw new Error("counted");\n',
      "oracle/text/old-table.test.ts":
        'import { count } from "../../src/core/readings/count.ts";\nif (count("a") !== 1) throw new Error("counted");\n',
      "oracle/legacy/old-legacy.test.ts":
        'import { count } from "../../src/core/readings/count.ts";\nif (count("a") !== 1) throw new Error("counted");\n',
      "spec/legacy.md":
        "# Legacy\n\n" +
        "- Legacy rule. · {#old-legacy}\n" +
        "  - Explanatory note.\n" +
        "  - State: retiring — Replaced outside legacy.\n" +
        "  - Implementation: {{count}}\n",
    },
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- Old list rule. · {#old-list}\n  - State: retiring -> {#sums}\n  - Implementation: {{count}}\n\n" +
      "| Rule | State | Implementation |\n| --- | --- | --- |\n" +
      "| Old table rule. | retiring — No longer needed. | {{count}} · {#old-table} |\n",
  });
  const report = reportOf((await fixture.check("--report")).stdout);
  const retiringDebt = report.findings.filter(
    (item) => item.debtKey.startsWith("R3:retiring-citation:") || item.debtKey.startsWith("R3:retiring-proof:"),
  );
  expect(retiringDebt).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        debtKey: "R3:retiring-citation:spec/text.md:old-list:count",
        category: "legacy-debt",
        blocking: true,
      }),
      expect.objectContaining({
        debtKey: "R3:retiring-proof:oracle/text/old-list.test.ts:old-list",
        category: "legacy-debt",
        blocking: true,
      }),
      expect.objectContaining({
        debtKey: "R3:retiring-citation:spec/text.md:old-table:count",
        category: "legacy-debt",
        blocking: true,
      }),
      expect.objectContaining({
        debtKey: "R3:retiring-proof:oracle/text/old-table.test.ts:old-table",
        category: "legacy-debt",
        blocking: true,
      }),
      expect.objectContaining({
        debtKey: "R3:retiring-citation:spec/legacy.md:old-legacy:count",
        category: "legacy-debt",
        blocking: true,
      }),
      expect.objectContaining({
        debtKey: "R3:retiring-proof:oracle/legacy/old-legacy.test.ts:old-legacy",
        category: "legacy-debt",
        blocking: true,
      }),
    ]),
  );
}, 120_000);

test("retiring-claim scope is adopted once, then blocks new citations and proofs, pays down removed ones, and leaves .scopes when deleted", async () => {
  const fixture = app({
    baselineDir: true,
    terms:
      "# Terms\n\n" +
      "- **count** — the length of a text.\n  - Role: derived\n  - Zone: core\n  - From: []\n" +
      "- **extra** — extra counter.\n  - Role: derived\n  - Zone: core\n  - From: []\n" +
      "- **more** — more counter.\n  - Role: derived\n  - Zone: core\n  - From: []\n",
    files: {
      "src/core/readings/extra.ts": "export const extra = (text: string): number => text.length;\n",
      "src/core/readings/more.ts": "export const more = (text: string): number => text.length;\n",
      "oracle/text/sums.test.ts":
        'import { count } from "../../src/core/readings/count.ts";\n' +
        'import { extra } from "../../src/core/readings/extra.ts";\n' +
        'import { more } from "../../src/core/readings/more.ts";\n' +
        'if (count("a") + extra("a") + more("a") !== 3) throw new Error("counted");\n',
      "oracle/text/old.test.ts":
        'import { count } from "../../src/core/readings/count.ts";\n' +
        'import { extra } from "../../src/core/readings/extra.ts";\n' +
        'if (count("a") + extra("a") !== 2) throw new Error("counted");\n',
      "oracle/text/old.second.test.ts":
        'import { count } from "../../src/core/readings/count.ts";\n' +
        'if (count("a") !== 1) throw new Error("counted");\n',
    },
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}, {{extra}}, {{more}}\n" +
      "- A text's words are counted. · {#planned}\n  - State: target\n" +
      "- Old character count. · {#old}\n  - State: retiring -> {#planned}\n  - Implementation: {{count}}, {{extra}}\n",
  });

  const adopted = await fixture.check("--tighten", "--baseline-reference", fixture.reference);
  expect(adopted.stderr).toBe("");
  expect(adopted.exitCode).toBe(0);
  const scopesAfterAdopt: string[] = JSON.parse(readFileSync(join(fixture.debt, ".scopes"), "utf8"));
  expect(scopesAfterAdopt).toContain("retiring-claim:old");
  expect(baselineKeys(fixture.debt)).toEqual([
    "R3:retiring-citation:spec/text.md:old:count",
    "R3:retiring-citation:spec/text.md:old:extra",
    "R3:retiring-proof:oracle/text/old.second.test.ts:old",
    "R3:retiring-proof:oracle/text/old.test.ts:old",
  ]);
  syncDirectory(fixture.debt, fixture.reference);

  fixture.project.write({
    "spec/text.md":
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}, {{extra}}, {{more}}\n" +
      "- A text's words are counted. · {#planned}\n  - State: target\n" +
      "- Old character count. · {#old}\n  - State: retiring -> {#planned}\n  - Implementation: {{count}}, {{extra}}, {{more}}\n",
    "oracle/text/old.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\n' +
      'import { extra } from "../../src/core/readings/extra.ts";\n' +
      'import { more } from "../../src/core/readings/more.ts";\n' +
      'if (count("a") + extra("a") + more("a") !== 3) throw new Error("counted");\n',
  });
  const newCitation = await fixture.check("--tighten", "--baseline-reference", fixture.reference);
  expect(newCitation.exitCode).toBe(1);
  expect(keysOf(newCitation.stderr)).toContain("R3:retiring-citation:spec/text.md:old:more");

  syncDirectory(fixture.reference, fixture.debt);
  fixture.project.write({
    "spec/text.md":
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}, {{extra}}, {{more}}\n" +
      "- A text's words are counted. · {#planned}\n  - State: target\n" +
      "- Old character count. · {#old}\n  - State: retiring -> {#planned}\n  - Implementation: {{count}}, {{extra}}\n",
    "oracle/text/old.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\n' +
      'import { extra } from "../../src/core/readings/extra.ts";\n' +
      'if (count("a") + extra("a") !== 2) throw new Error("counted");\n',
    "oracle/text/old.third.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\n' +
      'if (count("a") !== 1) throw new Error("counted");\n',
  });
  const newProof = await fixture.check("--tighten", "--baseline-reference", fixture.reference);
  expect(newProof.exitCode).toBe(1);
  expect(keysOf(newProof.stderr)).toContain("R3:retiring-proof:oracle/text/old.third.test.ts:old");

  syncDirectory(fixture.reference, fixture.debt);
  fixture.project.remove("oracle/text/old.third.test.ts");
  fixture.project.remove("oracle/text/old.second.test.ts");
  fixture.project.write({
    "spec/text.md":
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}, {{extra}}, {{more}}\n" +
      "- A text's words are counted. · {#planned}\n  - State: target\n" +
      "- Old character count. · {#old}\n  - State: retiring -> {#planned}\n  - Implementation: {{count}}\n",
    "oracle/text/old.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\n' +
      'if (count("a") !== 1) throw new Error("counted");\n',
  });
  const beforeTighten = await fixture.check();
  expect(beforeTighten.exitCode).toBe(1);
  expect(keysOf(beforeTighten.stderr)).toEqual([
    "R3:retiring-citation:spec/text.md:old:extra",
    "R3:retiring-proof:oracle/text/old.second.test.ts:old",
  ]);

  const paidDown = await fixture.check("--tighten", "--baseline-reference", fixture.reference);
  expect(paidDown.stderr).toBe("");
  expect(paidDown.exitCode).toBe(0);
  expect(baselineKeys(fixture.debt)).toEqual([
    "R3:retiring-citation:spec/text.md:old:count",
    "R3:retiring-proof:oracle/text/old.test.ts:old",
  ]);
  syncDirectory(fixture.debt, fixture.reference);

  fixture.project.remove("oracle/text/old.test.ts");
  fixture.project.write({
    "spec/text.md":
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}, {{extra}}, {{more}}\n" +
      "- A text's words are counted. · {#planned}\n  - State: target\n",
  });
  const deleted = await fixture.check("--tighten", "--baseline-reference", fixture.reference);
  expect(deleted.stderr).toBe("");
  expect(deleted.exitCode).toBe(0);
  expect(baselineKeys(fixture.debt)).toEqual([]);
  const scopesAfterDelete: string[] = JSON.parse(readFileSync(join(fixture.debt, ".scopes"), "utf8"));
  expect(scopesAfterDelete).not.toContain("retiring-claim:old");
}, 120_000);

test("ready-to-delete notice R3:retiring-replaced emits as non-blocking pending once all replacements are live, and not for target replacements or retiring reasons", async () => {
  const fixture = app({
    baselineDir: true,
    files: {
      "oracle/text/old-multi.test.ts": "export {};\n",
      "oracle/text/old-reason.test.ts": "export {};\n",
      "oracle/text/old-table.test.ts": "export {};\n",
    },
    textSpec:
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- A text's words are counted. · {#words}\n  - State: target\n" +
      "- Old multi replacement. · {#old-multi}\n  - State: retiring -> {#sums}, {#words}\n" +
      "- Old reason only. · {#old-reason}\n  - State: retiring — Replaced by manual review.\n\n" +
      "| Rule | State |\n| --- | --- |\n" +
      "| Old table replacement. | retiring -> {#sums} · {#old-table} |\n",
  });

  const adopted = await fixture.check("--tighten", "--baseline-reference", fixture.reference);
  expect(adopted.stderr).toBe("");
  expect(adopted.exitCode).toBe(0);
  expect(pendingLines(adopted.stdout).some((line) => line.startsWith("Kit pending R3:retiring-replaced:spec/text.md:old-table:"))).toBe(true);
  expect(pendingLines(adopted.stdout).some((line) => line.includes("R3:retiring-replaced:spec/text.md:old-multi"))).toBe(false);
  expect(pendingLines(adopted.stdout).some((line) => line.includes("old-reason"))).toBe(false);
  const partialReport = reportOf((await fixture.check("--report")).stdout);
  expect(partialReport.findings).toContainEqual(
    expect.objectContaining({
      debtKey: "R3:retiring-replaced:spec/text.md:old-table",
      category: "pending",
      blocking: false,
    }),
  );
  expect(partialReport.findings.filter((item) => item.debtKey === "R3:retiring-replaced:spec/text.md:old-multi")).toEqual([]);
  expect(partialReport.findings.filter((item) => item.debtKey === "R3:retiring-replaced:spec/text.md:old-reason")).toEqual([]);

  fixture.project.write({
    "oracle/text/words.test.ts": "export {};\n",
    "spec/text.md":
      "# Text\n\nA text is counted.\n\n## Counting\n\n" +
      "- A text's characters are counted. · {#sums}\n  - Implementation: {{count}}\n" +
      "- A text's words are counted. · {#words}\n" +
      "- Old multi replacement. · {#old-multi}\n  - State: retiring -> {#sums}, {#words}\n" +
      "- Old reason only. · {#old-reason}\n  - State: retiring — Replaced by manual review.\n\n" +
      "| Rule | State |\n| --- | --- |\n" +
      "| Old table replacement. | retiring -> {#sums} · {#old-table} |\n",
  });
  const ready = await fixture.check();
  expect(ready.stderr).toBe("");
  expect(ready.exitCode).toBe(0);
  expect(pendingLines(ready.stdout).some((line) => line.startsWith("Kit pending R3:retiring-replaced:spec/text.md:old-multi:"))).toBe(true);
  expect(pendingLines(ready.stdout).some((line) => line.startsWith("Kit pending R3:retiring-replaced:spec/text.md:old-table:"))).toBe(true);
  expect(pendingLines(ready.stdout).some((line) => line.includes("old-reason"))).toBe(false);
  const readyReport = reportOf((await fixture.check("--report")).stdout);
  expect(readyReport.findings).toContainEqual(
    expect.objectContaining({
      debtKey: "R3:retiring-replaced:spec/text.md:old-multi",
      category: "pending",
      blocking: false,
    }),
  );
  expect(readyReport.findings.filter((item) => item.debtKey === "R3:retiring-replaced:spec/text.md:old-reason")).toEqual([]);
}, 120_000);

test.each([
  "  - State: retiring -> list.md#same\n",
  "  - State: retiring -> spec/list.md#same\n",
  "  - State: retiring -> {#other}, list.md#same\n",
  "  - State: retiring -> {#other}, spec/list.md#same\n",
  "  - State: retiring -> list.md#first, spec/other.md#second\n",
])("valid topic-qualified State rows pass topic shape: %s", (row) => {
  expect(topicShape(snapshotOf({ prose: ["# Plan\n\n- A plan rule. · {#same}\n" + row] }))).toEqual([]);
});

test.each([
  "| Rule | State |\n| --- | --- |\n| Old rule. | retiring -> list.md#same · {#same} |\n",
  "| Rule | State |\n| --- | --- |\n| Old rule. | retiring -> spec/list.md#same · {#same} |\n",
  "| Rule | State |\n| --- | --- |\n| Old rule. | retiring -> {#other}, list.md#same · {#same} |\n",
  "| Rule | State | Implementation |\n| --- | --- | --- |\n| Old rule. | retiring -> list.md#same | {{count}} · {#same} |\n",
  "| Rule | State | Implementation |\n| --- | --- | --- |\n| Old rule. | retiring -> spec/list.md#same | {{count}} · {#same} |\n",
  "| Rule | State | Implementation |\n| --- | --- | --- |\n| Old rule. | retiring -> {#other}, spec/list.md#same | {{count}} · {#same} |\n",
])("valid topic-qualified State table columns pass topic shape: %s", (table) => {
  expect(topicShape(snapshotOf({ prose: ["# Plan\n\n" + table] }))).toEqual([]);
});

test.each([
  "  - State: retiring -> list.md#\n",
  "  - State: retiring -> #bare\n",
  "  - State: retiring -> ../list.md#same\n",
  "  - State: retiring -> /spec/list.md#same\n",
  "  - State: retiring -> list#same\n",
  "  - State: retiring -> list.md#same, list.md#same\n",
  "  - State: retiring -> spec/list.md#same, spec/list.md#same\n",
  "  - State: retiring -> list.md#same, spec/list.md#same\n",
  "  - State: retiring -> {#other}, {#other}\n",
])("malformed or duplicate topic-qualified State rows fail topic shape: %s", (row) => {
  expect(topicShape(snapshotOf({ prose: ["# Plan\n\n- A plan rule. · {#same}\n" + row] }))).not.toEqual([]);
});

test.each([
  "| Rule | State |\n| --- | --- |\n| Old rule. | retiring -> list.md# · {#same} |\n",
  "| Rule | State |\n| --- | --- |\n| Old rule. | retiring -> #bare · {#same} |\n",
  "| Rule | State |\n| --- | --- |\n| Old rule. | retiring -> ../list.md#same · {#same} |\n",
  "| Rule | State |\n| --- | --- |\n| Old rule. | retiring -> list.md#same, list.md#same · {#same} |\n",
])("malformed or duplicate topic-qualified State table cells fail topic shape: %s", (table) => {
  expect(topicShape(snapshotOf({ prose: ["# Plan\n\n" + table] }))).not.toEqual([]);
});

test("a retiring claim may point to a same-anchor replacement in another topic across target, live, and ratcheted states", async () => {
  const fixture = app({
    baselineDir: true,
    files: {
      "spec/plan.md":
        "# Plan\n\nPlanning rules.\n\n## Planning\n\n" +
        "- Old planning rule. · {#same}\n" +
        "  - State: retiring -> list.md#same\n" +
        "  - Implementation: {{count}}\n",
      "spec/list.md":
        "# List\n\nListing rules.\n\n## Listing\n\n" +
        "- New listing rule. · {#same}\n" +
        "  - State: target\n",
      "oracle/plan/same.test.ts":
        'import { count } from "../../src/core/readings/count.ts";\nif (count("a") !== 1) throw new Error("counted");\n',
    },
  });

  const adopted = await fixture.check("--tighten", "--baseline-reference", fixture.reference);
  expect(adopted.stderr).toBe("");
  expect(adopted.exitCode).toBe(0);
  expect(pendingLines(adopted.stdout).some((line) => line.startsWith("Kit pending R3:missing-proof:spec/list.md:same:"))).toBe(true);
  expect(pendingLines(adopted.stdout).some((line) => line.includes("R3:retiring-replaced:spec/plan.md:same"))).toBe(false);
  expect(baselineKeys(fixture.debt)).toEqual([
    "R3:retiring-citation:spec/plan.md:same:count",
    "R3:retiring-proof:oracle/plan/same.test.ts:same",
  ]);
  const whileTargetReport = reportOf((await fixture.check("--report")).stdout);
  expect(whileTargetReport.findings.filter((item) => item.debtKey.startsWith("R3:duplicate-claim:"))).toEqual([]);
  expect(whileTargetReport.findings.filter((item) => item.debtKey.startsWith("R3:retiring-target:"))).toEqual([]);
  expect(whileTargetReport.findings.filter((item) => item.debtKey === "R3:retiring-replaced:spec/plan.md:same")).toEqual([]);
  syncDirectory(fixture.debt, fixture.reference);

  fixture.project.write({
    "spec/list.md":
      "# List\n\nListing rules.\n\n## Listing\n\n" +
      "- New listing rule. · {#same}\n" +
      "  - Implementation: {{count}}\n",
    "oracle/list/same.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\nif (count("a") !== 1) throw new Error("counted");\n',
  });
  const ready = await fixture.check();
  expect(ready.stderr).toBe("");
  expect(ready.exitCode).toBe(0);
  expect(pendingLines(ready.stdout).some((line) => line.startsWith("Kit pending R3:retiring-replaced:spec/plan.md:same:"))).toBe(true);
  const readyReport = reportOf((await fixture.check("--report")).stdout);
  expect(readyReport.findings).toContainEqual(
    expect.objectContaining({
      debtKey: "R3:retiring-replaced:spec/plan.md:same",
      category: "pending",
      blocking: false,
    }),
  );
  expect(readyReport.findings.filter((item) => item.debtKey.startsWith("R3:duplicate-claim:"))).toEqual([]);
  expect(readyReport.findings.filter((item) => item.debtKey.startsWith("R3:retiring-target:"))).toEqual([]);
  expect(readyReport.findings.filter((item) => item.debtKey === "R3:retiring-proof:oracle/list/same.test.ts:same")).toEqual([]);

  fixture.project.write({
    "oracle/plan/same.extra.test.ts":
      'import { count } from "../../src/core/readings/count.ts";\nif (count("a") !== 1) throw new Error("counted");\n',
  });
  const extraProof = await fixture.check("--tighten", "--baseline-reference", fixture.reference);
  expect(extraProof.exitCode).toBe(1);
  expect(keysOf(extraProof.stderr)).toContain("R3:retiring-proof:oracle/plan/same.extra.test.ts:same");

  syncDirectory(fixture.reference, fixture.debt);
  fixture.project.remove("oracle/plan/same.extra.test.ts");
  fixture.project.remove("oracle/plan/same.test.ts");
  const unprovedRetiring = await fixture.check();
  expect(unprovedRetiring.exitCode).toBe(1);
  expect(keysOf(unprovedRetiring.stderr)).toContain("R3:missing-proof:spec/plan.md:same");
}, 120_000);

test("spec-root-qualified, mixed comma-separated, and table-column topic-qualified replacements validate and emit retiring-replaced once live", async () => {
  const fixture = app({
    baselineDir: true,
    files: {
      "spec/list.md":
        "# List\n\nListing rules.\n\n## Listing\n\n" +
        "- Full-path replacement rule. · {#same-full}\n" +
        "  - State: target\n" +
        "- Table replacement rule. · {#same-table}\n" +
        "  - State: target\n",
      "spec/plan.md":
        "# Plan\n\nPlanning rules.\n\n## Planning\n\n" +
        "- Old full-path rule. · {#same-full}\n" +
        "  - State: retiring -> spec/list.md#same-full\n" +
        "- Old mixed rule. · {#mixed-old}\n" +
        "  - State: retiring -> {#sums}, list.md#same-full\n\n" +
        "| Rule | State |\n| --- | --- |\n" +
        "| Old table rule. | retiring -> spec/list.md#same-table · {#same-table} |\n",
      "oracle/plan/same-full.test.ts": "export {};\n",
      "oracle/plan/mixed-old.test.ts": "export {};\n",
      "oracle/plan/same-table.test.ts": "export {};\n",
    },
  });

  const adopted = await fixture.check("--tighten", "--baseline-reference", fixture.reference);
  expect(adopted.stderr).toBe("");
  expect(adopted.exitCode).toBe(0);
  const whileTarget = reportOf((await fixture.check("--report")).stdout);
  expect(whileTarget.findings.filter((item) => item.debtKey.startsWith("R3:duplicate-claim:"))).toEqual([]);
  expect(whileTarget.findings.filter((item) => item.debtKey.startsWith("R3:retiring-target:"))).toEqual([]);
  expect(whileTarget.findings.filter((item) => item.debtKey.startsWith("R3:retiring-replaced:"))).toEqual([]);

  fixture.project.write({
    "spec/list.md":
      "# List\n\nListing rules.\n\n## Listing\n\n" +
      "- Full-path replacement rule. · {#same-full}\n" +
      "- Table replacement rule. · {#same-table}\n",
    "oracle/list/same-full.test.ts": "export {};\n",
    "oracle/list/same-table.test.ts": "export {};\n",
  });
  const ready = await fixture.check();
  expect(ready.stderr).toBe("");
  expect(ready.exitCode).toBe(0);
  const readyReport = reportOf((await fixture.check("--report")).stdout);
  expect(readyReport.findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        debtKey: "R3:retiring-replaced:spec/plan.md:same-full",
        category: "pending",
        blocking: false,
      }),
      expect.objectContaining({
        debtKey: "R3:retiring-replaced:spec/plan.md:mixed-old",
        category: "pending",
        blocking: false,
      }),
      expect.objectContaining({
        debtKey: "R3:retiring-replaced:spec/plan.md:same-table",
        category: "pending",
        blocking: false,
      }),
    ]),
  );
}, 120_000);

test("invalid topic-qualified replacements fail R3:retiring-target for wrong topic, self-reference, and retiring target", async () => {
  const wrongTopic = app({
    files: {
      "spec/other.md": "# Other\n\nOther rules.\n\n## Other\n\n- Unrelated rule. · {#unrelated}\n",
      "spec/list.md": "# List\n\nListing rules.\n\n## Listing\n\n- New listing rule. · {#same}\n",
      "spec/plan.md":
        "# Plan\n\nPlanning rules.\n\n## Planning\n\n" +
        "- Old planning rule. · {#same}\n  - State: retiring -> other.md#same\n",
      "oracle/other/unrelated.test.ts": "export {};\n",
      "oracle/list/same.test.ts": "export {};\n",
      "oracle/plan/same.test.ts": "export {};\n",
    },
  });
  const wrongTopicChecked = await wrongTopic.check();
  expect(wrongTopicChecked.exitCode).toBe(1);
  expect(keysOf(wrongTopicChecked.stderr).filter((key) => key.startsWith("R4:topic-shape:"))).toEqual([]);
  expect(keysOf(wrongTopicChecked.stderr).some((key) => key.startsWith("R3:retiring-target:spec/plan.md:same"))).toBe(true);

  const selfRelative = app({
    files: {
      "spec/list.md": "# List\n\nListing rules.\n\n## Listing\n\n- New listing rule. · {#same}\n",
      "spec/plan.md":
        "# Plan\n\nPlanning rules.\n\n## Planning\n\n" +
        "- Old planning rule. · {#same}\n  - State: retiring -> plan.md#same\n",
      "oracle/list/same.test.ts": "export {};\n",
      "oracle/plan/same.test.ts": "export {};\n",
    },
  });
  const selfRelativeChecked = await selfRelative.check();
  expect(selfRelativeChecked.exitCode).toBe(1);
  expect(keysOf(selfRelativeChecked.stderr).filter((key) => key.startsWith("R4:topic-shape:"))).toEqual([]);
  expect(keysOf(selfRelativeChecked.stderr).some((key) => key.startsWith("R3:retiring-target:spec/plan.md:same"))).toBe(true);

  const selfQualified = app({
    files: {
      "spec/list.md": "# List\n\nListing rules.\n\n## Listing\n\n- New listing rule. · {#same}\n",
      "spec/plan.md":
        "# Plan\n\nPlanning rules.\n\n## Planning\n\n" +
        "- Old planning rule. · {#same}\n  - State: retiring -> spec/plan.md#same\n",
      "oracle/list/same.test.ts": "export {};\n",
      "oracle/plan/same.test.ts": "export {};\n",
    },
  });
  const selfQualifiedChecked = await selfQualified.check();
  expect(selfQualifiedChecked.exitCode).toBe(1);
  expect(keysOf(selfQualifiedChecked.stderr).filter((key) => key.startsWith("R4:topic-shape:"))).toEqual([]);
  expect(keysOf(selfQualifiedChecked.stderr).some((key) => key.startsWith("R3:retiring-target:spec/plan.md:same"))).toBe(true);

  const retiringTarget = app({
    files: {
      "spec/old2.md":
        "# Old Two\n\nOld rules.\n\n## Old\n\n" +
        "- Another retiring rule. · {#other}\n  - State: retiring — No longer needed.\n",
      "spec/plan.md":
        "# Plan\n\nPlanning rules.\n\n## Planning\n\n" +
        "- Old planning rule. · {#same}\n  - State: retiring -> old2.md#other\n",
      "oracle/old2/other.test.ts": "export {};\n",
      "oracle/plan/same.test.ts": "export {};\n",
    },
  });
  const retiringChecked = await retiringTarget.check();
  expect(retiringChecked.exitCode).toBe(1);
  expect(keysOf(retiringChecked.stderr).filter((key) => key.startsWith("R4:topic-shape:"))).toEqual([]);
  expect(keysOf(retiringChecked.stderr).some((key) => key.startsWith("R3:retiring-target:spec/plan.md:same"))).toBe(true);

  const tableWrongTopic = app({
    files: {
      "spec/other.md": "# Other\n\nOther rules.\n\n## Other\n\n- Unrelated rule. · {#unrelated}\n",
      "spec/list.md": "# List\n\nListing rules.\n\n## Listing\n\n- New listing rule. · {#same}\n",
      "spec/plan.md":
        "# Plan\n\nPlanning rules.\n\n## Planning\n\n" +
        "| Rule | State |\n| --- | --- |\n" +
        "| Old planning rule. | retiring -> other.md#same · {#same} |\n",
      "oracle/other/unrelated.test.ts": "export {};\n",
      "oracle/list/same.test.ts": "export {};\n",
      "oracle/plan/same.test.ts": "export {};\n",
    },
  });
  const tableChecked = await tableWrongTopic.check();
  expect(tableChecked.exitCode).toBe(1);
  expect(keysOf(tableChecked.stderr).filter((key) => key.startsWith("R4:topic-shape:"))).toEqual([]);
  expect(keysOf(tableChecked.stderr).some((key) => key.startsWith("R3:retiring-target:spec/plan.md:same"))).toBe(true);
}, 120_000);
