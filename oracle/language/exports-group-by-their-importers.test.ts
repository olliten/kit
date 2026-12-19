import { expect, test } from "vitest";
import { exportGroups } from "../../src/core/readings/export-groups.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { temporaryProjects } from "../substrate/adapters/temporary-project.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

const MODULE = "src/core/readings/mixed.ts";
const importer = (name: string, names: readonly string[]) => ({
  [`src/core/readings/${name}.ts`]:
    `import { ${names.join(", ")} } from "./mixed.js";\nexport const ${name} = [${names.join(", ")}];\n`,
});
const EXPORTS = ["a", "b", "c", "d", "e", "f", "g"].map((name) => `export const ${name}: number = 1;\n`).join("");

test("exports imported together form groups, and a module with two substantial groups is reported with them", () => {
  const snapshot = sourceFixture({
    [MODULE]: EXPORTS,
    ...importer("x", ["a", "b", "c"]),
    ...importer("y", ["a"]),
    ...importer("z", ["d", "e"]),
    ...importer("w", ["d", "f"]),
  });
  expect(exportGroups(snapshot)).toEqual([{ module: MODULE, groups: [["a", "b", "c"], ["d", "e", "f"]] }]);
});

test("a group of fewer than three exports with one importer is not substantial, and one group is no split", () => {
  expect(exportGroups(sourceFixture({ [MODULE]: EXPORTS, ...importer("x", ["a", "b", "c"]), ...importer("z", ["d", "e"]) }))).toEqual([]);
  expect(exportGroups(sourceFixture({ [MODULE]: EXPORTS, ...importer("x", ["a", "b"]), ...importer("z", ["b", "c"]) }))).toEqual([]);
});

test("an export nobody imports is in no group", () => {
  const [found] = exportGroups(sourceFixture({
    [MODULE]: EXPORTS,
    ...importer("x", ["a", "b", "c"]),
    ...importer("z", ["d", "e", "f"]),
  }));
  expect(found?.groups.flat()).not.toContain("g");
});

test("kit check names how many modules could split, and its report lists their groups, never failing on them", async () => {
  const project = temporaryProjects.open("kit-groups-");
  try {
    project.write({
      ".git/HEAD": "ref: refs/heads/main\n",
      "package.json": JSON.stringify({ type: "module" }),
      "tsconfig.json": JSON.stringify({ compilerOptions: {
        target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, skipLibCheck: true, types: [],
      }, include: ["src/**/*.ts"] }),
      "kit/config.md": "```yaml\nroots: {src: src/, spec: spec/, oracle: oracle/}\nterms: spec/terms.md\n```\n",
      "spec/terms.md": "# Terms\n",
      [MODULE]: EXPORTS,
      ...importer("x", ["a", "b", "c"]),
      ...importer("z", ["d", "e", "f"]),
      "baseline.json": "{}",
    });
    const args = ["--root", project.root, "--config", `${project.root}/kit/config.md`, "--baseline", `${project.root}/baseline.json`];
    const checked = await runCheck({ engineRoot: project.root, cwd: project.root, args });
    expect(checked.stdout).toContain("Kit groups: 1 placed modules");
    expect(checked.stderr).not.toContain("groups");
    const report = JSON.parse((await runCheck({ engineRoot: project.root, cwd: project.root, args: [...args, "--report"] })).stdout);
    expect(report.exportGroups).toEqual([{ module: MODULE, groups: [["a", "b", "c"], ["d", "e", "f"]] }]);
  } finally {
    project.dispose();
  }
});
