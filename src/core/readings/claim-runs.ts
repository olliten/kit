import type { CompilerFacts } from "../primitives/compiler-facts.js";
import type { Runs } from "../primitives/runs.js";
import type { Snapshot } from "../primitives/snapshot.js";
import { placementOf, proofOf } from "./placement-of.js";
import { moduleHomes } from "./proof-reach.js";

type NamedFunction = NonNullable<CompilerFacts["projects"][number]["functions"]>[number];

export interface ModuleRuns {
  readonly module: string;
  readonly functions: readonly NamedFunction[];
  readonly naming: ReadonlySet<string>;
  readonly ran: ReadonlyMap<string, ReadonlySet<string>>;
}

export function claimRuns(snapshot: Snapshot, runs: Runs): ModuleRuns[] {
  const { srcRoot, layerNames, oracleRoot, specRoot } = snapshot.config;
  const homes = moduleHomes(snapshot);
  const naming = new Map<string, Set<string>>();
  for (const claim of snapshot.claims ?? [])
    for (const module of (claim.terms ?? []).flatMap((term) => homes.get(term.toLowerCase().trim()) ?? []))
      naming.set(module, new Set([...(naming.get(module) ?? []), `${claim.file}:${claim.anchor}`]));
  const functions = new Map<string, NamedFunction[]>();
  for (const fact of (snapshot.compiler?.projects ?? []).flatMap((project) => project.functions ?? []))
    if (!(functions.get(fact.file) ?? []).some((known) => known.id === fact.id))
      functions.set(fact.file, [...(functions.get(fact.file) ?? []), fact]);
  return snapshot.files
    .filter((file) => file.type === "source" && placementOf(file.path, srcRoot, layerNames).placed)
    .map(({ path: module }) => {
      const own = functions.get(module) ?? [];
      const ran = new Map<string, Set<string>>();
      const identities = new Map<string, number>();
      for (const fact of own) {
        const key = `${fact.name}@${fact.line}`;
        identities.set(key, (identities.get(key) ?? 0) + 1);
      }
      for (const [test, modules] of Object.entries(runs.tests)) {
        const proof = proofOf(test, oracleRoot);
        const names = new Set(modules[module] ?? []);
        if (proof === null || names.size === 0) continue;
        const claim = `${specRoot}/${proof.topic}.md:${proof.anchor}`;
        const ids = ran.get(claim) ?? new Set<string>();
        for (const fact of own) {
          const key = `${fact.name}@${fact.line}`;
          if (names.has(key) && identities.get(key) === 1) ids.add(fact.id);
        }
        const lines = new Set(own.map((fact) => `${fact.name}@${fact.line}`));
        for (const name of names) {
          if (lines.has(name)) continue;
          const named = own.filter((fact) => `${fact.name}@` === name.slice(0, name.lastIndexOf("@") + 1));
          if (named.length === 1 && named[0] !== undefined) ids.add(named[0].id);
        }
        ran.set(claim, ids);
      }
      return { module, functions: own, naming: naming.get(module) ?? new Set<string>(), ran };
    });
}
