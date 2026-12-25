import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, rmSync, writeFileSync } from "node:fs";

                            
                             
                                             
                                          
                                                            
                                
                                                                                                                   
                                
                             
 

export const textFiles            = {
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
