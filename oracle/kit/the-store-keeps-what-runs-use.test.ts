import { afterEach, expect, test } from "vitest";
import { evidenceStore } from "../../src/substrate/adapters/evidence-store.js";
import { type TemporaryProject, temporaryProjects } from "../substrate/adapters/temporary-project.js";

// Each entry is one size, so the limit says how many entries stay. Runs happen on a clock the test moves forward,
// each an hour after the entries were written, so the order of use is the order the test sets.
const TEXT = "x".repeat(100);
const HOUR = 60 * 60 * 1000;
const projects: TemporaryProject[] = [];
afterEach(() => {
  for (const project of projects.splice(0)) project.dispose();
  Object.assign(globalThis, { Date: WallClock });
});

function store(entries: readonly (readonly [kind: string, key: string])[]): string {
  const project = temporaryProjects.open("kit-store-keeps-");
  projects.push(project);
  const directory = `${project.root}/store`;
  for (const [kind, key] of entries) evidenceStore.write(directory, kind, key, TEXT);
  now = LATER;
  Object.assign(globalThis, { Date: RunClock });
  return directory;
}

// Runs start long after any write, at a fixed time; the store reads the time a run uses an entry from `Date`.
const LATER = 4_102_444_800_000;
const WallClock = Date;
let now = LATER;
class RunClock extends WallClock {
  constructor() {
    super(now);
  }
}
function run(hours: number): void {
  now += hours * HOUR;
}
const kept = (directory: string, kind: string, key: string): boolean => evidenceStore.read(directory, kind, key) !== undefined;

function prune(directory: string, entries: number): void {
  evidenceStore.prune(directory, entries * TEXT.length);
}

test("an entry read by key since keeps its place over one read longer ago", () => {
  const directory = store([["facts", "aa-recent"], ["facts", "bb-older"]]);
  run(1);
  evidenceStore.read(directory, "facts", "bb-older");
  run(1);
  evidenceStore.read(directory, "facts", "aa-recent");

  prune(directory, 1);

  expect(kept(directory, "facts", "aa-recent")).toBe(true);
  expect(kept(directory, "facts", "bb-older")).toBe(false);
});

test("an entry listed by kind since keeps its place over one read by key longer ago", () => {
  const directory = store([["passes", "aa-listed"], ["facts", "bb-read"]]);
  run(1);
  evidenceStore.read(directory, "facts", "bb-read");
  run(1);
  expect(evidenceStore.entries(directory, "passes")).toEqual([TEXT]);

  prune(directory, 1);

  expect(kept(directory, "passes", "aa-listed"), "the entry a run listed last stays").toBe(true);
  expect(kept(directory, "facts", "bb-read"), "the entry used longer ago goes").toBe(false);
});

test("entries no run used go before entries a run used, whenever they were written", () => {
  const directory = store([["facts", "aa-used"], ["facts", "bb-unused"], ["facts", "cc-unused"]]);
  run(1);
  evidenceStore.read(directory, "facts", "aa-used");

  prune(directory, 1);

  expect(kept(directory, "facts", "bb-unused")).toBe(false);
  expect(kept(directory, "facts", "cc-unused")).toBe(false);
  expect(kept(directory, "facts", "aa-used")).toBe(true);
});
