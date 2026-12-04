import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { expect, test } from "vitest";
import { processes } from "../../src/substrate/adapters/processes.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const engine = resolve(import.meta.dirname, "../..");
const anchor = "one-receipt-is-retained";
const existing = "oracle/receipts/receipts-are-counted.test.ts";
const bare = `oracle/receipts/${anchor}.test.ts`;
const variant = `oracle/receipts/${anchor}.replay.test.ts`;

const fixture: Readonly<Record<string, string>> = {
  "package.json": '{"type":"module"}\n',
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
    "```",
    "",
  ].join("\n"),
  "spec/terms.md": "# Terms\n",
  "spec/receipts.md": [
    "# Receipts",
    "",
    "- Receipts are counted. · {#receipts-are-counted}",
    `- One receipt is retained. · {#${anchor}}`,
    "",
  ].join("\n"),
  // A legacy claim with no Implementation or Proof rows, outside the binder's claim-proof checks.
  "spec/history.md": [
    "# History",
    "",
    "- Old receipts are kept for a year · {#old-receipts-are-kept}",
    "  - The year counts from the day of the sale.",
    "",
  ].join("\n"),
  "spec/archive.md": ["# Archive", "", "- Archived receipts are sealed. · {#archived-receipts-are-sealed}", ""].join("\n"),
  "spec/ledger.md": ["# Ledger", "", "- Archived receipts are sealed. · {#archived-receipts-are-sealed}", ""].join("\n"),
  [existing]: 'import { expect, test } from "vitest";\n\ntest("receipts are counted", () => {\n  expect(1 + 1).toBe(2);\n});\n',
  "src/receipts.ts": "export const receipts = 0;\n",
};

// Every file and directory of the project with its content, apart from the linked packages.
function contents(project: TemporaryProject): Record<string, string | null> {
  const found: Record<string, string | null> = {};
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const key = relative(project.root, path);
      if (key === "node_modules") continue;
      if (entry.isDirectory()) {
        found[`${key}/`] = null;
        walk(path);
      } else found[key] = readFileSync(path, "utf8");
    }
  };
  walk(project.root);
  return found;
}

function withProject(run: (project: TemporaryProject) => void): void {
  const project = temporaryProjects.open("kit-new-proof-");
  try {
    project.write(fixture);
    project.link(join(engine, "node_modules"), "node_modules");
    run(project);
  } finally {
    project.dispose();
  }
}

// `kit new proof <anchor> [variant]`, run through the real launcher against the temporary project.
const newProof = (project: TemporaryProject, args: readonly string[]) => {
  const result = processes.run(
    processes.node(),
    [join(engine, "scripts/kit-new.mjs"), "proof", ...args, "--root", project.root, "--config", join(project.root, "kit/config.md")],
    project.root,
  );
  expect(result.stderr).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/u);
  return result;
};

// The project's tests, run by Kit's proof runner, as file -> status.
function proofs(project: TemporaryProject, files: readonly string[] = []): { status: number | null; report: unknown; byFile: Record<string, string> } {
  const reports = temporaryProjects.open("kit-new-proof-report-");
  try {
    const output = join(reports.root, "report.json");
    const result = processes.run(
      processes.node(),
      [join(engine, "scripts/kit-proof.mjs"), "run", ...files, "--pool=forks", "--reporter=json", `--outputFile=${output}`],
      project.root,
    );
    if (!existsSync(output)) throw new Error(`The proof runner wrote no report: ${result.stdout}${result.stderr}`);
    const report = JSON.parse(readFileSync(output, "utf8"));
    const byFile: Record<string, string> = Object.fromEntries(
      report.testResults.map(({ name, status }: { name: string; status: string }) => [relative(project.root, name), status]),
    );
    return { status: result.status, report, byFile };
  } finally {
    reports.dispose();
  }
}

