import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { processes } from "../../src/substrate/adapters/processes.js";
import { temporaryProjects } from "../substrate/adapters/temporary-project.js";

const ENGINE = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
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

function setupBundle(project: ReturnType<typeof temporaryProjects.open>): void {
  project.write({
    [MODULE]: SOURCE,
    "node_modules/fake-pkg/index.js": "export const sdk = 1;\n",
    "dist/greet.js": BUNDLE,
    "dist/greet.js.map": SOURCE_MAP,
    "dist/maps.json": JSON.stringify({
      version: 1,
      scripts: [{ scriptHash: sha(BUNDLE), base: "dist", map: "dist/greet.js.map" }],
      external: ["https://cdn.example/"],
    }),
  });
}

test("end-to-end kit/browser export typechecks, attributes Chromium runs in kit verify, credits kit check, and invalidates when mapped source changes", async () => {
  const project = temporaryProjects.open("kit-browser-e2e-");
  const proofPath = "oracle/greetings/greets.test.ts";
  try {
    project.link(ENGINE, "node_modules/kit");
    project.link(join(ENGINE, "node_modules/playwright-core"), "node_modules/playwright-core");
    project.link(join(ENGINE, "node_modules/vitest"), "node_modules/vitest");
    project.link(join(ENGINE, "node_modules/@vitest"), "node_modules/@vitest");
    project.link(join(ENGINE, "node_modules/@types"), "node_modules/@types");
    setupBundle(project);
    project.write({
      ".git/HEAD": "ref: refs/heads/main\n",
      "package.json": JSON.stringify({ type: "module" }),
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          types: ["node"],
        },
        include: ["src/**/*.ts", "oracle/**/*.ts"],
      }),
      "kit/config.md": [
        "```yaml",
        "roots: {src: src/, spec: spec/, oracle: oracle/}",
        "packages:",
        "  - name: vitest",
        "    capabilities: [test-runner]",
        "    entrypointExports: [expect, test]",
        "  - name: playwright-core",
        "    capabilities: [browser-driving]",
        "  - name: kit/browser",
        "    capabilities: [browser-driving, filesystem]",
        "verify:",
        "  checks: []",
        "  tests:",
        `    command: node ${join(ENGINE, "scripts/kit-proof.mjs")} run --pool=forks --poolOptions.forks.isolate=true {tests} --coverage.enabled --coverage.all=false --coverage.provider=custom --coverage.customProviderModule={provider} --coverage.reporter=lcovonly --coverage.reportOnFailure --coverage.reportsDirectory={dir}`,
        "    under: oracle/",
        "    contexts: [browser]",
        "```",
        "",
      ].join("\n"),
      "spec/terms.md": "# Terms\n\n- **greet** — greets a caller.\n  - Role: derived\n  - Zone: core\n  - From: []\n",
      "spec/greetings.md": "# Greetings\n\nGreetings.\n\n## Greet\n\n- A greeting formats a name ({{greet}}). · {#greets}\n",
      [proofPath]: [
        "import { expect, test } from 'vitest';",
        "import { chromium } from 'playwright-core';",
        "import { browserProof } from 'kit/browser';",
        `const bundle = ${JSON.stringify(BUNDLE)};`,
        "test('runs greet in Chromium', async () => {",
        "  const browser = await chromium.launch();",
        "  try {",
        "    const context = await browser.newContext();",
        "    await context.route('http://app.test/**', async (route) => {",
        "      if (route.request().url().endsWith('/greet.js'))",
        "        await route.fulfill({ contentType: 'application/javascript', body: bundle });",
        "      else",
        "        await route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type=\"module\" src=\"/greet.js\"></script>' });",
        "    });",
        "    const proof = await browserProof(context, { maps: 'dist/maps.json' });",
        "    const page = await context.newPage();",
        "    await page.goto('http://app.test/');",
        "    expect(await page.title()).toBe('hi kit');",
        "    await proof.done();",
        "    await context.close();",
        "  } finally {",
        "    await browser.close();",
        "  }",
        "});",
        "",
      ].join("\n"),
    });

    const tsc = processes.run(processes.node(), [join(ENGINE, "node_modules/typescript/bin/tsc"), "--noEmit", "-p", "tsconfig.json"], project.root);
    expect(tsc.status, `${tsc.stdout}${tsc.stderr}`).toBe(0);

    const [plain] = await processes.shells(
      [
        {
          line: `${JSON.stringify(processes.node())} -e ${JSON.stringify("import('kit/browser').then(async ({ browserProof }) => { const p = await browserProof({}, { maps: 'dist/maps.json' }); await p.done(); })")}`,
          env: { KIT_COVERAGE: "", KIT_TEST: "", KIT_RUNTIME: "", KIT_FUNCTIONS: "", KIT_ROOT: "" },
        },
      ],
      project.root,
    );
    expect(plain?.status, `${plain?.stdout}${plain?.stderr}`).toBe(0);

    const verifyArgs = [join(ENGINE, "scripts/kit-verify.mjs"), "--root", project.root, "--config", join(project.root, "kit/config.md")];
    const firstVerify = processes.run(processes.node(), verifyArgs, project.root);
    expect(firstVerify.status, `${firstVerify.stdout}${firstVerify.stderr}`).toBe(0);
    expect(firstVerify.stdout).toContain(`passed test:${proofPath}`);

    const check = processes.run(
      processes.node(),
      [
        join(ENGINE, "scripts/kit-check.mjs"),
        "--root",
        project.root,
        "--config",
        join(project.root, "kit/config.md"),
        "--baseline",
        join(project.root, "kit/debt"),
        "--report",
      ],
      project.root,
    );
    expect(check.stdout, `exit=${check.status} stderr=${check.stderr}`).not.toBe("");
    const findings: readonly { readonly debtKey: string }[] = JSON.parse(check.stdout).findings;
    const keys = findings.map((item) => item.debtKey);
    expect(keys).not.toContain(`R4:ungoverned-function:${MODULE}:greet`);
    expect(keys).toContain(`R4:ungoverned-function:${MODULE}:unused`);

    const secondVerify = processes.run(processes.node(), verifyArgs, project.root);
    expect(secondVerify.status, `${secondVerify.stdout}${secondVerify.stderr}`).toBe(0);
    expect(secondVerify.stdout).toContain(`reused test:${proofPath}`);

    project.write({ [MODULE]: `${SOURCE}\n` });
    const thirdVerify = processes.run(processes.node(), verifyArgs, project.root);
    expect(thirdVerify.status, `${thirdVerify.stdout}${thirdVerify.stderr}`).toBe(0);
    expect(thirdVerify.stdout).toContain(`passed test:${proofPath}`);
    expect(thirdVerify.stdout).not.toContain(`reused test:${proofPath}`);
  } finally {
    project.dispose();
  }
}, 120_000);

