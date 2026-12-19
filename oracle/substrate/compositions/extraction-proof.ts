import { DEFAULT_CONFIG, type KitConfig } from "../../../src/core/primitives/default-config.js";
import type { Snapshot } from "../../../src/core/primitives/snapshot.js";
import { evidenceStore } from "../../../src/substrate/adapters/evidence-store.js";
import { type ExtractionReceipt, readSnapshot, readStoredSnapshot } from "../../../src/substrate/compositions/read-snapshot.js";
import { SMALL_APP, SMALL_IGNORE } from "../../core/primitives/small-app.js";
import { type TemporaryProject, temporaryProjects } from "../adapters/temporary-project.js";

export const SMALL_CONFIG: KitConfig = { ...DEFAULT_CONFIG, ignore: SMALL_IGNORE };

export interface SmallApp {
  readonly root: string;
  readonly store: string;
  put(path: string, text: string): void;
  remove(path: string): void;
  stored(engine?: string, config?: KitConfig): { readonly snapshot: Snapshot; readonly receipt: ExtractionReceipt };
  fresh(): Snapshot;
  corrupt(): void;
  dispose(): void;
}

export function smallApp(files: Readonly<Record<string, string>> = SMALL_APP, shared?: string): SmallApp {
  const project: TemporaryProject = temporaryProjects.open("kit-small-");
  const app = `${project.root}/app`;
  const store = shared ?? `${project.root}/store`;
  project.write(Object.fromEntries(Object.entries(files).map(([path, text]) => [`app/${path}`, text])));
  let unreadable = false;
  const reuse = {
    read: (kind: string, key: string) => {
      const text = evidenceStore.read(store, kind, key);
      return unreadable && text !== undefined ? "{" : text;
    },
    write: (kind: string, key: string, text: string) => evidenceStore.write(store, kind, key, text),
    entries: (kind: string) => evidenceStore.entries(store, kind).map((text) => (unreadable ? "{" : text)),
  };
  return {
    root: app,
    store,
    put: (path, text) => project.write({ [`app/${path}`]: text }),
    remove: (path) => project.remove(`app/${path}`),
    stored: (engine = "proof", config = SMALL_CONFIG) => readStoredSnapshot(app, config, { reuse, engine }),
    fresh: () => readSnapshot(app, SMALL_CONFIG),
    corrupt: () => {
      unreadable = true;
    },
    dispose: () => project.dispose(),
  };
}
