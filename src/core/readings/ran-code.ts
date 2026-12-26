import type { CodeToken } from "../primitives/code-token.js";
import type { FunctionSpan } from "../primitives/function-span.js";
import { digest } from "./fact-keys.js";

export function functionsRun(spans: readonly FunctionSpan[], ranLines: readonly number[]): number[] {
  return spans.flatMap((span, index) => (ranLines.some((line) => line >= span.lines[0] && line <= span.lines[1]) ? [index] : []));
}

const toolComment = /^\/[/*]\s*(?:[@#!/]|(?:node:coverage|c8|istanbul|v8)\b)/;

const commentCounts = (path: string, text: string): boolean =>
  toolComment.test(text) || (/\.[cm]?jsx?$/.test(path) && text.startsWith("/**"));

export function ranCode(path: string, tokens: readonly CodeToken[], spans: readonly FunctionSpan[], kept: readonly number[]): CodeToken[] {
  const keep = new Set(kept);
  const cut = spans.filter((_, index) => !keep.has(index));
  const out: CodeToken[] = [];
  let next = 0;
  for (const token of tokens) {
    while (next < cut.length && (cut[next]?.body[1] ?? 0) <= token.at[0]) next += 1;
    const body = cut[next]?.body;
    if (body !== undefined && token.at[0] >= body[0]) {
      if (token.at[0] === body[0]) out.push({ at: [body[0], body[1]], text: "{}", comment: false, line: token.line });
      continue;
    }
    if (!token.comment || commentCounts(path, token.text)) out.push(token);
  }
  return out;
}

export const ranState = (
  path: string,
  tokens: readonly CodeToken[],
  spans: readonly FunctionSpan[],
  kept: readonly number[],
  source?: string,
): string => {
  const code = ranCode(path, tokens, spans, kept);
  if (source === undefined) return `ran:${digest(JSON.stringify(code.map((token) => [token.line, token.text])))}`;
  let line = 1;
  let at = 0;
  const lineAt = (offset: number): number => {
    for (; at < offset; at++) {
      const ch = source.charCodeAt(at);
      if (ch === 10 || ch === 0x2028 || ch === 0x2029) line++;
      else if (ch === 13) {
        line++;
        if (at + 1 < offset && source.charCodeAt(at + 1) === 10) at++;
      }
    }
    return line;
  };
  return `ran-lines:${digest(JSON.stringify(code.map((token) => [lineAt(token.at[0]), token.text])))}`;
};
