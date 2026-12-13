import { expect, test } from "vitest";
import { configuredKit } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import { accessAuthority } from "../../src/core/readings/access-authority.js";
import { authorityGraph } from "../../src/core/readings/authority-graph.js";
import { WINDOW_AUTHORITY, capabilityContext } from "../../src/core/readings/capability-context.js";
import { globalAuthority } from "../../src/core/readings/global-authority.js";
import { importAuthority } from "../../src/core/readings/import-authority.js";
import { zoneAuthorityCheck } from "../../src/core/readings/zone-authority-check.js";
import { projectSnapshot } from "../core/readings/project-snapshot.js";
import { recordedAuthority } from "../substrate/compositions/recorded-authority.js";
import { recordedImports } from "../substrate/compositions/recorded-imports.js";

type Adapter = NonNullable<KitConfig["adapters"]>[number];

const path = "src/substrate/adapters/page-title.ts";
// The browser driver's page calls, as its declarations name them.
const playwright = {
  "node_modules/playwright-core/package.json": JSON.stringify({ name: "playwright-core", types: "index.d.ts" }),
  "node_modules/playwright-core/index.d.ts":
    "export interface Page {\n" +
    "  evaluate<R>(pageFunction: () => R | Promise<R>): Promise<R>;\n" +
    "  addInitScript(script: () => unknown): Promise<void>;\n" +
    "}\n",
};
const row = (globals: readonly string[], module = "substrate/adapters/page-title"): Adapter => ({
  module,
  export: "pageTitle",
  capability: "page.read",
  kind: "external",
  zones: ["substrate"],
  contract: { type: "PageTitle" },
  globals: [...globals],
});
// An adapter whose operation runs `body` inside the page, beside `outside`, which runs in the adapter's own process.
const adapter = (body: string, outside = "", init = ""): string =>
  "import type { Page } from 'playwright-core';\n" +
  "export interface PageTitle { read(page: Page): Promise<string>; }\n" +
  `${init}\n` +
  "export const pageTitle: PageTitle = {\n" +
  `  read: async (page) => { ${outside} return page.evaluate(() => ${body}); },\n` +
  "};\n";

// The facts and authority of a compiled fixture: what the global, access and zone checks find in `at`, and the
// capabilities it holds. A fixture that doesn't compile throws.
function inspect(files: Readonly<Record<string, string>>, adapters: readonly Adapter[], at = path) {
  const config = { adapters: [...adapters] };
  const inputs = { ...playwright, ...files };
  const facts = { ...recordedImports(inputs, config), ...recordedAuthority(inputs, config) };
  const snapshot = projectSnapshot(facts, config);
  const context = capabilityContext(snapshot, []);
  const parts = [accessAuthority(snapshot, context), globalAuthority(snapshot, context), importAuthority(snapshot, context)];
  const graph = authorityGraph(snapshot, context, parts, new Set());
  return {
    keys: [...parts.flatMap((part) => part.findings), ...zoneAuthorityCheck(snapshot, context, graph)]
      .filter((finding) => finding.path === at)
      .map((finding) => finding.debtKey),
    inherited: [...(graph.inherited.get(at) ?? [])],
  };
}

test.each([
  [["document"], "document.title"],
  [["document"], "globalThis.document.title"],
  [["globalThis.document"], "document.title"],
  [["globalThis.document"], "globalThis.document.title"],
  [["document", "HTMLInputElement"], "document.activeElement instanceof HTMLInputElement ? 'input' : document.title"],
  [["document"], "JSON.stringify([Math.max(1, document.title.length)])"],
])("page code declared on its adapter's row %j, however it is spelled, is no finding: %s", (globals, body) => {
  expect(inspect({ [path]: adapter(body) }, [row(globals)]).keys).toEqual([]);
});

test.each(["document.title + navigator.userAgent", "document.title + globalThis.navigator.userAgent"])(
  "a global the page code names that its adapter's row does not declare is a finding: %s",
  (body) => {
    expect(inspect({ [path]: adapter(body) }, [row(["document"])]).keys).toEqual([
      `R1:realm-global:${path}:navigator`,
    ]);
  },
);

test("another adapter's declaration neither covers page code nor charges it with that adapter's capability", () => {
  const other = { ...row(["navigator"], "substrate/adapters/agent"), export: "agent", capability: "agent.read" };
  const result = inspect(
    {
      [path]: adapter("document.title + navigator.userAgent"),
      "src/substrate/adapters/agent.ts": "export function agent(): string { return navigator.userAgent; }\n",
    },
    [row(["document"]), other],
  );
  expect(result.keys).toEqual([`R1:realm-global:${path}:navigator`]);
});

test("an init script, and a function the adapter names from its own file, are page code too", () => {
  const init = "const install = (): void => { globalThis.document.title = 'ready'; };\n" +
    "export const seed = (page: Page): Promise<void> => page.addInitScript(install);";
  expect(inspect({ [path]: adapter("'title'", "", init) }, [row([])]).keys).toEqual([
    `R1:realm-global:${path}:document`,
  ]);
});

test("page code holds no authority in the adapter's own process, whose zone keeps its rules", () => {
  const inPage = inspect({ [path]: adapter("document.title") }, [row(["document"])]);
  expect(inPage.inherited).not.toContain(WINDOW_AUTHORITY);
  const outside = inspect({ [path]: adapter("'title'", "void document.title;") }, [row(["document"])]);
  expect(outside.inherited).toContain(WINDOW_AUTHORITY);
  expect(outside.keys).toContain(`R1:window-authority:${path}`);
  expect(outside.keys.some((key) => key.startsWith("R1:realm-global:"))).toBe(false);
});

