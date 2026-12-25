import { createHash } from "node:crypto";
import { chromium, type Browser, type BrowserContext } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { browserCapture } from "../../src/substrate/adapters/browser-capture.js";
import { processes } from "../../src/substrate/adapters/processes.js";
import { textFiles } from "../../src/substrate/adapters/text-files.js";
import { browserProofEnvironment, recordBrowserProof } from "../../src/substrate/compositions/browser-proof.js";
import { temporaryProjects } from "../substrate/adapters/temporary-project.js";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

const MODULE = "src/core/readings/greet.ts";
const SOURCE = [
  "export function greet(name: string): string {",
  "  return `hi ${name}`;",
  "}",
  "export function unused(): number {",
  "  return 0;",
  "}",
  "",
].join("\n");
const BUNDLE = [
  "export function greet(name) {",
  "  return `hi ${name}`;",
  "}",
  "export function unused() {",
  "  return 0;",
  "}",
  "document.title = greet('kit');",
  "",
].join("\n");
const SOURCE_MAP = JSON.stringify({
  version: 3,
  sources: ["../src/core/readings/greet.ts", "../node_modules/fake-pkg/index.js"],
  names: [],
  mappings: "AAAA;AACA;AACA;AACA;AACA;AACA;",
});
const FUNCTIONS = [
  {
    file: MODULE,
    name: "greet",
    line: 1,
    id: "greet",
    holder: null,
    lines: 3,
    start: 0,
    end: SOURCE.indexOf("\n}\n") + 2,
  },
  {
    file: MODULE,
    name: "unused",
    line: 4,
    id: "unused",
    holder: null,
    lines: 3,
    start: SOURCE.indexOf("export function unused"),
    end: SOURCE.trimEnd().length,
  },
];

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
});

const test_ = "oracle/topic/idle-search.browser.test.ts";

function setupFixture(project: ReturnType<typeof temporaryProjects.open>, external: readonly string[] = ["https://cdn.example/"]) {
  project.write({
    [MODULE]: SOURCE,
    "node_modules/fake-pkg/index.js": "export const sdk = 1;\n",
    "dist/greet.js": BUNDLE,
    "dist/greet.js.map": SOURCE_MAP,
    "dist/maps.json": JSON.stringify({
      version: 1,
      scripts: [{ scriptHash: sha(BUNDLE), base: "dist", map: "dist/greet.js.map" }],
      external,
    }),
    "functions.json": JSON.stringify({
      version: 1,
      functions: FUNCTIONS,
      sourceHashes: { [MODULE]: sha(SOURCE) },
    }),
  });
}

