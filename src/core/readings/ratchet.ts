import type { KitConfig, MeasureCeilings } from "../primitives/default-config.js";
import type { Finding } from "./finding.js";
import { aboveCeilings, admitted } from "./measure-ceilings.js";
import { type Measures, exceeds, measuresOf, recordedEntry, shrunk, tightenedEntry, unrecorded } from "./measures.js";

export interface GateFinding extends Finding {
  readonly category: "legacy-debt" | "proof-debt" | "checker-limit" | "placed-violation" | "pending";
  readonly status: string;
  readonly blocking: boolean;
  readonly limit: string;
  // A legacy module's size: its statements, and those that only call into placed modules.
  readonly statements?: number;
  readonly calls?: number;
  // A legacy function's size: the lines its body spans.
  readonly lines?: number;
  // What a test recorded of one subject, each measure by its name.
  readonly measures?: Readonly<Record<string, number>>;
  // Why a pending finding is pending, as its row declares.
  readonly reason?: string;
}

// A baseline names each debt key it holds; it is a record, or a plain list of keys in a test.
export type Baseline = Readonly<Record<string, unknown>> | readonly string[];

const isKeyList = (baseline: Baseline): baseline is readonly string[] => Array.isArray(baseline);
const recorded = (baseline: Baseline): Readonly<Record<string, unknown>> =>
  isKeyList(baseline) ? Object.fromEntries(baseline.map((key) => [key, null])) : baseline;

// The entrypoints inside a code root or legacy location, whose limits the ratchet holds like placed code's.
export function startupCheckRoots(config: KitConfig): string[] {
  const roots = typeof config.srcRoot === "string" ? [config.srcRoot] : config.srcRoot;
  return (config.exceptions ?? []).filter(
    (path) =>
      roots.some((root) => path.startsWith(`${root}/`)) ||
      (config.layout?.legacy ?? []).some((location) => path === location || path.startsWith(`${location}/`)),
  );
}

// A legacy module may gain statements that only call into placed code, which is how new placed code is wired in
// from where the app starts; its own statements, like a legacy function's lines, may only shrink. A finding whose
// entry records none of its measures is new debt, unless each of them is within the ceiling the app declares for
// it; once recorded, a measure is held to its entry whatever its ceiling.
function measureFailure(
  item: GateFinding,
  now: Measures,
  baseline: Readonly<Record<string, unknown>>,
  ceilings: MeasureCeilings,
): GateFinding | undefined {
  const base = Object.hasOwn(baseline, item.debtKey) ? measuresOf(baseline[item.debtKey]) : {};
  const spans = now["lines"] !== undefined;
  const sized = spans || now["statements"] !== undefined;
  if (Object.keys(base).length === 0 && admitted(now, ceilings)) return undefined;
  if (unrecorded(now, base)) {
    const above = aboveCeilings(now, ceilings)
      .map(([name, value, ceiling]) => ` Its ${name}, ${value}, is above the ceiling of ${ceiling}.`)
      .join("");
    return {
      ...item,
      fix: (spans
        ? `${item.fix} The baseline records no lines for it, so it is new debt.`
        : !sized
          ? `${item.fix} The baseline records no ${Object.keys(now).filter((name) => base[name] === undefined).join(", ")} for it, so it is new debt.`
          : `This legacy module has no recorded size, so its ${now["statements"]} statements are new debt: place it.`) + above,
    };
  }
  if (!exceeds(now, base)) return undefined;
  const grown = Object.entries(now).filter(([name, value]) => (base[name] ?? value) < value);
  return {
    ...item,
    fix: !sized
      ? `${item.fix} Its baseline records ${grown.map(([name]) => `${name} ${base[name]}`).join(", ")}, and a measure may only shrink.`
      : spans
      ? `${item.fix} Its baseline records ${base["lines"]}, and a legacy function may only shrink.`
      : `This legacy module has ${now["own"]} statements of its own; its baseline records ` +
        `${base["own"]}. Move the new code into a placed module and call it from here.`,
  };
}

type Imports = readonly { readonly from: string; readonly to: string | null }[];

// The files reachable through runtime imports from the given roots, the roots among them.
function reachableFrom(roots: readonly string[], imports: Imports): Set<string> {
  const reachable = new Set(roots);
  const pending = [...reachable];
  const edges = new Map<string, string[]>();
  for (const { from, to } of imports) if (to !== null) edges.set(from, [...(edges.get(from) ?? []), to]);
  for (let next = pending.pop(); next !== undefined; next = pending.pop())
    for (const target of edges.get(next) ?? [])
      if (!reachable.has(target)) {
        reachable.add(target);
        pending.push(target);
      }
  return reachable;
}

// A limit reachable only through claim proofs is the proofs' debt: what placed code or a declared entrypoint
// also reaches stays a limit, so a proof's debt never covers the code it proves.
export function withProofDebt(
  findings: readonly GateFinding[],
  placedPaths: readonly string[],
  imports: Imports,
  requiredRoots: readonly string[],
  proofs: readonly string[],
): GateFinding[] {
  const required = reachableFrom([...placedPaths, ...requiredRoots], imports);
  const proven = reachableFrom(proofs, imports);
  return findings.map((item) =>
    item.category === "checker-limit" && !required.has(item.path) && proven.has(item.path)
      ? { ...item, category: "proof-debt" }
      : item,
  );
}

