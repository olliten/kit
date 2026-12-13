import type { Snapshot } from "../primitives/snapshot.js";
import {
  type AuthorityPart,
  type CapabilityContext,
  type CapabilityFinding,
  HOST_LIBRARY,
  capabilityFinding,
  capabilityLimit,
  nativeKey,
} from "./capability-context.js";

// The language's own library: its globals exist in every realm and reach no host.
const LANGUAGE_LIBRARY = /(?:^|\/)node_modules\/typescript\/lib\/lib\.(?:es|decorators)[\w.-]*\.d\.ts$/;

const unprefixed = (name: string): string => (name.startsWith("globalThis.") ? name.slice("globalThis.".length) : name);

// What a module acquires through ambient globals: an installed package's global, such as Node's process,
// reaches the host without an import, so only an adapter declaring it may use it; a declared global grants its
// adapter's capability, and outside that adapter it is a raw use. Code an adapter runs inside the page is its
// own realm and acquires nothing here: each host global it names, bare or through `globalThis`, must be declared
// on that adapter's own rows.
export function globalAuthority(snapshot: Snapshot, context: CapabilityContext): AuthorityPart {
  const checked = new Set(context.files);
  const registered = context.adapters.map(({ adapter }) => adapter);
  const externalAdapterPaths = new Set(
    context.adapters.filter(({ adapter }) => adapter.kind === "external").map(({ path }) => path),
  );
  const grants: { file: string; capability: string }[] = [];
  const natives: { file: string; key: string }[] = [];
  const globalWindow: string[] = [];
  const rawFailures: string[] = [];
  const findings: CapabilityFinding[] = [];
  const realmUndeclared = new Set<string>();
  for (const project of snapshot.compiler?.projects ?? []) {
    const hostGlobals = new Set<string>();
    for (const global of project.globals) {
      if (!global.runtime || !checked.has(global.file)) continue;
      const name = unprefixed(global.name);
      if (global.realm === true) {
        // A member reached through a global is that global's; only the global itself is declared.
        if (name.includes(".") || global.name === "globalThis" || LANGUAGE_LIBRARY.test(global.declarationFile ?? "")) continue;
        const selection = global.selection === undefined ? undefined : unprefixed(global.selection);
        const declared = context.adapters.some(
          ({ adapter, path }) =>
            path === global.file &&
            adapter.kind === "external" &&
            (adapter.globals ?? []).map(unprefixed).some(
              (selector) => selector === name || selection === selector || selection?.startsWith(`${selector}.`),
            ),
        );
        if (!declared && !realmUndeclared.has(`${global.file}:${name}`)) {
          realmUndeclared.add(`${global.file}:${name}`);
          findings.push(
            capabilityFinding(
              snapshot,
              context.startups,
              "R1",
              "realm-global",
              global.file,
              "Declare this global on the adapter row that runs this code inside the page.",
              name,
            ),
          );
        }
        continue;
      }
      // A declared selection covers this literal use and its selected value, not other uses of its root.
      const selectedAdapters = context.adapters.filter(({ adapter }) =>
        adapter.globals?.some((selector) =>
          global.selection === selector || global.selection?.startsWith(`${selector}.`),
        ),
      );
      const declared = global.declarationFile ?? "";
      if (
        !name.includes(".") &&
        global.value !== true &&
        /(?:^|\/)node_modules\//.test(declared) &&
        !/(?:^|\/)node_modules\/typescript\/lib\//.test(declared) &&
        !registered.some((adapter) => adapter.globals?.includes(name)) &&
        selectedAdapters.length === 0 &&
        !hostGlobals.has(`${global.file}:${name}`)
      ) {
        hostGlobals.add(`${global.file}:${name}`);
        findings.push(
          capabilityLimit(
            "ambient-global",
            global.file,
            "This ambient global from an installed package has no declared capability adapter.",
            name,
          ),
        );
      }
      const directAdapters = context.adapters.filter(({ adapter }) => adapter.globals?.includes(global.name));
      const declaredAdapters = [...new Set([...directAdapters, ...selectedAdapters])];
      const owners = declaredAdapters.filter(({ path }) => path === global.file);
      if (externalAdapterPaths.has(global.file) || declaredAdapters.length === 0)
        for (const authority of global.nativeAuthority ?? []) {
          natives.push({ file: global.file, key: nativeKey(authority.root) });
          if (HOST_LIBRARY.test(authority.root.file) && authority.root.name === "Window")
            globalWindow.push(`${global.file}:${nativeKey(authority.root)}`);
        }
      for (const { adapter, path } of owners.length > 0 ? owners : declaredAdapters) {
        grants.push({ file: global.file, capability: adapter.capability });
        if (global.file !== path) {
          rawFailures.push(`${global.file}:${adapter.capability}`);
          findings.push(
            capabilityFinding(
              snapshot,
              context.startups,
              "R1",
              "raw-primitive",
              global.file,
              "Acquire this ambient authority only through its declared capability adapter.",
              adapter.capability,
            ),
          );
        }
      }
    }
  }
  return { grants, natives, globalWindow, rawFailures, findings };
}
