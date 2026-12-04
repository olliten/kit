import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";
import { sourceLoader } from "../../src/substrate/adapters/source-loader.mjs";
import { runNewProof } from "../../src/substrate/compositions/new-proof-run.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const engine = resolve(import.meta.dirname, "../..");
const anchor = "one-receipt-is-retained";
const bare = `oracle/receipts/${anchor}.test.ts`;
const variant = `oracle/receipts/${anchor}.replay.test.ts`;

const fixture: Readonly<Record<string, string>> = {
  "kit/config.md": [
    "```yaml",
    "app: receipts",
    "roots:",
    "  src: src/",
    "  spec: spec/",
    "  oracle: oracle/",
    "terms: spec/terms.md",
    "legacy-areas:",
    "  - spec/history.md",
    "ignore:",
    "  - spec/drafts",
    "```",
    "",
  ].join("\n"),
  "spec/terms.md": "# Terms\n",
  "spec/receipts.md": `# Receipts\n\n- One receipt is retained. · {#${anchor}}\n`,
  // A legacy claim with no Implementation or Proof rows, outside the binder's claim-proof checks.
  "spec/history.md":
    "# History\n\n- Old receipts are kept for a year · {#old-receipts-are-kept}\n  - The year counts from the day of the sale.\n",
  "spec/archive/sealed.md": "# Sealed\n\n- Archived receipts are sealed. · {#archived-receipts-are-sealed}\n",
  // A claim alone in a nested topic folder: the binder names a proof by one topic segment, so it binds no test.
  "spec/archive/vault.md": "# Vault\n\n- Vaulted receipts are locked. · {#vaulted-receipts-are-locked}\n",
  "spec/ledger.md": "# Ledger\n\n- Archived receipts are sealed. · {#archived-receipts-are-sealed}\n",
  // An ignored spec folder is never read, so its claim is no claim.
  "spec/drafts/draft.md": "# Draft\n\n- A drafted receipt. · {#a-drafted-receipt}\n",
};

// Every path in the project, so a refusal is seen to write nothing.
const paths = (project: TemporaryProject): string[] =>
  readdirSync(project.root, { recursive: true, encoding: "utf8" }).sort();

async function withProject(run: (project: TemporaryProject) => Promise<void>): Promise<void> {
  const project = temporaryProjects.open("kit-new-proof-in-process-");
  try {
    project.write(fixture);
    await run(project);
  } finally {
    project.dispose();
  }
}

// `kit new proof`, called as the launcher calls it, from the project as the working directory.
const newProof = (project: TemporaryProject, args: readonly string[]) =>
  runNewProof({ engineRoot: engine, args: ["proof", ...args, "--root", ".", "--config", "kit/config.md"], cwd: project.root });

test("the kit-new launcher runs its command only when node was started with it", () => {
  const launcher = new URL("../../scripts/kit-new.mjs", import.meta.url).href;
  expect(sourceLoader.isMain(launcher, join(engine, "scripts/kit-new.mjs"))).toBe(true);
  expect(sourceLoader.isMain(launcher, join(engine, "scripts/kit-refs.mjs"))).toBe(false);
});

test("a topic claim gets its failing test at the binder's path, with and without a variant", async () => {
  await withProject(async (project) => {
    expect(await newProof(project, [anchor])).toEqual({ stdout: `${bare}\n`, stderr: "", exitCode: 0 });
    expect(await newProof(project, [anchor, "replay"])).toEqual({ stdout: `${variant}\n`, stderr: "", exitCode: 0 });
    for (const path of [bare, variant]) {
      const text = readFileSync(join(project.root, path), "utf8");
      expect(text).toContain('from "vitest"');
      expect(text).toContain("throw new Error(");
    }
  });
});

test("an absolute root and config, and the engine root by default, find the same claim", async () => {
  await withProject(async (project) => {
    const config = join(project.root, "kit/config.md");
    const absolute = await runNewProof({ engineRoot: engine, args: ["proof", anchor, "--root", project.root, "--config", config], cwd: engine });
    expect(absolute).toEqual({ stdout: `${bare}\n`, stderr: "", exitCode: 0 });
    const defaulted = await runNewProof({ engineRoot: project.root, args: ["proof", anchor, "abs", "--config", config], cwd: engine });
    expect(defaulted).toEqual({ stdout: `oracle/receipts/${anchor}.abs.test.ts\n`, stderr: "", exitCode: 0 });
  });
});

test("every claim the binder cannot bind, and every existing file, is refused without writing", async () => {
  await withProject(async (project) => {
    expect((await newProof(project, [anchor])).exitCode).toBe(0);
    const written = 'import { test } from "vitest";\n\ntest("a receipt is retained", () => {});\n';
    project.write({ [bare]: written });
    for (const { args, reason } of [
      { args: [anchor], reason: /exist/u },
      { args: ["no-such-claim"], reason: /no-such-claim/u },
      { args: ["a-drafted-receipt"], reason: /a-drafted-receipt/u },
      { args: ["old-receipts-are-kept"], reason: /legacy/u },
      { args: ["archived-receipts-are-sealed"], reason: /archived-receipts-are-sealed/u },
      { args: ["archived-receipts-are-sealed", "nested"], reason: /archived-receipts-are-sealed/u },
      { args: [anchor, "bad..variant"], reason: /variant/u },
    ]) {
      const refused = await newProof(project, args);
      expect(refused.exitCode, args.join(" ")).toBe(1);
      expect(refused.stdout).toBe("");
      expect(refused.stderr).toMatch(reason);
    }
    expect(readFileSync(join(project.root, bare), "utf8")).toBe(written);
  });
});

test("a malformed command answers with its usage, and a different root needs its config", async () => {
  await withProject(async (project) => {
    const run = (args: string[]) => runNewProof({ engineRoot: engine, args, cwd: project.root });
    for (const args of [["test", anchor], ["proof"], ["proof", anchor, "a", "b"], ["proof", anchor, "--force"]])
      expect((await run(args)).stderr, args.join(" ")).toMatch(/Usage: kit new proof/u);
    const rootOnly = await run(["proof", anchor, "--root", "."]);
    expect(rootOnly.exitCode).toBe(1);
    expect(rootOnly.stderr).toMatch(/--config/u);
  });
});

test("a --root or --config with no value after it is a malformed command and writes nothing", async () => {
  await withProject(async (project) => {
    const before = paths(project);
    for (const args of [
      ["proof", anchor, "--root"],
      ["proof", anchor, "--config"],
      ["proof", anchor, "--root", ".", "--config"],
      ["proof", anchor, "--config", "kit/config.md", "--root"],
    ]) {
      const refused = await runNewProof({ engineRoot: engine, args, cwd: project.root });
      expect(refused.exitCode, args.join(" ")).toBe(1);
      expect(refused.stdout, args.join(" ")).toBe("");
      expect(refused.stderr, args.join(" ")).toMatch(/Usage: kit new proof/u);
      expect(paths(project)).toEqual(before);
    }
    expect(existsSync(join(engine, "oracle/receipts"))).toBe(false);
  });
});

test("a claim alone in a nested topic folder takes no test, since the binder binds no path to it", async () => {
  await withProject(async (project) => {
    const before = paths(project);
    const nested = await newProof(project, ["vaulted-receipts-are-locked"]);
    expect(nested.exitCode).toBe(1);
    expect(nested.stdout).toBe("");
    expect(nested.stderr).toContain("The binder cannot bind oracle/archive/vault/vaulted-receipts-are-locked.test.ts");
    expect(paths(project)).toEqual(before);
  });
});
