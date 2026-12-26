import type { KitConfig, RunRule, RunRuleSetting, ScopedRule } from "../primitives/default-config.js";
import { isRecord, isText } from "./config-values.js";

const RUN_RULES: readonly RunRule[] = ["ungoverned-function", "ungoverned-branch", "excerpt-cohesion"];
const SCOPED_RULES: readonly ScopedRule[] = ["native-authority", "ambient-global"];

type Rules = { [rule in RunRule]?: RunRuleSetting } & { [rule in ScopedRule]?: { readonly tests: "off"; readonly reason: string } };

export function configuredRules(declared: unknown): NonNullable<KitConfig["rules"]> {
  if (!isRecord(declared))
    throw new Error("rules: declare each rule switched off by its name, mapped to off and the reason, such as excerpt-cohesion: {off: <reason>}.");
  const rules: Rules = {};
  for (const rule of RUN_RULES) {
    const value = declared[rule];
    if (value === undefined) continue;
    if (!isRecord(value))
      throw new Error(`rules.${rule}.off: declare the reason the rule is switched off, as nonempty text.`);
    const hasOff = Object.hasOwn(value, "off");
    const hasBrowser = Object.hasOwn(value, "browser");
    const hasReason = Object.hasOwn(value, "reason");
    if (hasOff && (hasBrowser || hasReason))
      throw new Error(`rules.${rule}: declare either off with a reason or browser: off with a reason, not both.`);
    if (hasBrowser || (!hasOff && hasReason)) {
      const browser = value["browser"];
      if (browser !== "off")
        throw new Error(`rules.${rule}.browser: declare browser: off to scope the rule off browser modules.`);
      const reason = value["reason"];
      if (!isText(reason) || !reason.trim())
        throw new Error(`rules.${rule}.reason: declare the reason the rule is off on browser modules, as nonempty text.`);
      rules[rule] = { browser, reason };
      continue;
    }
    const off = value["off"];
    if (!isText(off) || !off.trim())
      throw new Error(`rules.${rule}.off: declare the reason the rule is switched off, as nonempty text.`);
    rules[rule] = { off };
  }
  for (const rule of SCOPED_RULES) {
    const value = declared[rule];
    if (value === undefined) continue;
    const tests = isRecord(value) ? value["tests"] : undefined;
    if (tests !== "off") throw new Error(`rules.${rule}.tests: declare tests: off to scope the rule to production code.`);
    const reason = isRecord(value) ? value["reason"] : undefined;
    if (!isText(reason) || !reason.trim()) throw new Error(`rules.${rule}.reason: declare the reason the rule is off on tests, as nonempty text.`);
    rules[rule] = { tests, reason };
  }
  return rules;
}

export function engagedRules(config: KitConfig): RunRule[] {
  return RUN_RULES.filter((rule) => {
    if (rule === "ungoverned-branch" && config.proofs?.branches !== true) return false;
    const setting = config.rules?.[rule];
    return setting === undefined || !("off" in setting);
  });
}

export function scopedRunFindings<T extends { readonly debtKey: string; readonly path: string }>(
  findings: readonly T[],
  config: KitConfig,
  browserModules: ReadonlySet<string>,
): T[] {
  const scoped = RUN_RULES.filter((rule) => {
    const setting = config.rules?.[rule];
    return setting !== undefined && "browser" in setting && setting.browser === "off";
  }).map((rule) => `R4:${rule}:`);
  if (scoped.length === 0) return [...findings];
  return findings.filter((item) => !(browserModules.has(item.path) && scoped.some((prefix) => item.debtKey.startsWith(prefix))));
}

export function scopedFindings<T extends { readonly debtKey: string; readonly path: string }>(
  findings: readonly T[],
  config: KitConfig,
  tests: ReadonlySet<string>,
): T[] {
  const scoped = SCOPED_RULES.filter((rule) => config.rules?.[rule] !== undefined).map((rule) => `R1:${rule}:`);
  if (scoped.length === 0) return [...findings];
  return findings.filter((item) => !(tests.has(item.path) && scoped.some((prefix) => item.debtKey.startsWith(prefix))));
}