// What fails: every placed violation, every limit reachable from placed code or an entrypoint, new legacy
// or proof debt, and a legacy module or function grown beyond its baseline. A pending finding never fails, nor does
// one whose measures its ceilings admit.
export function ratchetFindings(
  findings: readonly GateFinding[],
  baseline: Baseline,
  placedPaths: readonly string[],
  imports: Imports,
  requiredRoots: readonly string[] = [],
  ceilings: MeasureCeilings = {},
): GateFinding[] {
  const entries = recorded(baseline);
  const keys = new Set(Object.keys(entries));
  const reachable = reachableFrom([...placedPaths, ...requiredRoots], imports);
  return findings.flatMap((item) => {
    if (item.category === "checker-limit") return reachable.has(item.path) ? [item] : [];
    if (item.category === "pending") return [];
    if (item.category === "placed-violation") return [item];
    const now = measuresOf(item);
    if (Object.keys(now).length > 0) return measureFailure(item, now, entries, ceilings) ?? [];
    return keys.has(item.debtKey) ? [] : [item];
  });
}

// The baseline only shrinks: a key whose legacy or proof debt is paid leaves it, and an entry's measures take the
// smaller of what it records and what its finding measures now. The only entries added record a finding its
// ceilings admit, which the config allows already, so growth beyond a ceiling or an entry is never recorded. A key
// starting with a waiting prefix stays as it is: its rule did not read the tree, so it found nothing paid.
export function tightenedBaseline(
  baseline: Baseline,
  findings: readonly GateFinding[],
  waiting: readonly string[] = [],
  ceilings: MeasureCeilings = {},
): Record<string, unknown> {
  const current = new Map(
    findings
      .filter((item) => item.category === "legacy-debt" || item.category === "proof-debt")
      .map((item) => [item.debtKey, item]),
  );
  const entries = recorded(baseline);
  const kept = Object.entries(entries).flatMap(([key, entry]): [string, unknown][] => {
    const now = current.get(key);
    if (now === undefined) return waiting.some((prefix) => key.startsWith(prefix)) ? [[key, entry]] : [];
    const measures = measuresOf(now);
    const fresh = Object.keys(measuresOf(entry)).length === 0 && admitted(measures, ceilings);
    return [[key, fresh ? recordedEntry(entry, measures) : tightenedEntry(entry, measures)]];
  });
  const added = [...current.values()].flatMap((item): [string, unknown][] => {
    const measures = measuresOf(item);
    return Object.hasOwn(entries, item.debtKey) || !admitted(measures, ceilings) ? [] : [[item.debtKey, recordedEntry(null, measures)]];
  });
  return Object.fromEntries([...kept, ...added.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]);
}

export interface PaidDebt {
  readonly debtKey: string;
  readonly fix: string;
  readonly reason?: string;
}

// The measures a legacy module's or function's size is held in, whose fixes say what to move.
const SIZED = new Set(["lines", "statements", "own"]);

const tighten = "Run `kit check --tighten` to drop paid debt.";

// Why an entry is owed, when it says: a `reason` beside the value it records. No entry needs one, since a
// first baseline holds every key an app owes at once.
export function reasonOf(baseline: Readonly<Record<string, unknown>>, key: string): string | undefined {
  if (!Object.hasOwn(baseline, key)) return undefined;
  const entry = baseline[key];
  if (typeof entry !== "object" || entry === null) return undefined;
  const reason: unknown = Reflect.get(entry, "reason");
  return typeof reason === "string" ? reason : undefined;
}

// An entry is paid exactly when tightening would change it: its key left with no legacy or proof debt finding,
// or a measure larger than its finding now holds. A paid entry left in place would let that debt come back
// unnoticed, so it fails until the baseline records what is owed now. The keys of a rule that waits, starting with
// a waiting prefix, are not judged.
export function paidDebt(
  baseline: Readonly<Record<string, unknown>>,
  findings: readonly GateFinding[],
  waiting: readonly string[] = [],
): PaidDebt[] {
  const tightened = tightenedBaseline(baseline, findings, waiting);
  return Object.keys(baseline)
    .sort()
    .flatMap((key) => {
      const reason = reasonOf(baseline, key);
      const owed = reason === undefined ? {} : { reason };
      if (!Object.hasOwn(tightened, key))
        return [{ debtKey: key, fix: `No finding has this debt key any more. ${tighten}`, ...owed }];
      const before = measuresOf(baseline[key]);
      const after = measuresOf(tightened[key]);
      const less = shrunk(after, before);
      if (less === undefined) return [];
      return [
        {
          debtKey: key,
          fix:
            !SIZED.has(less)
              ? `This measure has shrunk: its baseline records ${less} ${before[less]}, and it now measures ${after[less]}. ${tighten}`
              : less === "lines"
              ? `This legacy function has shrunk: its baseline records ${before["lines"]} lines, and it now spans ${after["lines"]}. ${tighten}`
              : `This legacy module has shrunk: its baseline records ${before["own"]} statements of ` +
                `its own in ${before["statements"]}, and it now owes ${after["own"]} in ${after["statements"]}. ${tighten}`,
          ...owed,
        },
      ];
    });
}
