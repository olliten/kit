import { afterAll, expect, test } from "vitest";
import type { KitConfig } from "../../src/core/primitives/default-config.js";
import { accessAuthority } from "../../src/core/readings/access-authority.js";
import { authorityGraph } from "../../src/core/readings/authority-graph.js";
import { capabilityContext } from "../../src/core/readings/capability-context.js";
import { constructionCheck } from "../../src/core/readings/construction-check.js";
import { dependencyCheck } from "../../src/core/readings/dependency-check.js";
import { globalAuthority } from "../../src/core/readings/global-authority.js";
import { importAuthority } from "../../src/core/readings/import-authority.js";
import { registrationCheck } from "../../src/core/readings/registration-check.js";
import { zoneAuthorityCheck } from "../../src/core/readings/zone-authority-check.js";
import { projectSnapshot } from "../core/readings/project-snapshot.js";
import { recordedAuthority } from "../substrate/compositions/recorded-authority.js";
import { recordedContracts } from "../substrate/compositions/recorded-contracts.js";
import { recordedImports } from "../substrate/compositions/recorded-imports.js";
import { sourceLoader } from "../../src/substrate/adapters/source-loader.mjs";
import { temporaryProjects } from "../substrate/adapters/temporary-project.js";

function inspect(extra: Readonly<Record<string, string>>, configChange?: Partial<KitConfig>) {
  const config: Partial<KitConfig> = {
    adapters: [
      {
        module: "substrate/adapters/clock",
        export: "clock",
        capability: "clock.read",
        kind: "external",
        zones: ["substrate"],
        contract: { type: "Clock" },
        primitives: ["clock"],
      },
      {
        module: "shell/adapters/render",
        export: "title",
        capability: "dom.render",
        kind: "external",
        zones: ["shell"],
        globals: ["document"],
      },
    ],
    ...configChange,
  };
  const inputs = {
    "src/substrate/adapters/clock.ts":
      "export interface Clock { now(): number; sample(): number; }\n" +
      "export const clock: Clock = { now: () => Date.now(), sample: () => Date.now() };\n",
    "src/shell/adapters/render.ts": "export function title(): string { return document.title; }\n",
    ...extra,
  };
  const facts = {
    ...recordedImports(inputs, config),
    ...recordedAuthority(inputs, config),
    ...recordedContracts(inputs, config),
  };
  const snapshot = {
    ...projectSnapshot(facts, config),
    imports: facts.imports.flatMap((edge) => (edge.target === null ? [] : [{ from: edge.file, to: edge.target }])),
  };
  const context = capabilityContext(snapshot, []);
  const parts = [accessAuthority(snapshot, context), globalAuthority(snapshot, context), importAuthority(snapshot, context)];
  const graph = authorityGraph(snapshot, context, parts, new Set());
  const result = {
    requirements: [...graph.inherited].map(([path, capabilities]) => ({
      path,
      direct: [...(graph.direct.get(path) ?? [])].sort(),
      inherited: [...capabilities].sort(),
    })),
    findings: [
      ...registrationCheck(snapshot, context),
      ...parts.flatMap((part) => part.findings),
      ...zoneAuthorityCheck(snapshot, context, graph),
      ...constructionCheck(snapshot, context.startups),
    ],
  };
  return { snapshot, result };
}

const contracts = temporaryProjects.open("kit-adapter-contracts-");
contracts.write({
  "clock.ts": `export interface Clock {
  now(): number;
  sample(): number;
}

export const clock: Clock = {
  now: () => Date.now(),
  sample: () => Date.now(),
};

throw new Error("The fake must not load the real clock module.");
`,
  "fake-clock.ts": `import type { Clock } from "./clock.js";

export const fakeClock: Clock = {
  now: () => 7,
  sample: () => 7,
};
`,
});
afterAll(() => contracts.dispose());

interface Clock {
  now(): number;
  sample(): number;
}

test("executing the fake does not load the real implementation beside its interface", async () => {
  const loaded = await sourceLoader.load(contracts.root, ["fake-clock.ts"]);
  const fakeClock = loaded["fakeClock"];
  const isClock = (value: unknown): value is Clock =>
    typeof value === "object" && value !== null && typeof Reflect.get(value, "now") === "function";
  if (!isClock(fakeClock)) throw new Error("The fake clock did not load.");
  expect(fakeClock.now()).toBe(7);
  expect(fakeClock.sample()).toBe(7);
  expect(Object.keys(loaded)).toEqual(["fakeClock"]);
});

