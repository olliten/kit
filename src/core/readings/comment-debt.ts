import type { SnapshotComment } from "../primitives/comment.js";
import type { Snapshot } from "../primitives/snapshot.js";
import { commentShape } from "./comment-shape.js";
import { type Finding, byDebtKey, finding } from "./finding.js";
import { legacyCodeOf, rootOf } from "./placement-of.js";

export interface CommentDebtFinding extends Finding {
  readonly status: "violation";
  readonly blocking: true;
  readonly limit: "";
  readonly category: "legacy-debt";
  readonly measures: { readonly "comment-lines": number };
}

const SHOWN = 3;
const SCRIPT = /\.[cm]?jsx?$/;

const joins = (run: readonly SnapshotComment[], next: SnapshotComment): boolean => {
  const last = run[run.length - 1];
  return (
    last !== undefined &&
    last.alone &&
    next.alone &&
    last.text.startsWith("//") &&
    next.text.startsWith("//") &&
    next.line === last.line + 1
  );
};

function runsOf(comments: readonly SnapshotComment[]): SnapshotComment[][] {
  const runs: SnapshotComment[][] = [];
  for (const comment of [...comments].sort((a, b) => a.line - b.line)) {
    const run = runs[runs.length - 1];
    if (run !== undefined && joins(run, comment)) run.push(comment);
    else runs.push([comment]);
  }
  return runs;
}

export function commentDebt(snapshot: Snapshot): CommentDebtFinding[] {
  const { srcRoot, oracleRoot, layout, comments: declared } = snapshot.config;
  const platforms = declared?.platforms ?? [];
  const held = (file: string): boolean =>
    rootOf(file, srcRoot) !== undefined || legacyCodeOf(file, layout?.legacy) || file.startsWith(`${oracleRoot}/`);
  const byFile = new Map<string, SnapshotComment[]>();
  for (const comment of snapshot.comments)
    if (held(comment.file)) byFile.set(comment.file, [...(byFile.get(comment.file) ?? []), comment]);
  const headlines =
    `cost: (a number with a unit), platform: (one of ${platforms.length === 0 ? "the config's comments.platforms" : platforms.join(", ")}), ` +
    "order: (… before …) or workaround: (an issue URL)";
  return [...byFile].flatMap(([file, comments]) => {
    const broken = runsOf(comments).flatMap((run) => {
      const text = run.map((comment) => comment.text).join("\n");
      const fault = commentShape(text, platforms, SCRIPT.test(file));
      return fault === undefined ? [] : [{ line: run[0]?.line ?? 1, lines: text.split("\n").length, fault }];
    });
    if (broken.length === 0) return [];
    const sites = broken.slice(0, SHOWN).map(({ line, fault }) => `${file}:${line} (${fault})`).join("; ");
    const more = broken.length > SHOWN ? ` and ${broken.length - SHOWN} more` : "";
    const fix =
      `In ${sites}${more}, make each comment one line of at most 100 characters that starts with one headline, ` +
      `${headlines}, or a tool directive with its reason, or delete it: behaviour belongs in the spec, and ` +
      "reasons belong in tests or commit messages.";
    return [{
      ...finding("R3", "comment-shape", file, fix),
      status: "violation" as const,
      blocking: true as const,
      limit: "" as const,
      category: "legacy-debt" as const,
      measures: { "comment-lines": broken.reduce((total, { lines }) => total + lines, 0) },
    }];
  }).sort(byDebtKey);
}
