import type { CommandRequest, CommandResponse } from "../../core/primitives/command.js";
import { claimInventory } from "../../core/readings/claim-inventory.js";
import { normalizedPath } from "../../core/readings/config-values.js";
import { generatedModule } from "../../core/readings/generated-module.js";
import { textFiles } from "../adapters/text-files.js";
import { readConfig } from "./read-config.js";

const USAGE = "Usage: kit generate [--root <path> --config <path>]";

const refused = (reason: string): CommandResponse => ({ stdout: "", stderr: `Kit generate: ${reason}\n`, exitCode: 1 });

// `kit generate`: writes each generated module from its claim's rows, rewriting only a module whose text differs, and
// names each one it cannot render without stopping the others.
export async function runGenerate({ engineRoot, args: given, cwd }: CommandRequest): Promise<CommandResponse> {
  const args = [...given];
  // A flag's value, or null when the flag is given with no value after it.
  const option = (name: string): string | null | undefined => {
    const index = args.indexOf(`--${name}`);
    if (index < 0) return undefined;
    const [, value] = args.splice(index, 2);
    return value === undefined || value.startsWith("--") ? null : value;
  };
  const chosen = option("root");
  const config = option("config");
  if (chosen === null || config === null || args.length > 0) return refused(USAGE);
  if (chosen !== undefined && config === undefined)
    return refused("A different governed root requires its --config path.");
  const at = (path: string): string => normalizedPath(path.startsWith("/") ? path : `${cwd}/${path}`);
  const root = chosen === undefined ? engineRoot : at(chosen);
  const loaded = readConfig(config === undefined ? `${engineRoot}/self-config.md` : at(config));
  if ("failure" in loaded) return loaded.failure;
  const { anchor: pattern, claimSeparator } = loaded.config;
  const written: string[] = [];
  const failed: string[] = [];
  for (const { module, claim } of loaded.config.generated ?? []) {
    const split = claim.lastIndexOf(":");
    const [file, anchor] = [claim.slice(0, split), claim.slice(split + 1)];
    const topic = `${root}/${file}`;
    const home = textFiles.exists(topic)
      ? claimInventory(textFiles.read(topic), {
          anchor: pattern,
          legacy: (loaded.config.legacyAreas ?? []).includes(file),
          ...(claimSeparator === undefined ? {} : { separator: claimSeparator }),
        }).declarations.find((each) => each.anchor === anchor)
      : undefined;
    const rendered = home === undefined ? { refusal: `No claim declares ${claim}.` } : generatedModule(anchor, home.rows);
    if ("refusal" in rendered) {
      failed.push(`${module}: ${rendered.refusal}`);
      continue;
    }
    const target = `${root}/${module}`;
    if (textFiles.exists(target) && textFiles.read(target) === rendered.text) continue;
    textFiles.directory(target.slice(0, target.lastIndexOf("/")));
    textFiles.write(target, rendered.text);
    written.push(module);
  }
  return {
    stdout: written.map((module) => `${module}\n`).join(""),
    stderr: failed.map((line) => `Kit generate: ${line}\n`).join(""),
    exitCode: failed.length > 0 ? 1 : 0,
  };
}
