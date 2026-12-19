import type { KitConfig } from "../../../src/core/primitives/default-config.js";
import { type TestReach, testReach } from "../../../src/substrate/compositions/test-reach.js";
import { openProgram } from "./program-fixture.js";

export function recordedReach(
  files: Readonly<Record<string, string>>,
  test: string,
  config: Partial<KitConfig> = {},
): Omit<TestReach, "uses"> {
  const { scope, importTarget } = openProgram(files, config);
  const file = scope.program.getSourceFiles().find((sf) => scope.local(sf.fileName) === test);
  if (file === undefined) throw new Error(`${test} is not in the fixture's program`);
  const { reached, whole, declarations } = testReach(scope.checker, new Set([...scope.source, test]), scope.local, importTarget)(file);
  return { reached, whole, declarations };
}
