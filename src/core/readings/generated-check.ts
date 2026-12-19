import { createHash } from "node:crypto";
import type { Generated } from "../primitives/default-config.js";
import type { Snapshot } from "../primitives/snapshot.js";
import { isRecord, isText, relativeLocation } from "./config-values.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { generatedModule } from "./generated-module.js";
import { placementOf } from "./placement-of.js";

const shape = "name the module, a relative .ts path, and the claim its rows are in as <topic file>:<anchor>";

// The modules an app declares generated, each with the claim whose rows it is generated from; which keys a row may
// hold, the schema of the config already holds.
export function configuredGenerated(declared: unknown): Generated[] {
  if (!Array.isArray(declared)) throw new Error(`generated: list the generated modules; each row should ${shape}.`);
  const seen = new Map<string, number>();
  return declared.map((row: unknown, index) => {
    const at = `generated[${index}]`;
    if (!isRecord(row)) throw new Error(`${at}: a generated row is a mapping; ${shape}.`);
    const { module, claim } = row;
    if (!(isText(module) && /^[^\s]+\.ts$/.test(module) && relativeLocation(module)))
      throw new Error(`${at}.module: name the generated module by its relative .ts path.`);
    if (!(isText(claim) && /^[^:\s]+\.md:[^:\s]+$/.test(claim) && relativeLocation(claim)))
      throw new Error(`${at}.claim: name the claim by its topic file and anchor, such as spec/commands.md:command-keys.`);
    const earlier = seen.get(module);
    if (earlier !== undefined) throw new Error(`${at}: repeats generated[${earlier}], which already names ${module}.`);
    seen.set(module, index);
    return { module, claim };
  });
}

const digest = (text: string): string => createHash("sha256").update(text).digest("hex");

// Why one generated module does not match its claim's rows rendered again, or null when it does.
function mismatch(snapshot: Snapshot, { module, claim }: Generated): string | null {
  const at = claim.lastIndexOf(":");
  const [file, anchor] = [claim.slice(0, at), claim.slice(at + 1)];
  if (!placementOf(module, snapshot.config.srcRoot).placed) return `Place ${module} under a code root, as placed code.`;
  const home = (snapshot.claims ?? []).find((each) => each.file === file && each.anchor === anchor);
  if (home === undefined) return `Name a claim declared in ${file} as the claim ${module} is generated from.`;
  const rendered = generatedModule(anchor, home.rows);
  if ("refusal" in rendered) return `${rendered.refusal} Give the claim a table of rows with distinct field names.`;
  const name = module.slice(module.lastIndexOf("/") + 1, -".ts".length).toLowerCase();
  if (!(home.terms ?? []).some((term) => term.toLowerCase() === name))
    return `Name {{${name}}} in ${claim}, the claim it is generated from.`;
  const current = snapshot.files.find((each) => each.path === module);
  if (current?.digest !== digest(rendered.text))
    return `Edit the rows of ${claim}, not the module, and run \`kit generate\` to write ${module} from them.`;
  return null;
}

// A generated module is its claim's rows and nothing else, so one that differs from them rendered again was edited by
// hand or is stale, and either way the rows win.
export function generatedCheck(snapshot: Snapshot): Finding[] {
  return (snapshot.config.generated ?? [])
    .flatMap((row) => {
      const fix = mismatch(snapshot, row);
      return fix === null ? [] : [finding("R3", "generated-module", row.module, fix)];
    })
    .sort(byDebtKey);
}
