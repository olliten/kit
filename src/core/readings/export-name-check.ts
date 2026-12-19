import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { placementOf } from "./placement-of.js";

export interface ExportNameFinding extends Finding {
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
  readonly category: "legacy-debt";
}

const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "");

const camel = (words: readonly string[]): string =>
  words.map((word, index) => (index === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1))).join("");

export function exportNameCheck(snapshot: Snapshot): ExportNameFinding[] {
  const { srcRoot, plurals } = snapshot.config;
  const declared = new Map<string, Set<string>>();
  for (const project of snapshot.compiler?.projects ?? [])
    for (const each of project.exports)
      if (each.declarationFile === each.file && each.name !== "default")
        declared.set(each.file, new Set([...(declared.get(each.file) ?? []), each.name]));
  return snapshot.files
    .flatMap((file) => {
      const at = placementOf(file.path, srcRoot);
      if (file.type !== "source" || !at.placed) return [];
      const words = at.name.split("-");
      const last = words[words.length - 1] ?? "";
      const wanted = [words, ...plurals.filter((suffix) => last.endsWith(suffix) && last !== suffix)
        .map((suffix) => [...words.slice(0, -1), last.slice(0, -suffix.length)])];
      const names = [...(declared.get(file.path) ?? [])];
      const holds = names.some((name) => {
        const run = ` ${wordsOf(name).join(" ")} `;
        return wanted.some((each) => run.includes(` ${each.join(" ")} `));
      });
      if (holds) return [];
      const fix = `Name an export of ${file.path} with its file's words, such as \`${camel(words)}\` or ` +
        `\`create${camel(words).replace(/^./, (first) => first.toUpperCase())}\`; a family with no head exports its concept ` +
        "under the file's name. Or rename the file after what it exports.";
      return [{
        ...finding("R3", "export-name", file.path, fix),
        status: "violation" as const,
        blocking: true as const,
        limit: "" as const,
        category: "legacy-debt" as const,
      }];
    })
    .sort(byDebtKey);
}
