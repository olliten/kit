import type { CommandRequest, CommandResponse } from "../../core/primitives/command.js";
import { claimInventory } from "../../core/readings/claim-inventory.js";
import { normalizedPath } from "../../core/readings/config-values.js";
import { engineMap, enginePage } from "../../core/readings/engine-map.js";
import { generatedModule } from "../../core/readings/generated-module.js";
import { twinOf } from "../../core/readings/stripped-check.js";
import { compilerWorkspace } from "../adapters/compiler.js";
import { readSnapshot } from "./read-snapshot.js";
import { textFiles } from "../adapters/text-files.js";
import { readConfig } from "./read-config.js";

const USAGE = "Usage: kit generate [--root <path> --config <path>]";

const refused = (reason: string): CommandResponse => ({ stdout: "", stderr: `Kit generate: ${reason}\n`, exitCode: 1 });

export async function runGenerate({ engineRoot, args: given, cwd }: CommandRequest): Promise<CommandResponse> {
  const args = [...given];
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
  for (const module of loaded.config.stripped ?? []) {
    const twin = twinOf(module);
    const source = `${root}/${module}`;
    if (twin === undefined || !textFiles.exists(source)) {
      failed.push(`${module}: no such TypeScript module to strip.`);
      continue;
    }
    const text = compilerWorkspace.strip(textFiles.read(source));
    const target = `${root}/${twin}`;
    if (textFiles.exists(target) && textFiles.read(target) === text) continue;
    textFiles.write(target, text);
    written.push(twin);
  }
  const engines = loaded.config.engines;
  const measure = engines === undefined ? undefined : engineMap(readSnapshot(root, loaded.config));
  if (engines !== undefined && measure !== undefined) {
    const target = `${root}/${engines.map}`;
    const page = enginePage(measure);
    if (!textFiles.exists(target) || textFiles.read(target) !== page) {
      textFiles.directory(target.slice(0, target.lastIndexOf("/")));
      textFiles.write(target, page);
      written.push(engines.map);
    }
  }
  return {
    stdout: written.map((module) => `${module}\n`).join(""),
    stderr: failed.map((line) => `Kit generate: ${line}\n`).join(""),
    exitCode: failed.length > 0 ? 1 : 0,
  };
}