test("code outside a registered adapter keeps today's rules, even inside the page", () => {
  const composition = "src/substrate/compositions/read-agent.ts";
  const result = inspect(
    {
      [composition]:
        "import type { Page } from 'playwright-core';\n" +
        "export function readAgent(page: Page): Promise<string> { return page.evaluate(() => navigator.userAgent); }\n",
    },
    [],
    composition,
  );
  expect(result.keys.some((key) => key.startsWith("R1:realm-global:"))).toBe(false);
  expect(result.inherited).toContain(WINDOW_AUTHORITY);
});

// Page code whose source the adapter's file doesn't hold can't be checked against its row, so it is a finding
// rather than code checked as the adapter's own process.
test.each([
  ["a function the operation is handed", "", "page.evaluate(script)"],
  ["a function a call builds", "const sent = (): (() => string) => () => 'title';", "page.evaluate(sent())"],
  ["a function another file holds", "import { title } from '../primitives/title-script.js';", "page.evaluate(title)"],
])("page code the adapter hands over as %s is unresolved", (_, head, call) => {
  const source =
    "import type { Page } from 'playwright-core';\n" +
    `${head}\n` +
    "export interface PageTitle { read(page: Page, script: () => string): Promise<string>; }\n" +
    `export const pageTitle: PageTitle = { read: async (page, script) => { void script; return ${call}; } };\n`;
  const keys = inspect(
    { [path]: source, "src/substrate/primitives/title-script.ts": "export const title = (): string => 'title';\n" },
    [row([])],
  ).keys;
  expect(keys.filter((key) => key.startsWith(`R1:realm-unresolved:${path}:`))).toHaveLength(1);
});

test("page code outside a registered adapter is never unresolved", () => {
  const composition = "src/substrate/compositions/read-title.ts";
  const keys = inspect(
    {
      [composition]:
        "import type { Page } from 'playwright-core';\n" +
        "export function readTitle(page: Page, script: () => string): Promise<string> { return page.evaluate(script); }\n",
    },
    [],
    composition,
  ).keys;
  expect(keys.some((key) => key.startsWith("R1:realm-unresolved:"))).toBe(false);
});

// A module of page scripts, which a proof hands to the page: its row declares the whole file page code.
const scripts = "src/shell/adapters/notice-script.ts";
const scriptRow = (globals: readonly string[], realm?: "page"): Adapter => ({
  module: "shell/adapters/notice-script",
  export: "noticeScript",
  capability: "notice.observe",
  kind: "external",
  zones: ["shell"],
  contract: { type: "NoticeScript" },
  globals: [...globals],
  ...(realm === undefined ? {} : { realm }),
});
const script = (body: string, head = ""): string =>
  `${head}\n` +
  "export interface NoticeScript { readonly install: () => void; }\n" +
  `export const noticeScript: NoticeScript = { install: () => { ${body} } };\n`;
const watch = "new MutationObserver(() => {}).observe(globalThis.document.body, { childList: true }); void document.title;";

test("a row declaring realm: page makes its whole module page code, checked against that row in either spelling", () => {
  const declared = inspect({ [scripts]: script(watch) }, [scriptRow(["globalThis.document", "globalThis.MutationObserver"], "page")], scripts);
  expect(declared.keys).toEqual([]);
  expect(declared.inherited).not.toContain(WINDOW_AUTHORITY);
  expect(inspect({ [scripts]: script(watch) }, [scriptRow(["document"], "page")], scripts).keys).toEqual([
    `R1:realm-global:${scripts}:MutationObserver`,
  ]);
  const process = inspect({ [scripts]: script(watch) }, [scriptRow(["document"])], scripts);
  expect(process.keys.some((key) => key.startsWith("R1:realm-"))).toBe(false);
  expect(process.inherited).toContain(WINDOW_AUTHORITY);
});

test("a page-code module imports nothing at runtime but a primitive's data", () => {
  const files = {
    "src/shell/primitives/notice-id.ts": "export const NOTICE: string = 'notice';\n",
    "src/shell/compositions/notice-text.ts": "export function noticeText(): string { return 'text'; }\n",
  };
  const head =
    "import { NOTICE } from '../primitives/notice-id.js';\n" +
    "import type { noticeText } from '../compositions/notice-text.js';\n" +
    "import { noticeText as text } from '../compositions/notice-text.js';\n" +
    "type Text = typeof noticeText;";
  const keys = inspect(
    { ...files, [scripts]: script("void document.getElementById(NOTICE); void text(); const t: Text | null = null; void t;", head) },
    [scriptRow(["document"], "page")],
    scripts,
  ).keys;
  expect(keys).toEqual([`R1:realm-import:${scripts}:src/shell/compositions/notice-text.ts`]);
});

test("an adapter row's realm is page or absent", () => {
  const roots = { src: "src/", spec: "spec/", oracle: "oracle/" };
  const row = { module: "src/shell/adapters/notice-script", export: "noticeScript", capability: "notice", kind: "external", zones: ["shell"] };
  expect(configuredKit(DEFAULT_CONFIG, { roots, adapters: [{ ...row, realm: "page" }] }).adapters?.[0]?.realm).toBe("page");
  expect(configuredKit(DEFAULT_CONFIG, { roots, adapters: [row] }).adapters?.[0]).not.toHaveProperty("realm");
  expect(() => configuredKit(DEFAULT_CONFIG, { roots, adapters: [{ ...row, realm: "worker" }] })).toThrow(/^adapters\[0\]: /);
});