test("a registered DOM adapter may use its configured raw primitive", () => {
  const { result } = inspect({});
  expect(result.findings.filter((row) => row.path === "src/shell/adapters/render.ts")).toEqual([]);
});

test("one registered adapter owns a multi-operation contract and its implementation", () => {
  const { snapshot, result } = inspect({});
  const contract = snapshot.compiler?.projects
    .flatMap((project) => project.contracts)
    .find((row) => row.file === "src/substrate/adapters/clock.ts" && row.name === "Clock");
  expect(contract?.operations.slice().sort()).toEqual(["now", "sample"]);
  expect(
    result.requirements.find((row) => row.path === "src/substrate/adapters/clock.ts")?.direct,
  ).toEqual(["clock.read"]);
  expect(result.findings.filter((row) => row.path === "src/substrate/adapters/clock.ts")).toEqual(
    [],
  );
});

test("a fake built outside its adapter reaches no authority, but constructing the contract there is a finding", () => {
  const path = "src/substrate/compositions/fake-clock.ts";
  const { snapshot, result } = inspect({
    [path]:
      "import type { Clock } from '../adapters/clock.js';\n" +
      "export const fakeClock: Clock = { now: () => 7, sample: () => 7 };\n",
  });
  expect(snapshot.compiler?.projects.flatMap((project) => project.imports)).toEqual(
    expect.arrayContaining([expect.objectContaining({ file: path, typeOnly: true })]),
  );
  expect(result.requirements.find((row) => row.path === path)).toMatchObject({
    direct: [],
    inherited: [],
  });
  expect(result.findings.filter((row) => row.path === path).map((row) => row.debtKey)).toEqual([
    `R1:contract-construction:${path}:Clock`,
  ]);
});

test("a composition receiving the registered interface gains its capability", () => {
  const path = "src/substrate/compositions/sample.ts";
  const { result } = inspect({
    [path]:
      "import type { Clock } from '../adapters/clock.js';\n" +
      "export function sample(clock: Clock): number { return clock.now(); }\n",
  });
  expect(result.requirements.find((row) => row.path === path)?.direct).toEqual(["clock.read"]);
  expect(result.findings.filter((row) => row.path === path)).toEqual([]);
});

test("a reading cannot import even the type-only capability contract", () => {
  const path = "src/substrate/readings/sample.ts";
  const { snapshot, result } = inspect({
    [path]:
      "import type { Clock } from '../adapters/clock.js';\n" +
      "export function sample(clock: Clock): number { return clock.now(); }\n",
  });
  expect(dependencyCheck(snapshot)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ rule: "R2", path: "substrate/readings/sample" }),
    ]),
  );
  expect(result.findings.filter((row) => row.path === path)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        debtKey: `R1:reading-authority:${path}:clock.read`,
        blocking: true,
      }),
    ]),
  );
});

test("runtime reexports retain the adapter capability transitively", () => {
  const path = "src/core/compositions/run.ts";
  const { result } = inspect({
    "src/substrate/compositions/clock-export.ts": "export { clock } from '../adapters/clock.js';\n",
    [path]:
      "import { clock } from '../../substrate/compositions/clock-export.js';\nexport function run(): number { return clock.now(); }\n",
  });
  expect(result.requirements.find((row) => row.path === path)?.inherited).toEqual(["clock.read"]);
  expect(result.findings.filter((row) => row.path === path)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ debtKey: `R1:zone-authority:${path}:clock.read`, blocking: true }),
    ]),
  );
});

test("a misspelled canonical contract is a finding, never an assumed-pure boundary", () => {
  const { result } = inspect(
    {},
    {
      adapters: [
        {
          module: "substrate/adapters/clock",
          export: "clock",
          capability: "clock.read",
          kind: "external",
          zones: ["substrate"],
          contract: { type: "MissingClock" },
          primitives: ["clock"],
        },
      ],
    },
  );
  expect(result.findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        debtKey: expect.stringContaining("R1:adapter-contract:"),
        blocking: true,
      }),
    ]),
  );
});

