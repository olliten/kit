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
  mark(directory: string): void;
  readonly receipt: { readonly read: number; readonly reused: number };
}

export function heldStates(root: string, kit = "", withLines = false): HeldStates {
  let packages: ((path: string) => string) | undefined | null = null;
  let mark = -Infinity;
  const receipt = { read: 0, reused: 0 };
  const states = new Map<string, { readonly id: string; readonly state: string }>();
  type Parsed = {
    readonly id: string;
    readonly text: string;
    tokens?: ReturnType<typeof compilerWorkspace.code>;
    spans?: readonly FunctionSpan[];
  };
  const files = new Map<string, Parsed>();
  const at = (path: string): string => appPath(root, path);
  const trusted = (path: string): string | undefined => {
    const version = filesystem.version(at(path));
    return version !== undefined && version.changed < mark ? version.id : undefined;
  };
  const read = (path: string, id: string | undefined): Parsed | { readonly text: string } => {
    if (id === undefined) return { text: textFiles.read(at(path)) };
    const known = files.get(path);
    if (known !== undefined && known.id === id) return known;
    const entry: Parsed = { id, text: textFiles.read(at(path)) };
    files.set(path, entry);
    return entry;
  };
  const spansOf = (path: string, entry: Parsed | { readonly text: string }): readonly FunctionSpan[] => {
    if ("id" in entry) return (entry.spans ??= compilerWorkspace.outermostFunctions(path, entry.text));
    return compilerWorkspace.outermostFunctions(path, entry.text);
  };
  const code = (path: string, id: string | undefined, ran: readonly number[]): string => {
    if (!textFiles.exists(at(path))) return "absent";
    const entry = read(path, id);
    const tokens = "id" in entry
      ? (entry.tokens ??= compilerWorkspace.code(path, entry.text))
      : compilerWorkspace.code(path, entry.text);
    return ranState(path, tokens, spansOf(path, entry), ran, withLines ? entry.text : undefined);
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
      return spansOf(path, read(path, trusted(path)));
    },
    since(time) {
      mark = time;
    },
    mark(directory) {
      textFiles.directory(directory);
      textFiles.write(`${directory}/now`, "");
      const time = filesystem.version(`${directory}/now`)?.changed ?? -Infinity;
      textFiles.remove(directory);
      mark = time;
    },
    receipt,
  };
}
