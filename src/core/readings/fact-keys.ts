import { createHash } from "node:crypto";

// platform: Node hashes a lone UTF-16 surrogate as U+FFFD, so chunks keep each pair whole
export const digest =(value: string | Uint8Array | Iterable<string>): string => {
  const hash = createHash("sha256");
  if (typeof value === "string" || value instanceof Uint8Array) hash.update(value);
  else for (const chunk of value) hash.update(chunk);
  return hash.digest("hex");
};

export interface ProjectInputs {
  readonly engine: string;
  readonly typescript: string;
  readonly config: unknown;
  readonly options: string;
  readonly declarations: readonly (readonly [string, string])[];
  readonly globals: readonly (readonly [string, string])[];
  readonly adapters: readonly (readonly [string, string])[];
}

const KEY_VERSION = 12;

export function projectKey(inputs: ProjectInputs): string {
  const sorted = (entries: readonly (readonly [string, string])[]) =>
    [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return digest(
    JSON.stringify({
      version: KEY_VERSION,
      engine: inputs.engine,
      typescript: inputs.typescript,
      config: inputs.config,
      options: inputs.options,
      declarations: sorted(inputs.declarations),
      globals: sorted(inputs.globals),
      adapters: sorted(inputs.adapters),
    }),
  );
}

export function importClosures(files: readonly string[], edges: ReadonlyMap<string, readonly string[]>): Map<string, string[]> {
  const closures = new Map<string, string[]>();
  for (const file of files) {
    const seen = new Set([file]);
    const pending = [file];
    for (let next = pending.pop(); next !== undefined; next = pending.pop())
      for (const target of edges.get(next) ?? [])
        if (!seen.has(target)) {
          seen.add(target);
          pending.push(target);
        }
    closures.set(file, [...seen].sort());
  }
  return closures;
}

export function factsKey(
  project: string,
  file: string,
  closure: readonly string[],
  digests: ReadonlyMap<string, string>,
  outlines: ReadonlyMap<string, string>,
  roles: ReadonlyMap<string, string>,
): string {
  return digest(
    JSON.stringify([
      project,
      [file, digests.get(file) ?? null, roles.get(file) ?? null],
      closure.filter((path) => path !== file).map((path) => [path, outlines.get(path) ?? digests.get(path) ?? null, roles.get(path) ?? null]),
    ]),
  );
}
