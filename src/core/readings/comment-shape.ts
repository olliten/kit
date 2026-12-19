const HEADLINE = /^(cost|platform|order|workaround):(.*)$/;
const UNIT =
  /\d(?:[\d.,]*\d)?\s?(?:×|%|(?:ns|µs|us|ms|s|min|h|B|KB|kB|MB|GB|bytes|items|ops|calls|files|lines|rows|nodes|tokens|frames|px|x)(?![\w]))/;
const ISSUE = /https?:\/\/\S*\d/;
const ORDER = /\S\s+before\s+\S/;
const LIMIT = 100;

const escaped = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function directive(body: string): string | undefined | null {
  if (/^@ts-ignore\b/.test(body)) return "@ts-ignore is refused: use @ts-expect-error with a reason";
  const expected = /^@ts-expect-error\b[\s:-]*(.*)$/.exec(body);
  if (expected !== null) return expected[1]?.trim() ? undefined : "@ts-expect-error needs a reason";
  const biome = /^biome-ignore(?:-all|-start|-end)?\b(.*)$/.exec(body);
  if (biome !== null) return /:\s*\S/.test(biome[1] ?? "") ? undefined : "biome-ignore needs a reason after its colon";
  if (/^eslint-enable\b/.test(body)) return undefined;
  if (/^eslint-disable(?:-next-line|-line)?\b/.test(body))
    return /\s--\s*\S/.test(body) ? undefined : "eslint-disable needs a reason after --";
  return null;
}

function headline(name: string, said: string, platforms: readonly string[]): string | undefined {
  if (name === "cost") return UNIT.test(said) ? undefined : "cost: needs a number with a unit";
  if (name === "platform")
    return platforms.some((entry) => new RegExp(`(?<![\\w.])${escaped(entry)}(?!\\w)`).test(said))
      ? undefined
      : `platform: needs one of ${platforms.length === 0 ? "the config's comments.platforms" : platforms.join(", ")}`;
  if (name === "order") return ORDER.test(said) ? undefined : "order: needs the form … before …";
  return ISSUE.test(said) ? undefined : "workaround: needs an issue URL";
}

const TYPE_TAG =
  /^(?:\s*@(?:type|param|returns?|typedef|template|this|satisfies|property|prop|callback|overload|enum|implements|extends|augments)\b(?:\s+[\w$.[\]=]+)?\s*)+$/;

function typesOnly(text: string): boolean {
  if (!text.startsWith("/**") || !text.endsWith("*/")) return false;
  let body = text.slice(3, -2).replace(/^[ \t]*\*/gm, " ");
  for (let inner = body.replace(/\{[^{}]*\}/g, " "); inner !== body; inner = body.replace(/\{[^{}]*\}/g, " ")) body = inner;
  return !/[{}]/.test(body) && TYPE_TAG.test(body);
}

export function commentShape(
  text: string,
  platforms: readonly string[],
  script = false,
): string | undefined {
  if (script && typesOnly(text)) return undefined;
  if (/[\n\r]/.test(text.trim())) return "it spans more than one line";
  const block = text.startsWith("/*");
  const body = (block ? text.slice(text.startsWith("/**") ? 3 : 2, -2) : text.slice(2)).trim();
  if (/^\/\/\/\s*<reference\b[^>]*\/>\s*$/.test(text.trim())) return undefined;
  const tool = directive(body);
  if (tool !== null) return tool;
  if (block) return "it is a block comment";
  if (text.trim().length > LIMIT) return `it is longer than ${LIMIT} characters`;
  const match = HEADLINE.exec(body);
  if (match === null) return "it has no headline";
  const [, name = "", rest = ""] = match;
  const said = rest.trim();
  if (!said) return `its ${name}: headline says nothing`;
  if (HEADLINE.test(said)) return "it has more than one headline";
  return headline(name, said, platforms);
}
