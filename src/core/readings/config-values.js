                                                                 

                                                              
                                                                  

export const isRecord = (value         )                       =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const isText = (value         )                  => typeof value === "string";
export const isTexts = (value         )                             => Array.isArray(value) && value.every(isText);
export const isZone = (value         )                => value === "core" || value === "shell" || value === "substrate";
export const texts = (value         , what        )                    => {
  if (value === undefined) return [];
  if (!isTexts(value)) throw new Error(`The Kit configuration's ${what} must list text entries.`);
  return value;
};

export function normalizedPath(path        )         {
  const absolute = path.startsWith("/");
  const parts           = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
    else if (part !== ".." || !absolute) parts.push(part);
  }
  const joined = parts.join("/");
  return absolute ? `/${joined}` : joined || ".";
}

export const relativeLocation = (path        )          =>
  !path.includes("\\") && !/^[a-z]:/i.test(path) && !/[*?{}[\]!]/.test(path) && !path.startsWith("/");

