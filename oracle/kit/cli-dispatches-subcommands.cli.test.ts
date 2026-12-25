import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";
import { processes } from "../../src/substrate/adapters/processes.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const KIT_BIN = fileURLToPath(new URL("../../scripts/kit.mjs", import.meta.url));
const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

test("the kit binary prints help, rejects unknown commands with exit code 2, and runs init + status in an app", () => {
  const help = processes.run(processes.node(), [KIT_BIN, "--help"]);
  expect(help.status).toBe(0);
  expect(help.stdout).toContain("Usage: kit <command>");

  const bad = processes.run(processes.node(), [KIT_BIN, "nope"]);
  expect(bad.status).toBe(2);
  expect(bad.stderr).toContain('Unknown kit command "nope"');

  const project = temporaryProjects.open("kit-cli-");
  projects.push(project);
  project.write({
    "package.json": JSON.stringify({ name: "demo-app", type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, skipLibCheck: true, types: [] },
      include: ["src/**/*.ts"],
    }),
    "src/legacy.ts": "export const x = 1;\n",
  });

  const init = processes.run(processes.node(), [KIT_BIN, "init"], project.root);
  expect(init.status).toBe(0);
  expect(init.stdout).toContain("kit/config.md");

  const status = processes.run(processes.node(), [KIT_BIN, "status"], project.root);
  expect(status.status).toBe(0);
  expect(status.stdout).toContain("Kit status (demo-app)");
}, 30_000);
