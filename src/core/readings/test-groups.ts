import type { KitConfig, TestGroup } from "../primitives/default-config.js";
import type { ImportEdge } from "../primitives/import.js";
import { moduleFileOf } from "./placement-of.js";

const EXTENSION = /\.[cm]?[jt]sx?$/;

export function capabilityModules(config: KitConfig): ReadonlyMap<string, readonly string[]> {
  const named = new Set((config.verify?.tests ?? []).flatMap((group) => group.capabilities ?? []));
  const modules = new Map<string, string[]>();
  for (const adapter of config.adapters ?? []) {
    if (!named.has(adapter.capability)) continue;
    const file = moduleFileOf(adapter.module, config.srcRoot, config.layerNames);
    const known = modules.get(adapter.capability);
    if (known === undefined) modules.set(adapter.capability, [file]);
    else known.push(file);
  }
  return modules;
}

export function testGroups(
  tests: readonly string[],
  groups: readonly TestGroup[],
  imports: readonly ImportEdge[],
  capabilities: ReadonlyMap<string, readonly string[]> = new Map(),
): ReadonlyMap<string, number> {
  const importers = new Map<string, string[]>();
  for (const { from, to } of imports) {
    const known = importers.get(to);
    if (known === undefined) importers.set(to, [from]);
    else known.push(from);
  }
  const reaching = groups.map((group) => {
    if (group.reaching === undefined && group.capabilities === undefined) return undefined;
    const named = new Set([
      ...(group.reaching ?? []),
      ...(group.capabilities ?? []).flatMap((capability) => capabilities.get(capability) ?? []).map((file) => file.replace(EXTENSION, "")),
    ]);
    const reached = new Set<string>();
    const pending = [...new Set([...importers.keys(), ...tests])].filter((file) => named.has(file) || named.has(file.replace(EXTENSION, "")));
    for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
      if (reached.has(file)) continue;
      reached.add(file);
      pending.push(...(importers.get(file) ?? []));
    }
    return reached;
  });
  const holds = (group: TestGroup, test: string): boolean => group.under.some((directory) => directory === "." || test.startsWith(`${directory}/`));
  const chosen = new Map<string, number>();
  for (const test of tests) {
    const held = groups.flatMap((group, index) => (holds(group, test) ? [index] : []));
    const index = held.find((at) => reaching[at]?.has(test) === true) ?? held.find((at) => reaching[at] === undefined);
    if (index !== undefined) chosen.set(test, index);
  }
  return chosen;
}
