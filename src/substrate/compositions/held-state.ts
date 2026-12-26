import type { FunctionSpan } from "../../core/primitives/function-span.js";
import { ranState } from "../../core/readings/ran-code.js";
import { KIT_KEY, appPath, heldPath } from "../../core/readings/verdict-reuse.js";
import { compilerWorkspace } from "../adapters/compiler.js";
import { filesystem } from "../adapters/filesystem.js";
import { textFiles } from "../adapters/text-files.js";
import { toolchain } from "../adapters/toolchain.js";

export interface HeldStates {
  state(key: string): string;
  functions(path: string): readonly FunctionSpan[] | undefined;
  // order: read the file system's own time before every read that follows
  since(time: number): void;
  readonly receipt: { readonly read: number; readonly reused: number };
}

export function heldStates(root: string, kit = "", withLines = false): HeldStates {
  let packages: ((path: string) => string) | undefined | null = null;
  let mark = -Infinity;
  const receipt = { read: 0, reused: 0 };
  const states = new Map<string, { readonly id: string; readonly state: string }>();
  const spans = new Map<string, { readonly id: string; readonly spans: readonly FunctionSpan[] }>();
  let last: { readonly path: string; readonly id: string; readonly text: string } | undefined;
  const at = (path: string): string => appPath(root, path);
  const trusted = (path: string): string | undefined => {
    const version = filesystem.version(at(path));
    return version !== undefined && version.changed < mark ? version.id : undefined;
  };
  const text = (path: string, id: string | undefined): string => {
    if (id !== undefined && last?.path === path && last.id === id) return last.text;
    const read = textFiles.read(at(path));
    last = id === undefined ? undefined : { path, id, text: read };
    return read;
  };
  const code = (path: string, id: string | undefined, ran: readonly number[]): string => {
    if (!textFiles.exists(at(path))) return "absent";
    const read = text(path, id);
    return ranState(path, compilerWorkspace.code(path, read), compilerWorkspace.outermostFunctions(path, read), ran, withLines ? read : undefined);
  };
  return {
    state(key) {
      if (key === KIT_KEY) return kit;
      const { path, kind, ran, manifest, package: installed } = heldPath(key);
      if (installed !== undefined) {
        if (packages === null) packages = toolchain.packages(root);
        return packages === undefined ? "unlocked" : packages(installed);
      }
      if (kind) return filesystem.kind(at(path));
      const id = trusted(path);
      const known = id === undefined ? undefined : states.get(key);
      if (known !== undefined && known.id === id) {
        receipt.reused++;
        return known.state;
      }
      receipt.read++;
      const state = manifest ? toolchain.manifest(at(path), root) : ran === undefined ? filesystem.state(at(path)) : code(path, id, ran);
      if (id !== undefined) states.set(key, { id, state });
      return state;
    },
    functions(path) {
      if (!textFiles.exists(at(path))) return undefined;
      const id = trusted(path);
      const known = id === undefined ? undefined : spans.get(path);
      if (known !== undefined && known.id === id) return known.spans;
      const found = compilerWorkspace.outermostFunctions(path, text(path, id));
      if (id !== undefined) spans.set(path, { id, spans: found });
      return found;
    },
    since(time) {
      mark = time;
    },
    receipt,
  };
}
