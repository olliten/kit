import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { configuredKit } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import type { Snapshot } from "../../src/core/primitives/snapshot.js";
import { engagedRules, scopedRunFindings } from "../../src/core/readings/rule-switch.js";
import { runCheck } from "../../src/substrate/compositions/check-run.js";
import { projectSnapshot } from "../core/readings/project-snapshot.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";
import { recordedFunctions } from "../substrate/compositions/recorded-functions.js";

const engine = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

const roots = { src: "src/", spec: "spec/", oracle: "oracle/" };
const reason = "Browser modules execute under Chromium coverage, not Node unit coverage.";

test("browser: off validates valid and invalid run-rule shapes and keeps rules engaged", () => {
  const config = configuredKit(DEFAULT_CONFIG, {
    roots,
    rules: {
      "ungoverned-function": { browser: "off", reason },
      "excerpt-cohesion": { browser: "off", reason },
    },
  });
  expect(config.rules).toEqual({
    "ungoverned-function": { browser: "off", reason },
    "excerpt-cohesion": { browser: "off", reason },
  });
  expect(engagedRules(config)).toEqual(["ungoverned-function", "excerpt-cohesion"]);
  expect(engagedRules({ ...DEFAULT_CONFIG, rules: { "ungoverned-function": { off: reason } } })).toEqual([
    "excerpt-cohesion",
  ]);

  const findings = [
    { debtKey: "R4:ungoverned-function:src/shell/compositions/page.ts:render", path: "src/shell/compositions/page.ts" },
    { debtKey: "R4:ungoverned-function:src/core/readings/calc.ts:calc", path: "src/core/readings/calc.ts" },
    { debtKey: "R4:excerpt-cohesion:src/shell/compositions/page.ts:c:render", path: "src/shell/compositions/page.ts" },
  ];
  expect(
    scopedRunFindings(
      findings,
      { ...DEFAULT_CONFIG, rules: { "ungoverned-function": { browser: "off", reason } } },
      new Set(["src/shell/compositions/page.ts"]),
    ).map((item) => item.debtKey),
  ).toEqual([
    "R4:ungoverned-function:src/core/readings/calc.ts:calc",
    "R4:excerpt-cohesion:src/shell/compositions/page.ts:c:render",
  ]);

  const read = (rules: unknown) => () => configuredKit(DEFAULT_CONFIG, { roots, rules });
  expect(read({ "ungoverned-function": { off: reason, browser: "off", reason } })).toThrow(/^rules\.ungoverned-function:/);
  expect(read({ "ungoverned-function": { off: reason, browser: "off" } })).toThrow(/^rules\.ungoverned-function:/);
  expect(read({ "ungoverned-function": { off: reason, reason: "extra" } })).toThrow(/^rules\.ungoverned-function:/);
  expect(read({ "ungoverned-function": { browser: "on", reason } })).toThrow(/^rules\.ungoverned-function\.browser:/);
  expect(read({ "ungoverned-function": { browser: false, reason } })).toThrow(/^rules\.ungoverned-function\.browser:/);
  expect(read({ "ungoverned-function": { reason } })).toThrow(/^rules\.ungoverned-function\.browser:/);
  expect(read({ "ungoverned-function": { browser: "off" } })).toThrow(/^rules\.ungoverned-function\.reason:/);
  expect(read({ "ungoverned-function": { browser: "off", reason: "  " } })).toThrow(/^rules\.ungoverned-function\.reason:/);
  expect(read({ "excerpt-cohesion": { browser: "off", reason, until: "later" } })).toThrow(
    /^rules\.excerpt-cohesion\.until is not a key Kit reads\./,
  );
});

test("gate skips browser-driving modules for browser: off while enforcing non-browser modules", () => {
  const driver = "src/substrate/adapters/driver.ts";
  const core = "src/core/readings/calc.ts";
  const facts = recordedFunctions({
    [driver]: "export function launch(): number { return 1; }\nexport function close(): number { return 2; }\n",
    [core]: "export function sum(n: number): number { return n + 1; }\n",
  });
  const baseConfig: Partial<KitConfig> = {
    adapters: [
      {
        module: "substrate/adapters/driver",
        export: "launch",
        capability: "browser-driving",
        kind: "external",
        zones: ["substrate"],
      },
    ],
    rules: {
      "ungoverned-function": { browser: "off", reason },
    },
  };
  const snapshot: Snapshot = {
    ...projectSnapshot(facts, baseConfig),
    files: [
      { path: driver, type: "source" },
      { path: core, type: "source" },
      { path: "oracle/app/works.test.ts", type: "test" },
    ],
    claims: [{ file: "spec/app.md", anchor: "works", line: 1, terms: ["driver", "calc"] }],
    terms: [
      {
        term: "driver",
        meaning: "browser driver",
        retired: [],
        line: 1,
        metadata: { kind: "module", role: "adapter", zone: "substrate", references: [] },
      },
      {
        term: "calc",
        meaning: "calculation",
        retired: [],
        line: 2,
        metadata: { kind: "module", role: "derived", zone: "core", references: [] },
      },
    ],
    runs: { tests: {}, contexts: {} },
  };
  const result = gate(snapshot, snapshot.config);
  expect(result.browserModules).toEqual([driver]);
  expect(
    result.findings
      .filter((item) => item.debtKey.startsWith("R4:ungoverned-function:"))
      .map((item) => item.path),
  ).toEqual([core]);
});

