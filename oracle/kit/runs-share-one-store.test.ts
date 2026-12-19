import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { evidenceStore } from "../../src/substrate/adapters/evidence-store.js";
import { processes } from "../../src/substrate/adapters/processes.js";
import { textFiles } from "../../src/substrate/adapters/text-files.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
});

function store(): { readonly root: string; readonly at: string } {
  const project = temporaryProjects.open("kit-shared-store-");
  projects.push(project);
  return { root: project.root, at: join(project.root, "store") };
}

test("an entry being written is never listed, read or evicted, and eviction takes the least recently used first", () => {
  const { at } = store();
  evidenceStore.write(at, "verdicts/a", "k1", "one");
  evidenceStore.write(at, "verdicts/a", "k2", "two");
  const pending = join(at, "verdicts/a/k3/k3.json.4242.tmp");
  textFiles.directory(join(at, "verdicts/a/k3"));
  textFiles.write(pending, '{"half');
  expect(evidenceStore.entries(at, "verdicts/a").sort()).toEqual(["one", "two"]);
  expect(evidenceStore.newest(at, "verdicts/a").map((entry) => entry.key).sort()).toEqual(["k1", "k2"]);
  evidenceStore.prune(at, 3);
  expect(evidenceStore.entries(at, "verdicts/a")).toHaveLength(1);
  evidenceStore.prune(at, 0);
  expect(evidenceStore.entries(at, "verdicts/a")).toEqual([]);
  expect(textFiles.read(pending)).toBe('{"half');
});

test("listing and evicting beside another process that writes and evicts never fails", async () => {
  const { root, at } = store();
  const writer = join(root, "writer.mjs");
  textFiles.write(writer, [
    'import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";',
    "const [store] = process.argv.slice(2);",
    "const end = Date.now() + 2500;",
    "for (let n = 0; Date.now() < end; n++) {",
    "  const dir = `${store}/verdicts/w/${String(n % 50).padStart(2, '0')}`;",
    "  mkdirSync(dir, { recursive: true });",
    "  const path = `${dir}/${n % 50}.json`;",
    "  writeFileSync(`${path}.${process.pid}.tmp`, String(n));",
    "  renameSync(`${path}.${process.pid}.tmp`, path);",
    "  if (n % 3 === 0) rmSync(path, { force: true });",
    "}",
    "",
  ].join("\n"));
  const running = processes.shells([{ line: `node writer.mjs ${at}`, env: {} }], root);
  const failures: string[] = [];
  for (let round = 0; round < 400; round++) {
    try {
      evidenceStore.entries(at, "verdicts/w");
      for (const entry of evidenceStore.newest(at, "verdicts/w")) entry.text();
      evidenceStore.prune(at, round % 2 === 0 ? 0 : 1 << 20);
    } catch (error) {
      failures.push(String(error));
    }
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  const [done] = await running;
  expect(done?.status, done?.stderr).toBe(0);
  expect(failures).toEqual([]);
}, 60_000);
