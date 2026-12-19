import type { Snapshot } from "../primitives/snapshot.js";
import { type Finding, byDebtKey, finding } from "./finding.js";

const TWINS: Readonly<Record<string, string>> = { ".mts": ".mjs", ".cts": ".cjs", ".ts": ".js" };

export function twinOf(module: string): string | undefined {
  const extension = Object.keys(TWINS).find((each) => module.endsWith(each));
  return extension === undefined ? undefined : module.slice(0, -extension.length) + TWINS[extension];
}

export function strippedCheck(snapshot: Snapshot): Finding[] {
  return (snapshot.config.stripped ?? [])
    .flatMap((module) => {
      const twin = twinOf(module);
      const source = snapshot.files.find((file) => file.path === module);
      const current = snapshot.files.find((file) => file.path === twin);
      if (source?.stripped !== undefined && current?.digest === source.stripped) return [];
      const fix = source === undefined
        ? `Write ${module}, the TypeScript module ${twin} is stripped from, or stop listing it under stripped.`
        : `Edit ${module}, not ${twin}, and run \`kit generate\` to write ${twin} as its types stripped.`;
      return [finding("R3", "stripped-module", module, fix)];
    })
    .sort(byDebtKey);
}
