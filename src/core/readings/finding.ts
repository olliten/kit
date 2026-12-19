export type Rule = "R1" | "R2" | "R3" | "R4" | "M";

export interface Finding {
  readonly rule: Rule;
  readonly path: string;
  readonly fix: string;
  readonly debtKey: string;
}

export function finding(
  rule: Rule,
  check: string,
  path: string,
  fix: string,
  detail?: string,
): Finding {
  const debtKey = `${rule}:${check}:${path}${detail === undefined ? "" : `:${detail}`}`;
  return { rule, path, fix, debtKey };
}

export function byDebtKey(a: Finding, b: Finding): number {
  return a.debtKey < b.debtKey ? -1 : a.debtKey > b.debtKey ? 1 : 0;
}
