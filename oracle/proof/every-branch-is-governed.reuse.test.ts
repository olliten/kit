import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { heldStates } from "../../src/substrate/compositions/held-state.js";
import { runVerify } from "../../src/substrate/compositions/verify-run.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

const moduleSource = (aboveBody: string, gap: string, usedBody: string, belowBody: string) =>
  `export function above() {\n${aboveBody}\n}\n${gap}export function used(flag) {\n${usedBody}\n}\nexport function below() {\n${belowBody}\n}\n`;

test("heldStates with line sensitivity invalidates shifted line numbers while preserving unrun-below reuse", () => {
  const project = temporaryProjects.open("kit-branch-lines-");
  projects.push(project);
  const path = "src/core/readings/guard.ts";
  const base = moduleSource("  return 0;", "", "  return flag ? 1 : 0;", "  return 2;");
  const shiftedBlankAbove = moduleSource("  return 0;", "\n\n\n\n", "  return flag ? 1 : 0;", "  return 2;");
  const shiftedUnrunAbove = moduleSource("  const a = 1;\n  const b = 2;\n  const c = 3;\n  return a + b + c;", "", "  return flag ? 1 : 0;", "  return 2;");
  const shiftedInside = moduleSource("  return 0;", "", "\n  return flag ? 1 : 0;", "  return 2;");
  const unrunBelowEdited = moduleSource("  return 0;", "", "  return flag ? 1 : 0;", "  return 20;");
  const sameLineComment = moduleSource("  return 0;", "", "  return flag ? 1 : 0; // note", "  return 2;");
  const stateOf = (text: string, withLines: boolean): string => {
    project.write({ [path]: text });
    return heldStates(project.root, "", withLines).state(`${path}#ran:1`);
  };

  const baseDefault = stateOf(base, false);
  const baseWithLines = stateOf(base, true);
  expect(baseDefault).toMatch(/^ran:/);
  expect(baseWithLines).toMatch(/^ran-lines:/);
  expect(baseWithLines).not.toBe(baseDefault);

  expect(stateOf(shiftedBlankAbove, false)).toBe(baseDefault);
  expect(stateOf(shiftedUnrunAbove, false)).toBe(baseDefault);

  expect(stateOf(shiftedBlankAbove, true)).not.toBe(baseWithLines);
  expect(stateOf(shiftedUnrunAbove, true)).not.toBe(baseWithLines);
  expect(stateOf(shiftedInside, true)).not.toBe(baseWithLines);

  expect(stateOf(unrunBelowEdited, true)).toBe(baseWithLines);
  expect(stateOf(sameLineComment, true)).toBe(baseWithLines);
});

test("under proofs.branches: true, inserting lines above an unchanged function invalidates verdict reuse", async () => {
  const project = temporaryProjects.open("kit-branch-reuse-");
  projects.push(project);
  const coverage = "node --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination={dir}/lcov.info {test}";
  project.write({
    ".git/HEAD": "ref: refs/heads/main\n",
    "package.json": JSON.stringify({ type: "module" }),
    "kit/config.md": [
      "```yaml",
      "roots: {src: src/, spec: spec/, oracle: oracle/}",
      "proofs:",
      "  branches: true",
      "verify:",
      "  checks: []",
      "  tests:",
      `    command: ${coverage}`,
      "    under: tests/",
      "```",
      "",
    ].join("\n"),
    "lib/m.mjs": moduleSource("  return 0;", "", "  return flag ? 1 : 0;", "  return 2;"),
    "tests/guard.test.mjs":
      'import { test } from "node:test";\nimport { used } from "../lib/m.mjs";\ntest("guard", () => { if (used(true) !== 1) throw new Error("no"); });\n',
  });
  const config = join(project.root, "kit/config.md");
  const verify = (...flags: string[]) =>
    runVerify({ engineRoot: project.root, args: ["--root", project.root, "--config", config, ...flags], cwd: project.root });
  const planned = async () => (await verify("--plan")).stdout;

  expect((await verify()).exitCode).toBe(0);
  expect(await planned()).toBe("reuse test:tests/guard.test.mjs\n");

  const beforeWithLines = heldStates(project.root, "", true).state("lib/m.mjs#ran:1");
  const beforeWithoutLines = heldStates(project.root, "", false).state("lib/m.mjs#ran:1");
  expect(beforeWithLines).toMatch(/^ran-lines:/);
  expect(beforeWithoutLines).toMatch(/^ran:/);

  project.write({ "lib/m.mjs": moduleSource("  return 0;", "\n\n\n\n", "  return flag ? 1 : 0;", "  return 2;") });
  expect(heldStates(project.root, "", true).state("lib/m.mjs#ran:1")).not.toBe(beforeWithLines);
  expect(heldStates(project.root, "", false).state("lib/m.mjs#ran:1")).toBe(beforeWithoutLines);
  expect(await planned()).toBe("run test:tests/guard.test.mjs\n");

  expect((await verify()).exitCode).toBe(0);
  expect(await planned()).toBe("reuse test:tests/guard.test.mjs\n");
  project.write({ "lib/m.mjs": moduleSource("  return 0;", "\n\n\n\n", "  return flag ? 1 : 0;", "  return 20;") });
  expect(await planned()).toBe("reuse test:tests/guard.test.mjs\n");
}, 120_000);
