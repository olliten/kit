import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, rmSync, writeFileSync } from "node:fs";

// Plain text files a launcher reads and writes outside a snapshot: configs, baselines, spec listings, the
// directories a command fills for itself, and a new file created only when none exists.
export interface TextFiles {
  read(path: string): string;
  readChunks(path: string): Iterable<string>;
  write(path: string, text: string): void;
  // Creates the file with this text, and answers false, writing nothing, when anything already exists at the path.
  create(path: string, text: string): boolean;
  writeChunks(path: string, chunks: Iterable<string>): void;
  exists(path: string): boolean;
  entries(path: string): readonly { readonly name: string; readonly directory: boolean; readonly file: boolean }[];
  directory(path: string): void;
  remove(path: string): void;
}

export const textFiles: TextFiles = {
  read: (path) => readFileSync(path, "utf8"),
  *readChunks(path) {
    const file = openSync(path, "r");
    try {
      const buffer = new Uint8Array(64 * 1024);
      const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
      for (let size = readSync(file, buffer); size > 0; size = readSync(file, buffer)) {
        const chunk = decoder.decode(buffer.subarray(0, size), { stream: true });
        if (chunk.length > 0) yield chunk;
      }
      const tail = decoder.decode();
      if (tail.length > 0) yield tail;
    } finally {
      closeSync(file);
    }
  },
  write(path, text) {
    writeFileSync(path, text);
  },
  create(path, text) {
    try {
      writeFileSync(path, text, { flag: "wx" });
      return true;
    } catch (error) {
      if (error instanceof Error && Reflect.get(error, "code") === "EEXIST") return false;
      throw error;
    }
  },
  writeChunks(path, chunks) {
    const file = openSync(path, "w");
    try {
      for (const chunk of chunks) writeFileSync(file, chunk);
    } finally {
      closeSync(file);
    }
  },
  exists: (path) => existsSync(path),
  entries: (path) =>
    readdirSync(path, { withFileTypes: true }).map((entry) => ({
      name: entry.name,
      directory: entry.isDirectory(),
      file: entry.isFile(),
    })),
  directory(path) {
    mkdirSync(path, { recursive: true });
  },
  remove(path) {
    rmSync(path, { recursive: true, force: true });
  },
};
