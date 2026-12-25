                                                                                               

const record = (value         )                                             =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const appPath = (path         )                 =>
  typeof path === "string" && path.length > 0 && !path.startsWith("/") && !path.includes("\\") &&
  !path.split("/").some((part) => part === ".." || part === "." || part === "");

const keys = (value                                   , allowed                   )          =>
  Object.keys(value).every((key) => allowed.includes(key));

export function browserMapOf(value         )                                 {
  if (!record(value) || value["version"] !== 1 || !keys(value, ["version", "scripts", "external"])) return undefined;
  const scripts = value["scripts"];
  const external = value["external"] ?? [];
  if (!Array.isArray(scripts) || !Array.isArray(external) || !external.every((prefix) => typeof prefix === "string" && prefix.length > 0))
    return undefined;
  const out                     = [];
  const seen = new Set        ();
  for (const script of scripts) {
    if (!record(script) || !keys(script, ["scriptHash", "base", "map"])) return undefined;
    const { scriptHash, base, map } = script;
    if (typeof scriptHash !== "string" || !/^[0-9a-f]{64}$/.test(scriptHash) || seen.has(scriptHash)) return undefined;
    if (!(base === "" || appPath(base)) || !appPath(map)) return undefined;
    seen.add(scriptHash);
    out.push({ scriptHash, base, map });
  }
  return { version: 1, scripts: out, external: [...external] };
}