test("a topic claim gets exactly one new test at the binder's path and name, with and without a variant", () => {
  withProject((project) => {
    const before = contents(project);
    const first = newProof(project, [anchor]);
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toContain(bare);
    expect(contents(project)).toEqual({ ...before, [bare]: expect.any(String) });

    const afterFirst = contents(project);
    const second = newProof(project, [anchor, "replay"]);
    expect(second.status, second.stderr).toBe(0);
    expect(second.stdout).toContain(variant);
    expect(contents(project)).toEqual({ ...afterFirst, [variant]: expect.any(String) });
  });
});

test("a test for a claim with no proof folder yet starts its topic folder under the proof root", () => {
  withProject((project) => {
    project.remove("oracle/receipts");
    const before = contents(project);
    const result = newProof(project, [anchor]);
    expect(result.status, result.stderr).toBe(0);
    expect(contents(project)).toEqual({ ...before, "oracle/receipts/": null, [bare]: expect.any(String) });
  });
});

test("the new test fails until its proof is written, so an empty proof never passes", () => {
  withProject((project) => {
    expect(newProof(project, [anchor]).status).toBe(0);
    expect(newProof(project, [anchor, "replay"]).status).toBe(0);
    for (const file of [bare, variant]) {
      const run = proofs(project, [file]);
      expect(run.status).not.toBe(0);
      expect(run.report).toMatchObject({ numTotalTests: 1, numFailedTests: 1, numPassedTests: 0 });
      expect(run.byFile).toEqual({ [file]: "failed" });
    }
  });
}, 120_000);

test("a second run for the same claim and variant refuses and keeps the existing file byte for byte", () => {
  withProject((project) => {
    expect(newProof(project, [anchor]).status).toBe(0);
    expect(newProof(project, [anchor, "replay"]).status).toBe(0);
    const written = 'import { test } from "vitest";\n\ntest("a receipt is retained", () => {});\n';
    project.write({ [bare]: written });
    const before = contents(project);
    for (const args of [[anchor], [anchor, "replay"]]) {
      const again = newProof(project, args);
      expect(again.status).not.toBe(0);
      expect(again.status).not.toBe(null);
      expect(again.stderr).toMatch(/exist/u);
      expect(contents(project)).toEqual(before);
    }
    expect(readFileSync(join(project.root, bare), "utf8")).toBe(written);
  });
});

test("a claim the binder cannot bind is refused and creates no file or directory", () => {
  withProject((project) => {
    const before = contents(project);
    for (const { args, reason } of [
      { args: ["no-such-claim"], reason: /no-such-claim/u },
      { args: ["old-receipts-are-kept"], reason: /legacy/u },
      { args: ["archived-receipts-are-sealed"], reason: /archived-receipts-are-sealed/u },
      { args: [anchor, "bad..variant"], reason: /variant/u },
    ]) {
      const refused = newProof(project, args);
      expect(refused.status, args.join(" ")).not.toBe(0);
      expect(refused.status).not.toBe(null);
      expect(refused.stderr).toMatch(reason);
      expect(contents(project)).toEqual(before);
    }
    expect(existsSync(join(project.root, "oracle/history"))).toBe(false);
    expect(existsSync(join(project.root, "oracle/archive"))).toBe(false);
    expect(existsSync(join(project.root, "oracle/ledger"))).toBe(false);
  });
});

test("existing tests keep running as before alongside the new ones", () => {
  withProject((project) => {
    const before = proofs(project);
    expect(before.status).toBe(0);
    expect(before.byFile).toEqual({ [existing]: "passed" });

    expect(newProof(project, [anchor]).status).toBe(0);
    expect(newProof(project, [anchor, "replay"]).status).toBe(0);
    const after = proofs(project);
    expect(after.status).not.toBe(0);
    expect(after.byFile).toEqual({ [existing]: "passed", [bare]: "failed", [variant]: "failed" });
    expect(after.report).toMatchObject({ numTotalTests: 3, numPassedTests: 1, numFailedTests: 2 });
  });
}, 120_000);
