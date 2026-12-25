import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { initScaffold } from "../../src/core/readings/init-scaffold.js";
import { textFiles } from "../../src/substrate/adapters/text-files.js";
import { initRun } from "../../src/substrate/compositions/init-run.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

test("initScaffold returns starter files for missing paths and skips existing ones", () => {
  const fresh = initScaffold("acme", []);
  expect(fresh.map((file) => file.path)).toEqual(["kit/config.md", "spec/terms.md", "kit/debt/legacy/.scopes"]);
  expect(fresh[0]?.text).toContain("app: acme");
  expect(fresh[0]?.text).toContain("internalIslands: true");
  expect(initScaffold("", ["kit/config.md"]).map((file) => file.path)).toEqual(["spec/terms.md", "kit/debt/legacy/.scopes"]);
});

test("initRun scaffolds missing files using package.json name and never overwrites existing files", async () => {
  const project = temporaryProjects.open("kit-init-");
  projects.push(project);
  project.write({ "package.json": JSON.stringify({ name: "my-app", type: "module" }) });

  const first = await initRun({ engineRoot: project.root, cwd: project.root, args: [] });
  expect(first.exitCode).toBe(0);
  expect(first.stdout).toContain("created kit/config.md, spec/terms.md, kit/debt/legacy/.scopes");
  expect(textFiles.read(join(project.root, "kit/config.md"))).toContain("app: my-app");
  expect(textFiles.read(join(project.root, "spec/terms.md"))).toBe("# Terms\n");
  expect(textFiles.read(join(project.root, "kit/debt/legacy/.scopes"))).toBe("[]\n");

  textFiles.write(join(project.root, "spec/terms.md"), "# Custom Terms\n");
  const second = await initRun({ engineRoot: project.root, cwd: project.root, args: ["--root", project.root] });
  expect(second.exitCode).toBe(0);
  expect(second.stdout).toContain("already initialized");
  expect(textFiles.read(join(project.root, "spec/terms.md"))).toBe("# Custom Terms\n");
});