test("single-test verify mode reads per-test browser.lcov alongside runner coverage", () => {
  const project = temporaryProjects.open("kit-browser-single-");
  const proofPath = "oracle/greetings/greets.test.ts";
  try {
    setupBundle(project);
    project.write({
      ".git/HEAD": "ref: refs/heads/main\n",
      "package.json": JSON.stringify({ type: "module" }),
      "tsconfig.json": JSON.stringify({
        compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true, types: [] },
        include: ["src/**/*.ts"],
      }),
      "kit/config.md": [
        "```yaml",
        "roots: {src: src/, spec: spec/, oracle: oracle/}",
        "verify:",
        "  checks: []",
        "  tests:",
        "    command: node --experimental-strip-types --no-warnings --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination={dir}/lcov.info {test}",
        "    under: oracle/",
        "    contexts: [browser]",
        "```",
        "",
      ].join("\n"),
      "spec/terms.md": "# Terms\n\n- **greet** — greets a caller.\n  - Role: derived\n  - Zone: core\n  - From: []\n",
      "spec/greetings.md": "# Greetings\n\nGreetings.\n\n## Greet\n\n- A greeting formats a name ({{greet}}). · {#greets}\n",
      [proofPath]: [
        "import { writeFileSync } from 'node:fs';",
        "import { join } from 'node:path';",
        "import { test } from 'node:test';",
        "test('writes per-test browser coverage', () => {",
        "  const dir = join(process.env.KIT_COVERAGE ?? '', encodeURIComponent(process.env.KIT_TEST ?? ''));",
        `  writeFileSync(join(dir, 'browser.lcov'), ${JSON.stringify(`SF:${MODULE}\nFN:1,greet\nFN:4,unused\nFNDA:1,greet\nFNDA:0,unused\nend_of_record\n`)});`,
        `  writeFileSync(join(dir, 'browser-context.json'), JSON.stringify({ complete: true, loaded: [${JSON.stringify(MODULE)}], runtime: process.env.KIT_RUNTIME }));`,
        "});",
        "",
      ].join("\n"),
    });
    const verify = processes.run(
      processes.node(),
      [join(ENGINE, "scripts/kit-verify.mjs"), "--root", project.root, "--config", join(project.root, "kit/config.md")],
      project.root,
    );
    expect(verify.status, `${verify.stdout}${verify.stderr}`).toBe(0);
    const check = processes.run(
      processes.node(),
      [
        join(ENGINE, "scripts/kit-check.mjs"),
        "--root",
        project.root,
        "--config",
        join(project.root, "kit/config.md"),
        "--baseline",
        join(project.root, "kit/debt"),
        "--report",
      ],
      project.root,
    );
    const findings: readonly { readonly debtKey: string }[] = JSON.parse(check.stdout).findings;
    const keys = findings.map((item) => item.debtKey);
    expect(keys).not.toContain(`R4:ungoverned-function:${MODULE}:greet`);
    expect(keys).toContain(`R4:ungoverned-function:${MODULE}:unused`);
  } finally {
    project.dispose();
  }
}, 120_000);
