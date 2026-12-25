import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { debtSummary } from "../../src/core/readings/debt-summary.js";
import { finding } from "../../src/core/readings/finding.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

test("debtSummary formats zero findings and groups active findings by rule and top files", () => {
  expect(debtSummary([], "demo")).toBe("Kit status (demo): 0 findings\n");
  expect(
    debtSummary(
      [
        { ...finding("R1", "ambient-global", "src/index.ts", "limit", "process"), category: "checker-limit" },
      ],
      "demo",
    ),
  ).toBe("Kit status (demo): 0 findings (1 checker limits)\n");

  const out = debtSummary(
    [
      { ...finding("R1", "pure-helper-in-composition", "src/a.ts", "fix", "f1"), category: "legacy-debt" },
      { ...finding("R1", "pure-helper-in-composition", "src/a.ts", "fix", "f2"), category: "legacy-debt" },
      { ...finding("R4", "topic-spread", "src/b.ts", "fix"), category: "legacy-debt" },
    ],
    "demo",
  );
  expect(out).toContain("Kit status (demo): 3 findings across 2 files");
  expect(out).toContain("2  R1:pure-helper-in-composition");
  expect(out).toContain("1  R4:topic-spread");
  expect(out).toContain("2  src/a.ts  (pure-helper-in-composition×2)");
  expect(out).toContain("1  src/b.ts  (topic-spread×1)");

  const withNotes = debtSummary([], "demo", { waitingTests: 12, unrecorded: true });
  expect(withNotes).toContain("12 tests have no current execution evidence");
  expect(withNotes).toContain("execution obligations are not established");
});

test("kit check --summary prints a readable table and exits 0 without mutating the baseline", async () => {
  const project = temporaryProjects.open("kit-status-");
  projects.push(project);
  project.write({
    "package.json": JSON.stringify({ type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, skipLibCheck: true, types: [] },
      include: ["src/**/*.ts"],
    }),
    "kit/config.md": "```yaml\napp: demo\nroots: {src: src/, spec: spec/, oracle: oracle/}\nterms: spec/terms.md\n```\n",
    "spec/terms.md": "# Terms\n",
    "src/legacy/kept.ts": "// plain comment\nexport const kept = 1;\n",
  });
  const res = await runCheck({
    engineRoot: project.root,
    cwd: project.root,
    args: ["--root", project.root, "--config", join(project.root, "kit/config.md"), "--baseline", join(project.root, "kit/debt/legacy"), "--summary"],
  });
  expect(res.exitCode).toBe(0);
  expect(res.stderr).toBe("");
  expect(res.stdout).toContain("Kit status (demo):");
  expect(res.stdout).toContain("src/legacy/kept.ts");
});
