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

export const ranState = (path: string, tokens: readonly CodeToken[], spans: readonly FunctionSpan[], kept: readonly number[]): string =>
  `ran:${digest(JSON.stringify(ranCode(path, tokens, spans, kept).map((token) => [token.line, token.text])))}`;
