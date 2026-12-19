import { normalizedPath } from "./config-values.js";

export function relativeImport(from: string, specifier: string, known: ReadonlySet<string>): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const directory = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : ".";
  const base = normalizedPath(`${directory}/${specifier}`);
  const stem = base.replace(/\.(?:js|mjs|ts|mts)$/, "");
  const candidates = [base, `${stem}.ts`, `${stem}.mts`, `${stem}.tsx`, `${base}/index.ts`];
  return candidates.find((candidate) => known.has(candidate));
}
