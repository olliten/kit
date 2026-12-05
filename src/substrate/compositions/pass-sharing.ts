import { aheadOf, bytesAfter, shareBytes, sharedPass, sharedPlace, staleRefs, unshared } from "../../core/readings/shared-passes.js";
import { evidenceStore } from "../adapters/evidence-store.js";
import { gitRefs } from "../adapters/git-refs.js";

const ATTEMPTS = 4;

// Which entries of a shared tree a run takes: where each would lie in the store by its path alone, and by its text
// too, null for a path or text not taken; and, where a wanted entry not taken counts as rejected, the place by its
// path that makes it so.
export interface SharedEntries {
  place(path: string): { readonly kind: string; readonly key: string } | null;
  entry(path: string, text: string): { readonly kind: string; readonly key: string } | null;
  readonly rejects?: (path: string) => { readonly kind: string; readonly key: string } | null;
}

const PASSES: SharedEntries = { place: sharedPlace, entry: sharedPass };

// What a reading of the shared refs found: how many entries the store gained and how many it rejected, the first
// ref's tip, the paths its tree holds and their bytes, which a publish starts from, or why nothing could be read.
export type SharedReading =
  | {
      readonly read: number;
      readonly rejected: number;
      readonly tip: string | null;
      readonly held: readonly string[];
      readonly bytes: number;
    }
  | { readonly read: 0; readonly rejected: 0; readonly failure: string };

// Keeps in the store every pass on the refs that the store lacks, the first ref's first, so a pass another clone
// kept is reused as this clone's own. The clone's copies of other days' refs, which no reading asks for again, go.
export const readSharedPasses = (root: string, store: string, refs: readonly string[]): SharedReading =>
  readShared(root, store, refs, PASSES);

// Keeps in the store every entry on the refs it takes that the store lacks, as a reading of passes does.
export function readShared(root: string, store: string, refs: readonly string[], taken: SharedEntries): SharedReading {
  try {
    const tips = refs.map((ref) => gitRefs.read(root, ref));
    gitRefs.forget(root, refs);
    const wanted = new Map<string, { readonly blob: string; readonly path: string }>();
    for (const tip of tips)
      for (const file of tip?.files ?? []) {
        const place = taken.place(file.path);
        if (place !== null && !wanted.has(file.path) && evidenceStore.read(store, place.kind, place.key) === undefined) wanted.set(file.path, file);
      }
    const files = [...wanted.values()];
    const texts = gitRefs.texts(root, files.map((file) => file.blob));
    let read = 0;
    let rejected = 0;
    files.forEach((file, index) => {
      const text = texts[index] ?? "";
      const entry = taken.entry(file.path, text);
      if (entry === null) {
        if ((taken.rejects?.(file.path) ?? null) !== null) rejected++;
        return;
      }
      evidenceStore.write(store, entry.kind, entry.key, text);
      read++;
    });
    const first = tips[0] ?? null;
    return { read, rejected, tip: first?.tip ?? null, ...holding(first) };
  } catch (error) {
    return { read: 0, rejected: 0, failure: error instanceof Error ? error.message : String(error) };
  }
}

// The paths a ref's tree holds and the bytes of their entries.
const holding = (
  tip: { readonly files: readonly { readonly path: string; readonly bytes: number }[] } | null,
): { readonly held: readonly string[]; readonly bytes: number } => ({
  held: tip?.files.map((file) => file.path) ?? [],
  bytes: tip?.files.reduce((total, file) => total + file.bytes, 0) ?? 0,
});

// The ref as a reading or the last addition left it: its tip, the paths its tree holds and their bytes.
export type SeenRef = { readonly tip: string | null; readonly held: readonly string[]; readonly bytes?: number };

// What an addition published, with the ref as it left it, or why nothing was.
type Published =
  | { readonly published: number; readonly tip: string | null; readonly held: readonly string[]; readonly bytes: number }
  | { readonly published: 0; readonly failure: string };

// Deletes from origin, in one push, the day refs under the prefix the ref lies under, of any runtime, dated before
// yesterday: a line saying the deletion was refused or held back, or why the refs could not be listed, or nothing.
// While today is more than a day past the newest day ref, as under a clock set ahead, nothing is deleted. A refusal
// never keeps a run from adding to today's ref.
export function pruneShared(root: string, ref: string): string | null {
  const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
  let listed: string[];
  try {
    listed = gitRefs.list(root, ref.slice(0, ref.lastIndexOf("/")));
  } catch (error) {
    return `Listed no stale refs: ${said(error)}\n`;
  }
  const newest = aheadOf(ref, listed);
  if (newest !== null) return `Deleted no stale refs: the newest is dated ${newest}, more than a day before today\n`;
  const stale = staleRefs(ref, listed);
  try {
    gitRefs.remove(root, stale);
    return null;
  } catch (error) {
    return `Deleted no stale refs: ${stale.length} dated before yesterday, refused: ${said(error)}\n`;
  }
}

// Adds to the ref every pass its tree lacks, as one commit on the tip pushed without force, starting from the tip
// a reading, or the last addition, saw. A moved tip is read again and added on top, a few times: the count
// published with the tip and paths the ref now holds, which the next addition starts from, or why not.
export const publishPasses = (
  root: string,
  ref: string,
  passes: readonly { readonly path: string; readonly text: string }[],
  seen: SeenRef,
): Published => publishShared(root, ref, passes, seen, (count) => `kit verify: ${count} passes\n`, shareBytes());

// Adds to the ref every entry its tree lacks, as an addition of passes does, its commit saying how many it adds.
// An addition that would take the ref past `limit` bytes of entries is not made.
export function publishShared(
  root: string,
  ref: string,
  entries: readonly { readonly path: string; readonly text: string }[],
  seen: SeenRef,
  message: (count: number) => string,
  limit: number,
): Published {
  let tip = seen.tip;
  let held = seen.held;
  let bytes = seen.bytes ?? 0;
  try {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const add = unshared(held, entries);
      if (add.length === 0) return { published: 0, tip, held, bytes };
      const after = bytesAfter(bytes, add);
      if (after > limit)
        return { published: 0, failure: `${ref} would hold ${after} bytes, past the limit of ${limit / shareBytes(1)} megabytes, verify.shareLimit` };
      const advanced = gitRefs.advance(root, ref, tip, add, message(add.length));
      if (advanced !== null) return { published: add.length, tip: advanced, held: [...held, ...add.map((entry) => entry.path)], bytes: after };
      const again = gitRefs.read(root, ref);
      tip = again?.tip ?? null;
      ({ held, bytes } = holding(again));
    }
    return { published: 0, failure: `${ref} moved on each of ${ATTEMPTS} pushes` };
  } catch (error) {
    return { published: 0, failure: error instanceof Error ? error.message : String(error) };
  }
}
