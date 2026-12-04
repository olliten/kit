import { claimInventory } from "./claim-inventory.js";
import { claimProofBinder } from "./claim-proof-binder.js";
import { proofOf } from "./placement-of.js";

// The config the binder reads its claims and tests under.
type BinderConfig = Parameters<typeof claimProofBinder>[0]["config"];

export type NewProofPath =
  | { readonly path: string; readonly text: string }
  | { readonly refusal: string };

// The failing test a new proof starts as, so an empty proof never passes.
const failingTest = (anchor: string): string =>
  [
    'import { test } from "vitest";',
    "",
    `test(${JSON.stringify(anchor)}, () => {`,
    '  throw new Error("Write the proof for this claim.");',
    "});",
    "",
  ].join("\n");

// Where a new test for one topic claim and variant goes, with the failing test it starts as, or why the claim
// cannot take one. The claim is found as the checks find it: a legacy claim without module rows stays outside the
// claim checks, and the path is the one the binder binds to this claim alone.
export function newProofPath(
  config: BinderConfig,
  topics: readonly { readonly file: string; readonly text: string }[],
  anchor: string,
  variant?: string,
): NewProofPath {
  if (variant !== undefined && !/^[\w-]+$/.test(variant))
    return { refusal: `The variant ${variant} must be letters, digits, hyphens or underscores.` };
  const legacy = (file: string): boolean => (config.legacyAreas ?? []).includes(file);
  const homes = topics
    .filter(({ file }) => file !== config.termsFile)
    .flatMap(({ file, text }) =>
      claimInventory(text, {
        anchor: config.anchor,
        legacy: legacy(file),
        ...(config.claimSeparator === undefined ? {} : { separator: config.claimSeparator }),
      })
        .declarations.filter((claim) => claim.anchor === anchor)
        .map((claim) => ({ ...claim, file })),
    );
  if (homes.length === 0) return { refusal: `No claim declares ${anchor}.` };
  const checked = homes.filter(
    (claim) => !legacy(claim.file) || claim.implementation !== undefined || claim.proof !== undefined,
  );
  const [home, ...others] = checked;
  if (home === undefined) return { refusal: `The legacy claim ${anchor} has no proof binding.` };
  if (others.length > 0) return { refusal: `The claim ${anchor} has more than one declaration home.` };
  const topic = home.file.slice(config.specRoot.length + 1).replace(/\.md$/, "");
  const path = `${config.oracleRoot}/${topic}/${anchor}${variant === undefined ? "" : `.${variant}`}.test.ts`;
  const bound = proofOf(path, config.oracleRoot);
  const findings = claimProofBinder({
    config,
    claims: checked,
    files: [{ type: "test", path }],
    imports: [],
    terms: [],
    prose: [],
    symbols: [],
    comments: [],
  });
  if (bound?.topic !== topic || bound.anchor !== anchor || findings.length > 0)
    return { refusal: `The binder cannot bind ${path} to the claim ${anchor}.` };
  return { path, text: failingTest(anchor) };
}
