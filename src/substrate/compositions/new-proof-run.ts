import type { CommandRequest, CommandResponse } from "../../core/primitives/command.js";
import { normalizedPath } from "../../core/readings/config-values.js";
import { newProofPath } from "../../core/readings/new-proof-path.js";
import { textFiles } from "../adapters/text-files.js";
import { readConfig } from "./read-config.js";

const USAGE = "Usage: kit new proof <anchor> [variant] [--root <path> --config <path>]";

const refused = (reason: string): CommandResponse => ({ stdout: "", stderr: `Kit new: ${reason}\n`, exitCode: 1 });

// The spec files under a folder, by their path from the root, leaving out the paths the app ignores.
function markdown(root: string, folder: string, ignore: readonly string[]): string[] {
  if (ignore.some((ignored) => folder === ignored || folder.startsWith(`${ignored}/`))) return [];
  if (!textFiles.exists(`${root}/${folder}`)) return [];
  return textFiles.entries(`${root}/${folder}`).flatMap((entry) =>
    entry.directory
      ? markdown(root, `${folder}/${entry.name}`, ignore)
      : entry.file && entry.name.endsWith(".md") && !ignore.includes(`${folder}/${entry.name}`)
        ? [`${folder}/${entry.name}`]
        : [],
  );
}

// `kit new proof <anchor> [variant]`: writes the failing test a topic claim's proof starts as, at the path the
// binder binds to that claim, refusing a claim it cannot bind and never replacing a file already there.
export async function runNewProof({ engineRoot, args: given, cwd }: CommandRequest): Promise<CommandResponse> {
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
  const [command, anchor, variant, ...extra] = args;
  if (chosen === null || config === null || command !== "proof" || !anchor || extra.length > 0 ||
      args.some((arg) => arg.startsWith("--")))
    return refused(USAGE);
  if (chosen !== undefined && config === undefined)
    return refused("A different governed root requires its --config path.");
  const at = (path: string): string => normalizedPath(path.startsWith("/") ? path : `${cwd}/${path}`);
  const root = chosen === undefined ? engineRoot : at(chosen);
  const loaded = readConfig(config === undefined ? `${engineRoot}/self-config.md` : at(config));
  if ("failure" in loaded) return loaded.failure;
  const topics = markdown(root, loaded.config.specRoot, loaded.config.ignore ?? []).map((file) => ({
    file,
    text: textFiles.read(`${root}/${file}`),
  }));
  const proof = newProofPath(loaded.config, topics, anchor, variant);
  if ("refusal" in proof) return refused(proof.refusal);
  const target = `${root}/${proof.path}`;
  // A file already there has its folder, so making the folder first leaves nothing behind on a refusal.
  textFiles.directory(target.slice(0, target.lastIndexOf("/")));
  if (!textFiles.create(target, proof.text)) return refused(`A test already exists at ${proof.path}.`);
  return { stdout: `${proof.path}\n`, stderr: "", exitCode: 0 };
}
