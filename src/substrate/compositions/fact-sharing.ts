import { factKind, factPlace, sharedFact } from "../../core/readings/shared-facts.js";
import { keptUnder, sharedPass, sharedPath, sharedPlace } from "../../core/readings/shared-passes.js";
import { evidenceStore } from "../adapters/evidence-store.js";
import { type SeenRef, type SharedEntries, type SharedReading, publishShared, pruneShared, readShared } from "./pass-sharing.js";

// A shared fact is taken only in the shape a read writes and under the key a fact computed here would have: a
// file's or a project's facts lie under the key of the inputs they are read from, which a read here asks for only
// when its inputs are the same, and a reach under the key its states give. Any other entry at a fact's place is
// rejected.
const FACTS: SharedEntries = {
  place: factPlace,
  entry(path, text) {
    const fact = sharedFact(path, text);
    return fact === null || !keptUnder(text, fact) ? null : fact;
  },
  rejects: factPlace,
};

// The passes and the facts on the shared refs, as `kit verify` takes them in one reading.
export const PASSES_AND_FACTS: SharedEntries = {
  place: (path) => sharedPlace(path) ?? factPlace(path),
  entry: (path, text) => sharedPass(path, text) ?? FACTS.entry(path, text),
  rejects: factPlace,
};

// Keeps in the store the facts on the refs that it lacks, before a read asks it for them.
export const readSharedFacts = (root: string, store: string, refs: readonly string[]): SharedReading =>
  readShared(root, store, refs, FACTS);

// The store as a read takes it, noting each fact the read computes and writes, as today's ref would hold it; a
// fact the store already had, or read from a ref, is never noted.
export function notingFacts(store: string): {
  readonly reuse: ReturnType<typeof evidenceStore.at>;
  readonly computed: readonly { readonly path: string; readonly text: string }[];
} {
  const computed: { path: string; text: string }[] = [];
  const reuse = evidenceStore.at(store);
  return {
    computed,
    reuse: {
      ...reuse,
      write(kind, key, text) {
        reuse.write(kind, key, text);
        if (factKind(kind)) computed.push({ path: sharedPath(kind, key), text });
      },
    },
  };
}

// Deletes the day refs dated before yesterday, then adds to today's ref the computed facts its tree lacks, from the
// tip the reading saw, up to `limit` bytes of entries: a line saying a deletion was refused, a line saying why no
// facts could be added, or nothing.
export function publishFacts(
  root: string,
  ref: string,
  facts: readonly { readonly path: string; readonly text: string }[],
  seen: SeenRef,
  limit: number,
): string[] {
  const pruned = pruneShared(root, ref);
  const result = publishShared(root, ref, facts, seen, (count) => `kit: ${count} facts\n`, limit);
  return [...(pruned === null ? [] : [pruned]), ...("failure" in result ? [`Published no facts: ${result.failure}\n`] : [])];
}
