import type { ClaimRows } from "../primitives/claim.js";

export type GeneratedModule = { readonly text: string } | { readonly refusal: string };

// A field's words as one camel-case key, or null when it holds no word or starts with a digit.
const key = (field: string): string | null => {
  const [first, ...rest] = field.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (first === undefined || /^\d/.test(first)) return null;
  return [first.toLowerCase(), ...rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())].join("");
};

// The module a claim's rows generate: one constant named after the anchor, listing one object per row keyed by the
// header's fields, so code reads each value from the one table that states it. The same rows always give the same
// text, so the check can render it again and compare.
export function generatedModule(anchor: string, rows: ClaimRows | undefined): GeneratedModule {
  if (rows === undefined) return { refusal: `The claim ${anchor} holds no rows to generate from.` };
  const keys = rows.fields.map(key);
  if (keys.some((name) => name === null) || new Set(keys).size !== keys.length)
    return { refusal: `The fields of ${anchor} are not distinct names: ${rows.fields.join(", ")}.` };
  const name = anchor.toUpperCase().replace(/-/g, "_");
  if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) return { refusal: `The anchor ${anchor} does not name a constant.` };
  const objects = rows.cells.map(
    (cells) => `  { ${keys.map((field, index) => `${field}: ${JSON.stringify(cells[index] ?? "")}`).join(", ")} },\n`,
  );
  return { text: `export const ${name} = [\n${objects.join("")}] as const;\n` };
}