test("core cannot host an external adapter even when configuration grants its zone", () => {
  const path = "src/core/adapters/clock.ts";
  const { result } = inspect(
    { [path]: "export function clock(): number { return Date.now(); }\n" },
    {
      adapters: [
        {
          module: "core/adapters/clock",
          export: "clock",
          capability: "clock.read",
          kind: "external",
          zones: ["core"],
          primitives: ["clock"],
        },
      ],
    },
  );
  expect(result.findings.filter((row) => row.path === path)).toEqual(
    expect.arrayContaining([expect.objectContaining({ status: "violation", blocking: true })]),
  );
});

test.each(["adapters", "compositions"])(
  "unregistered raw clock access in %s remains a finding",
  (layer) => {
    const path = `src/substrate/${layer}/unregistered.ts`;
    const { result } = inspect({
      [path]: "export function sample(): number { return Date.now(); }\n",
    });
    expect(result.findings.filter((row) => row.path === path)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          debtKey: expect.stringContaining("R1:raw-primitive:"),
          blocking: true,
        }),
      ]),
    );
  },
);

test.each(["adapters", "compositions"])(
  "unregistered DOM access in %s remains a finding",
  (layer) => {
    const path = `src/shell/${layer}/unregistered.ts`;
    const { result } = inspect({
      [path]: "export function title(): string { return document.title; }\n",
    });
    expect(result.findings.filter((row) => row.path === path)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          debtKey: expect.stringContaining("R1:raw-primitive:"),
          blocking: true,
        }),
      ]),
    );
  },
);

test.each([
  ["zero-arg Intl.DateTimeFormat call", "export function tz(): string { return Intl.DateTimeFormat().resolvedOptions().timeZone; }\n"],
  ["zero-arg new Intl.DateTimeFormat", "export function tz(): string { return new Intl.DateTimeFormat().resolvedOptions().timeZone; }\n"],
  ["locale-only Intl.DateTimeFormat", 'export function tz(): string { return new Intl.DateTimeFormat("en-US").resolvedOptions().timeZone; }\n'],
  ["options object missing timeZone", 'export function tz(): string { return new Intl.DateTimeFormat("en-US", { hour: "2-digit" }).format(new Date(0)); }\n'],
  ["optional timeZone property", 'export function tz(timeZone?: string): string { return new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date(0)); }\n'],
  ["aliased Intl.DateTimeFormat constructor", "export function tz(): string { const DTF = Intl.DateTimeFormat; return DTF().resolvedOptions().timeZone; }\n"],
  ["Date.prototype.getTimezoneOffset", "export function offset(ms: number): number { return new Date(ms).getTimezoneOffset(); }\n"],
])("ambient OS timezone access via %s requires a registered clock adapter", (_, source) => {
  const path = "src/core/readings/local-time.ts";
  const { result } = inspect({ [path]: source });
  expect(result.findings.filter((row) => row.path === path)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        debtKey: `R1:raw-primitive:${path}:clock`,
        blocking: true,
      }),
    ]),
  );
});

test("Intl.DateTimeFormat with an explicit required string timeZone stays pure, and a clock adapter may read ambient timezone", () => {
  const purePath = "src/core/readings/time-format.ts";
  const { result } = inspect({
    [purePath]: [
      "export type TimeFormatOptions = Readonly<Intl.DateTimeFormatOptions> & { readonly timeZone: string };",
      'export function format(ms: number, options: TimeFormatOptions): string { return new Intl.DateTimeFormat("en-GB", options).format(new Date(ms)); }',
      'export function canonical(timeZone: string): string { return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone; }',
      "",
    ].join("\n"),
    "src/substrate/adapters/clock.ts":
      "export interface Clock { now(): number; sample(): number; timeZone(): string; }\n" +
      "export const clock: Clock = { now: () => Date.now(), sample: () => new Date(0).getTimezoneOffset(), timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone };\n",
  });
  expect(result.findings.filter((row) => row.path === purePath)).toEqual([]);
  expect(result.findings.filter((row) => row.path === "src/substrate/adapters/clock.ts")).toEqual([]);
});

