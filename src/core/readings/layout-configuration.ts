import { isRecord, isText, relativeLocation } from "./config-values.js";

export function configuredLayout(
  declaration: unknown,
): { readonly legacy: readonly string[]; readonly tools?: readonly string[] } {
  const legacy = isRecord(declaration) ? declaration["legacy"] : undefined;
  const tools = isRecord(declaration) ? declaration["tools"] : undefined;
  if (
    !isRecord(declaration) ||
    Object.keys(declaration).some((key) => key !== "legacy" && key !== "tools") ||
    !Array.isArray(legacy) ||
    (tools !== undefined && !Array.isArray(tools))
  )
    throw new Error("Declare layout as a mapping with a legacy list and optional tools list of relative files or directories.");
  const normalizedLegacy = normalizedLocations(legacy, "legacy");
  const normalizedTools = tools === undefined ? undefined : normalizedLocations(tools, "tools");
  return normalizedTools === undefined ? { legacy: normalizedLegacy } : { legacy: normalizedLegacy, tools: normalizedTools };
}

function normalizedLocations(list: readonly unknown[], role: "legacy" | "tools"): readonly string[] {
  const locations = list.map((path: unknown) => {
    if (
      !isText(path) ||
      !path ||
      path.trim() !== path ||
      !relativeLocation(path) ||
      path.replace(/\/$/, "").split("/").some((part) => !part || part === "." || part === "..")
    )
      throw new Error(`Layout ${role} locations must be relative files or directories without patterns or dot segments.`);
    return path.replace(/\/$/, "");
  });
  return [...new Set(locations)].sort();
}
