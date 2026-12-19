import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";

export interface FilesystemRead {
  readonly operation: "readText" | "entries";
  readonly arguments: readonly [string];
  readonly result: string | readonly (readonly [string, string])[];
}

export interface Filesystem {
  readText(path: string, trace: FilesystemRead[]): string;
  entries(
    path: string,
    trace: FilesystemRead[],
  ): readonly {
    readonly name: string;
    readonly directory: boolean;
    readonly file: boolean;
  }[];
  state(path: string): string;
  kind(path: string): string;
  modified(path: string): number | undefined;
  version(path: string): { readonly id: string; readonly changed: number } | undefined;
}

function readText(path: string, trace: FilesystemRead[]): string {
  const bytes = readFileSync(path);
  trace.push({
    operation: "readText",
    arguments: [path],
    result: createHash("sha256").update(bytes).digest("hex"),
  });
  return bytes.toString("utf8");
}

function entries(path: string, trace: FilesystemRead[]) {
  const listed = readdirSync(path, { withFileTypes: true }).map((entry) => ({
    name: entry.name,
    directory: entry.isDirectory(),
    file: entry.isFile(),
  }));
  trace.push({
    operation: "entries",
    arguments: [path],
    result: listed
      .map((entry): readonly [string, string] => [
        entry.name,
        entry.directory ? "directory" : entry.file ? "file" : "other",
      ])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  });
  return listed;
}

function state(path: string): string {
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return "absent";
  }
  if (stat.isDirectory())
    return `directory:${createHash("sha256")
      .update(JSON.stringify(readdirSync(path, { withFileTypes: true }).map((entry) => [entry.name, entry.isDirectory()]).sort()))
      .digest("hex")}`;
  return `file:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;
}

function kind(path: string): string {
  try {
    return statSync(path).isDirectory() ? "directory" : "file";
  } catch {
    return "absent";
  }
}

function modified(path: string): number | undefined {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return undefined;
  }
}

function version(path: string): { readonly id: string; readonly changed: number } | undefined {
  let stat;
  try {
    stat = statSync(path, { bigint: true });
  } catch {
    return undefined;
  }
  return {
    id: `${stat.isDirectory() ? "directory" : "file"}:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`,
    changed: Number(stat.ctimeNs) / 1e6,
  };
}

export const filesystem: Filesystem = {
  readText,
  entries,
  state,
  kind,
  modified,
  version,
};
