import { createHash } from "node:crypto";

// platform: Node hashes a lone UTF-16 surrogate as U+FFFD, so chunks keep each pair whole
export const digest =(value                                        )         => {
  const hash = createHash("sha256");
  if (typeof value === "string" || value instanceof Uint8Array) hash.update(value);
  else for (const chunk of value) hash.update(chunk);
  return hash.digest("hex");
};

                                
                          
                              
                           
                           
                                                                
                                                           
                                                            
 

const KEY_VERSION = 13;

export function projectKey(inputs               )         {
  const sorted = (entries                                        ) =>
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

export function importClosures(files                   , edges                                        )                        {
  const closures = new Map                  ();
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
  project        ,
  file        ,
  closure                   ,
  digests                             ,
  outlines                             ,
  roles                             ,
)         {
  return digest(
    JSON.stringify([
      project,
      [file, digests.get(file) ?? null, roles.get(file) ?? null],
      closure.filter((path) => path !== file).map((path) => [path, outlines.get(path) ?? digests.get(path) ?? null, roles.get(path) ?? null]),
    ]),
  );
}
