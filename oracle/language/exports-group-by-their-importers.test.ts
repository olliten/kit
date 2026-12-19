import { expect, test } from "vitest";
import { exportGroups } from "../../src/core/readings/export-groups.js";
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
