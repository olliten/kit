import type { Finding } from "./finding.js";

const MAX_FILES = 15;

export interface DebtSummaryOptions {
  readonly waitingTests?: number;
  readonly unrecorded?: boolean;
}

export function debtSummary(
  findings: readonly (Finding & { readonly category?: string })[],
  app?: string,
  options?: DebtSummaryOptions,
): string {
  const label = app === undefined ? "Kit status" : `Kit status (${app})`;
  const active = findings.filter((item) => item.category !== "checker-limit");
  const limits = findings.filter((item) => item.category === "checker-limit");
  const evidenceNotes: string[] = [];
  if (options?.unrecorded === true) {
    evidenceNotes.push(
      "Note: execution obligations are not established — configure a recording test command with {dir} and run `kit verify`.",
    );
  }
  if ((options?.waitingTests ?? 0) > 0) {
    evidenceNotes.push(
      `Note: ${options?.waitingTests} tests have no current execution evidence — run \`kit verify\` before treating R4:ungoverned-function findings as debt.`,
    );
  }
  if (active.length === 0) {
    const limitNote = limits.length === 0 ? "" : ` (${limits.length} checker limits)`;
    const tail = evidenceNotes.length === 0 ? "" : `\n${evidenceNotes.join("\n")}`;
    return `${label}: 0 findings${limitNote}${tail}\n`;
  }

  const byCheck = new Map<string, number>();
  const byFile = new Map<string, Map<string, number>>();

  for (const item of active) {
    const parts = item.debtKey.split(":");
    const check = `${parts[0] ?? item.rule}:${parts[1] ?? "finding"}`;
    byCheck.set(check, (byCheck.get(check) ?? 0) + 1);
    const fileMap = byFile.get(item.path) ?? new Map<string, number>();
    fileMap.set(check, (fileMap.get(check) ?? 0) + 1);
    byFile.set(item.path, fileMap);
  }

  const lines: string[] = [
    `${label}: ${active.length} findings across ${byFile.size} files` +
      (limits.length === 0 ? "" : ` (${limits.length} checker limits)`),
    ...evidenceNotes,
    "",
    "By rule:",
  ];
  const sortedChecks = [...byCheck.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (const [check, count] of sortedChecks) {
    lines.push(`  ${String(count).padStart(4)}  ${check}`);
  }

  const sortedFiles = [...byFile.entries()]
    .map(([path, checks]) => {
      let total = 0;
      for (const n of checks.values()) total += n;
      const breakdown = [...checks.entries()]
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .map(([check, n]) => `${check.slice(check.indexOf(":") + 1)}×${n}`)
        .join(", ");
      return { path, total, breakdown };
    })
    .sort((a, b) => b.total - a.total || (a.path < b.path ? -1 : 1));

  lines.push("", `Top files (${Math.min(sortedFiles.length, MAX_FILES)} of ${sortedFiles.length}):`);
  for (const row of sortedFiles.slice(0, MAX_FILES)) {
    lines.push(`  ${String(row.total).padStart(4)}  ${row.path}  (${row.breakdown})`);
  }
  return `${lines.join("\n")}\n`;
}
