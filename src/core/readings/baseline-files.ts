export const baselineFileOf = (directory: string, path: string): string => `${directory}/${path.replaceAll("/", "+")}.json`;

const pathOf = (key: string): string => key.split(":")[2] ?? key;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function mergedBaseline(files: readonly { readonly path: string; readonly text: string }[]): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const { path, text } of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`${path}: a baseline file is a record of debt keys.`);
    }
    if (!isRecord(parsed)) throw new Error(`${path}: a baseline file is a record of debt keys.`);
    for (const [key, entry] of Object.entries(parsed)) {
      const reason: unknown = isRecord(entry) && Object.hasOwn(entry, "reason") ? entry["reason"] : undefined;
      if (reason !== undefined && (typeof reason !== "string" || reason.trim() === ""))
        throw new Error(`${path}: the reason of ${key} is a nonempty string.`);
      merged[key] = entry;
    }
  }
  return merged;
}

export function baselineFiles(directory: string, record: Readonly<Record<string, unknown>>): Map<string, string> {
  const groups = new Map<string, Record<string, unknown>>();
  for (const key of Object.keys(record).sort()) {
    const file = baselineFileOf(directory, pathOf(key));
    const group = groups.get(file) ?? {};
    group[key] = record[key];
    groups.set(file, group);
  }
  return new Map([...groups].map(([file, group]) => [file, `${JSON.stringify(group, null, 2)}\n`]));
}