test("browser: off skips Window-authority and contract-holding modules, prints reason, and preserves browser debt on tighten", async () => {
  const project = temporaryProjects.open("kit-browser-rule-switch-");
  projects.push(project);
  project.write({
    ".git/HEAD": "ref: refs/heads/main\n",
    "package.json": JSON.stringify({ type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        target: "ES2022",
        lib: ["ES2022", "DOM"],
        module: "NodeNext",
        moduleResolution: "NodeNext",
        types: [],
        skipLibCheck: true,
        noEmit: true,
      },
      include: ["src/**/*.ts"],
    }),
    "kit/config.md": [
      "```yaml",
      "roots:",
      "  src: src/",
      "  spec: spec/",
      "  oracle: oracle/",
      "terms: spec/terms.md",
      "legacy-areas: []",
      "packages: []",
      "adapters:",
      "  - module: shell/adapters/dom-port",
      "    export: domPort",
      "    capability: ui.dom",
      "    kind: external",
      "    zones: [shell]",
      "    contract: {type: DomPort}",
      "    globals: [document]",
      "rules:",
      `  ungoverned-function: {browser: "off", reason: "${reason}"}`,
      "verify:",
      "  checks: []",
      "  tests:",
      "    command: run {test} {dir}",
      "    under: [oracle/]",
      "```",
      "",
    ].join("\n"),
    "spec/terms.md": [
      "# Terms",
      "",
      "- **calc** — pure core calculation.",
      "  - Role: derived",
      "  - Zone: core",
      "  - From: []",
      "- **dom-port** — DOM document access.",
      "  - Role: adapter",
      "  - Zone: shell",
      "  - Of: []",
      "- **page** — page composition taking the DOM contract.",
      "  - Role: composition",
      "  - Zone: shell",
      "  - Of: {{dom-port}}",
      "",
    ].join("\n"),
    "spec/app.md": [
      "# App",
      "",
      "App promises.",
      "",
      "## Rendering",
      "",
      "- A page renders and calculates ({{dom-port}}, {{page}}, {{calc}}). · {#renders}",
      "",
    ].join("\n"),
    "src/shell/adapters/dom-port.ts": [
      "export interface DomPort { readonly title: () => string; }",
      "export const domPort: DomPort = { title: () => document.title };",
      "",
    ].join("\n"),
    "src/shell/compositions/page.ts": [
      'import type { DomPort } from "../adapters/dom-port.js";',
      "export function page(port: DomPort): string { return port.title(); }",
      "",
    ].join("\n"),
    "src/core/readings/calc.ts": "export function calc(n: number): number { return n + 1; }\n",
    "oracle/app/renders.test.ts": [
      'import { calc } from "../../src/core/readings/calc.js";',
      'import { domPort } from "../../src/shell/adapters/dom-port.js";',
      'import { page } from "../../src/shell/compositions/page.js";',
      "export const checked = [calc(1), page(domPort)];",
      "",
    ].join("\n"),
    "kit/debt.json": "{}\n",
  });

  const check = (...flags: string[]) =>
    runCheck({
      engineRoot: engine,
      args: [
        "--root",
        project.root,
        "--config",
        join(project.root, "kit/config.md"),
        "--baseline",
        join(project.root, "kit/debt.json"),
        ...flags,
      ],
      cwd: project.root,
    });

  const report: { findings: { debtKey: string; category: string }[] } = JSON.parse((await check("--report")).stdout);
  const ungoverned = report.findings
    .filter((item) => item.debtKey.startsWith("R4:ungoverned-function:"))
    .map((item) => item.debtKey);
  expect(ungoverned).toEqual(["R4:ungoverned-function:src/core/readings/calc.ts:calc"]);

  const browserDebt = "R4:ungoverned-function:src/shell/compositions/page.ts:page";
  const staleCoreDebt = "R4:ungoverned-function:src/core/readings/calc.ts:removed";
  const liveCoreDebt = "R4:ungoverned-function:src/core/readings/calc.ts:calc";
  const otherDebt = report.findings
    .filter((item) => item.category === "legacy-debt" || item.category === "proof-debt")
    .map((item) => item.debtKey);
  project.write({
    "kit/debt.json":
      JSON.stringify(
        Object.fromEntries([...new Set([...otherDebt, browserDebt, staleCoreDebt, liveCoreDebt])].sort().map((key) => [key, null])),
        null,
        2,
      ) + "\n",
  });

  const tightened = await check("--tighten");
  expect(tightened.exitCode, tightened.stderr).toBe(0);
  expect(tightened.stdout).toContain(`Kit runs: ungoverned-function is switched off on browser modules: ${reason}\n`);
  const kept = Object.keys(JSON.parse(readFileSync(join(project.root, "kit/debt.json"), "utf8"))).sort();
  expect(kept).toContain(browserDebt);
  expect(kept).toContain(liveCoreDebt);
  expect(kept).not.toContain(staleCoreDebt);
}, 120_000);