async function routeApp(context: BrowserContext, extraScript = ""): Promise<void> {
  await context.route("http://app.test/**", async (route) => {
    const url = route.request().url();
    if (url.endsWith("/greet.js")) {
      await route.fulfill({ contentType: "application/javascript", body: BUNDLE });
    } else if (url.endsWith("/unmapped.js")) {
      await route.fulfill({ contentType: "application/javascript", body: "globalThis.__unmapped = 1;\n" });
    } else if (url.endsWith("/worker.js")) {
      await route.fulfill({ contentType: "application/javascript", body: "postMessage('ok');\n" });
    } else {
      await route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><script type="module" src="/greet.js"></script>${extraScript}`,
      });
    }
  });
  await context.route("https://cdn.example/**", async (route) => {
    await route.fulfill({ contentType: "application/javascript", body: "globalThis.__cdn = true;\n" });
  });
}

test("outside kit verify a browser proof writes nothing", async () => {
  const project = temporaryProjects.open("kit-browser-proof-");
  try {
    const context = await browser.newContext();
    const proof = recordBrowserProof(
      await browserCapture.start(context),
      { maps: `${project.root}/map.json` },
      { coverage: undefined, test: undefined, runtime: undefined },
    );
    await proof.done();
    await context.close();
    expect(textFiles.entries(project.root)).toEqual([]);
  } finally {
    project.dispose();
  }
});

test("browserProofEnvironment reads the active kit verify variables", () => {
  const env = browserProofEnvironment();
  expect(env).toEqual({
    coverage: processes.environment("KIT_COVERAGE"),
    test: processes.environment("KIT_TEST"),
    runtime: processes.environment("KIT_RUNTIME"),
    functions: processes.environment("KIT_FUNCTIONS"),
    root: processes.environment("KIT_ROOT"),
  });
});

test("a capture it cannot complete is written incomplete under the test's own directory, never left out", async () => {
  const project = temporaryProjects.open("kit-browser-proof-");
  try {
    const context = await browser.newContext();
    const proof = recordBrowserProof(
      await browserCapture.start(context),
      { maps: `${project.root}/missing.json` },
      { coverage: `${project.root}/runs`, test: test_, runtime: "node-runtime" },
    );
    const page = await context.newPage();
    await page.setContent("<script>function idle() { return 1 } idle()</script>");
    await proof.done();
    await context.close();
    const written = JSON.parse(textFiles.read(`${project.root}/runs/${encodeURIComponent(test_)}/browser-context.json`));
    expect(written).toMatchObject({ complete: false, runtime: "node-runtime" });
  } finally {
    project.dispose();
  }
});

test("captures existing and newly opened pages, attributes served scripts by digest, ignores glue and externals, and writes merged LCOV", async () => {
  const project = temporaryProjects.open("kit-browser-capture-");
  try {
    setupFixture(project);
    const context = await browser.newContext();
    await routeApp(context, '<script src="https://cdn.example/sdk.js"></script>');
    const first = await context.newPage();
    const proof = recordBrowserProof(
      await browserCapture.start(context),
      { maps: "dist/maps.json" },
      {
        coverage: `${project.root}/runs`,
        test: test_,
        runtime: "node-runtime",
        functions: `${project.root}/functions.json`,
        root: project.root,
      },
    );
    await first.goto("http://app.test/");
    expect(await first.title()).toBe("hi kit");
    expect(await first.evaluate(() => 1 + 1)).toBe(2);
    const second = await context.newPage();
    await second.goto("http://app.test/");
    expect(await second.title()).toBe("hi kit");
    await proof.done();
    await context.close();

    const dir = `${project.root}/runs/${encodeURIComponent(test_)}`;
    expect(JSON.parse(textFiles.read(`${dir}/browser-context.json`))).toEqual({
      complete: true,
      loaded: [MODULE],
      runtime: "node-runtime",
    });
    expect(textFiles.read(`${dir}/browser.lcov`)).toBe(
      [`SF:${MODULE}`, "FN:1,greet", "FN:4,unused", "FNDA:2,greet", "FNDA:0,unused", "end_of_record", ""].join("\n"),
    );
  } finally {
    project.dispose();
  }
});

test("fails closed when a page closes early, spawns a worker, runs an unmapped script, or a mapped source differs from its hash", async () => {
  const project = temporaryProjects.open("kit-browser-failclosed-");
  try {
    setupFixture(project);
    const env = (name: string) => ({
      coverage: `${project.root}/runs/${name}`,
      test: test_,
      runtime: "node-runtime",
      functions: `${project.root}/functions.json`,
      root: project.root,
    });

    {
      const context = await browser.newContext();
      await routeApp(context);
      const page = await context.newPage();
      const proof = recordBrowserProof(await browserCapture.start(context), { maps: "dist/maps.json" }, env("closed"));
      await page.goto("http://app.test/");
      await page.close();
      await proof.done();
      await context.close();
      expect(JSON.parse(textFiles.read(`${project.root}/runs/closed/${encodeURIComponent(test_)}/browser-context.json`)).complete).toBe(false);
    }

    {
      const context = await browser.newContext();
      await routeApp(context, '<body><script>new Worker("/worker.js").onmessage = () => { document.documentElement.dataset.worker = "ok"; };</script></body>');
      const page = await context.newPage();
      const proof = recordBrowserProof(await browserCapture.start(context), { maps: "dist/maps.json" }, env("worker"));
      await page.goto("http://app.test/");
      await page.waitForSelector('html[data-worker="ok"]');
      await proof.done();
      await context.close();
      expect(JSON.parse(textFiles.read(`${project.root}/runs/worker/${encodeURIComponent(test_)}/browser-context.json`)).complete).toBe(false);
    }

    {
      const context = await browser.newContext();
      await routeApp(context, '<script src="/unmapped.js"></script>');
      const page = await context.newPage();
      const proof = recordBrowserProof(await browserCapture.start(context), { maps: "dist/maps.json" }, env("unmapped"));
      await page.goto("http://app.test/");
      await proof.done();
      await context.close();
      expect(JSON.parse(textFiles.read(`${project.root}/runs/unmapped/${encodeURIComponent(test_)}/browser-context.json`)).complete).toBe(false);
    }

    {
      project.write({ [MODULE]: `${SOURCE}\n` });
      const context = await browser.newContext();
      await routeApp(context);
      const page = await context.newPage();
      const proof = recordBrowserProof(await browserCapture.start(context), { maps: "dist/maps.json" }, env("tampered"));
      await page.goto("http://app.test/");
      await proof.done();
      await context.close();
      expect(JSON.parse(textFiles.read(`${project.root}/runs/tampered/${encodeURIComponent(test_)}/browser-context.json`)).complete).toBe(false);
    }
  } finally {
    project.dispose();
  }
}, 30_000);

test("fails closed when an out-of-process iframe attaches", async () => {
  const isolated = await chromium.launch({ args: ["--site-per-process"] });
  try {
    const context = await isolated.newContext();
    await context.route("http://app.test/**", (route) =>
      route.fulfill({ contentType: "text/html", body: '<!doctype html><iframe src="http://other.test/"></iframe>' }),
    );
    await context.route("http://other.test/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><script>window.x = 1;</script>" }),
    );
    const page = await context.newPage();
    const session = await browserCapture.start(context);
    await page.goto("http://app.test/", { waitUntil: "load" });
    const captured = await session.take();
    await context.close();
    expect(captured.complete).toBe(false);
  } finally {
    await isolated.close();
  }
});
