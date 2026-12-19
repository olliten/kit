import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";
import { runtimeUnder } from "../../src/core/readings/verdict-reuse.js";
import { verification } from "../../src/core/readings/verification-configuration.js";
import { processes } from "../../src/substrate/adapters/processes.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { runVerify } from "../../src/substrate/compositions/verify-run.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const projects: TemporaryProject[] = [];
const environment = processes.environment;
afterEach(() => {
  Object.assign(processes, { environment });
  for (const project of projects.splice(0)) project.dispose();
});

test("the runtime a pass is kept under takes the named variables' values, an unset one apart from an empty one", () => {
  expect(runtimeUnder("r", {})).toBe("r");
  const runs = runtimeUnder("r", { RUNS: "full" });
  expect(runs).not.toBe("r");
  expect(runtimeUnder("r", { RUNS: "fast" })).not.toBe(runs);
  expect(runtimeUnder("r", { RUNS: undefined })).not.toBe(runtimeUnder("r", { RUNS: "" }));
  expect(runtimeUnder("r", { B: "b", A: "a" })).toBe(runtimeUnder("r", { A: "a", B: "b" }));
  expect(runtimeUnder("s", { RUNS: "full" })).not.toBe(runs);
});

test("verify.env lists variable names, or fails configuration", () => {
  expect(verification({ checks: [], env: ["RUNS", "A_B", "RUNS"] }, []).env).toEqual(["A_B", "RUNS"]);
  for (const env of ["RUNS", ["1X"], ["A-B"], [3]]) expect(() => verification({ checks: [], env }, [])).toThrow("verify.env");
});

const COMMAND = "node node_modules/vitest/vitest.mjs run --pool=forks --poolOptions.forks.isolate=true {tests} " +
  "--coverage.enabled --coverage.all=false --coverage.provider=custom --coverage.customProviderModule={provider} " +
  "--coverage.reporter=lcovonly --coverage.reportOnFailure --coverage.reportsDirectory={dir}";

test("a pass kept under other values of the named variables is run again, one under the same values is reused, and kit check reads only that one", async () => {
  const project = temporaryProjects.open("kit-run-env-");
  projects.push(project);
  project.link(fileURLToPath(new URL("../../node_modules", import.meta.url)), "node_modules");
  project.write({
    ".git/HEAD": "ref: refs/heads/main\n",
    "package.json": JSON.stringify({ type: "module" }),
    "kit/config.md": `\`\`\`yaml\nroots: {src: src/, spec: spec/, oracle: tests/}\nterms: spec/terms.md\nverify:\n  env: [KIT_PROOF_RUNS]\n  checks:\n    - {id: lint, command: node lint.mjs}\n  tests:\n    command: ${COMMAND}\n    under: tests/\n\`\`\`\n`,
    "spec/terms.md": "# Terms\n",
    "lint.mjs": "process.exit(0);\n",
    "tests/a.test.ts": 'import { test } from "vitest";\ntest("a", ({ task }) => { Object.assign(task.meta, { kitMeasures: { "cart.add": { opsH: 5 } } }); });\n',
  });
  let runs: string | undefined = "full";
  Object.assign(processes, { environment: (name: string) => (name === "KIT_PROOF_RUNS" ? runs : environment(name)) });
  const args = ["--root", project.root, "--config", join(project.root, "kit/config.md")];
  const plan = async () => (await runVerify({ engineRoot: project.root, cwd: project.root, args: [...args, "--no-share", "--plan"] })).stdout;
  const measured = async () =>
    JSON.parse((await runCheck({ engineRoot: project.root, cwd: project.root, args: [...args, "--report"] })).stdout).findings
      .flatMap((item: { readonly rule: string; readonly debtKey: string }) => (item.rule === "M" ? [item.debtKey] : []));
  const first = await runVerify({ engineRoot: project.root, cwd: project.root, args: [...args, "--no-share"] });
  expect(first.exitCode, first.stderr).toBe(0);
  expect(await plan()).toBe("reuse lint\nreuse test:tests/a.test.ts\n");
  expect(await measured()).toEqual(["M:measure:tests/a.test.ts:cart.add"]);
  runs = "fast";
  expect(await plan()).toBe("run lint\nrun test:tests/a.test.ts\n");
  expect(await measured()).toEqual([]);
  runs = undefined;
  expect(await plan()).toBe("run lint\nrun test:tests/a.test.ts\n");
  runs = "full";
  expect(await plan()).toBe("reuse lint\nreuse test:tests/a.test.ts\n");
}, 180_000);
