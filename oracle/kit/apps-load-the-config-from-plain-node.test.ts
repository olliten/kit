import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { testGroups } from "../../src/core/readings/test-groups.js";
import { testRoots } from "../../src/core/readings/test-roots.js";
import { testDiscovery } from "../../src/substrate/compositions/test-discovery.js";
import { configuration } from "../../src/substrate/compositions/configuration-runner.mjs";
import { sourceLoader } from "../../src/substrate/adapters/source-loader.mjs";
import { temporaryProjects } from "../substrate/adapters/temporary-project.js";

test("an app's script reads the config and test roots the commands read, without a build", async () => {
  const loaded = await configuration();
  const text = readFileSync(new URL("../../self-config.md", import.meta.url), "utf8");
  const read = Reflect.get(loaded, "kitConfig");
  const configured = Reflect.get(loaded, "configuredKit");
  const roots = Reflect.get(loaded, "testRoots");
  if (typeof read !== "function" || typeof configured !== "function" || typeof roots !== "function")
    throw new Error("The configuration runner did not load its readers.");
  expect(configured(DEFAULT_CONFIG, read(text))).toEqual(configuredKit(DEFAULT_CONFIG, kitConfig(text)));
  expect(roots(read(text))).toEqual(testRoots(kitConfig(text)));
  expect(await configuration()).toBe(loaded);
});

test("loading explicit Kit modules does not discover application configuration, environment or PostCSS", async () => {
  const project = temporaryProjects.open("kit-source-loader-bounds-");
  try {
    project.write({
      "package.json": JSON.stringify({ type: "module", postcss: { plugins: { "missing-plugin-that-must-not-load": {} } } }),
      "vite.config.mjs": "throw new Error('Application config must not load.');\n",
      "postcss.config.mjs": "throw new Error('PostCSS discovery must not load.');\n",
      ".env": "VITE_KIT_LOADER_TRAP_X=loaded\n",
      "src/value.ts": "import './style.css';\nexport const value: number = 42;\nexport const leaked = import.meta.env.VITE_KIT_LOADER_TRAP_X;\n",
      "src/style.css": ".fixture { color: red; }\n",
    });
    const loaded = await sourceLoader.load(project.root, ["src/value.ts"]);
    expect(loaded["value"]).toBe(42);
    expect(loaded["leaked"]).toBeUndefined();
  } finally {
    project.dispose();
  }
});

test("an app's script finds the tests kit verify finds and the group each runs in, without copying Kit's rules", async () => {
  const project = temporaryProjects.open("kit-discovery-");
  try {
    project.write({
      "oracle/a/one.test.ts": "export {};\n",
      "oracle/a/helper.ts": "export {};\n",
      "oracle/node_modules/pkg/x.test.ts": "export {};\n",
      "oracle/.hidden/y.test.ts": "export {};\n",
      "spec/b/two.test.mjs": "export {};\n",
    });
    const loaded = await configuration();
    const discover = Reflect.get(loaded, "testDiscovery");
    const groupsOf = Reflect.get(loaded, "testGroups");
    if (typeof discover !== "function" || typeof groupsOf !== "function")
      throw new Error("The configuration runner did not load test discovery and groups.");
    const found: readonly string[] = discover(project.root, ["oracle", "spec"]);
    expect(found).toEqual(["oracle/a/one.test.ts", "spec/b/two.test.mjs"]);
    expect(testDiscovery(project.root, ["oracle", "spec"])).toEqual(found);
    const groups = [
      { id: "spec", command: "x {test}", under: ["spec"] },
      { id: "all", command: "y {test}", under: ["oracle", "spec"] },
    ];
    expect([...groupsOf(found, groups, [])]).toEqual([["oracle/a/one.test.ts", 1], ["spec/b/two.test.mjs", 0]]);
    expect([...testGroups(found, groups, [])]).toEqual([...groupsOf(found, groups, [])]);
  } finally {
    project.dispose();
  }
});
