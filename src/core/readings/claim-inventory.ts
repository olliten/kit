import type { Nodes, Table, TableRow, Text } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";
import type { ClaimMarker, ClaimRows } from "../primitives/claim.js";

export interface ClaimInventory {
  readonly declarations: readonly ClaimMarker[];
  readonly references: readonly ClaimMarker[];
}

export const claimMarkdown = (text: string) =>
  fromMarkdown(text, { extensions: [gfmTable()], mdastExtensions: [gfmTableFromMarkdown()] });

const moduleNames = (value: string): readonly string[] | null => {
  if (!/^\{\{[^{}\\]+\}\}(?:\s*,\s*\{\{[^{}\\]+\}\})*\s*$/.test(value)) return null;
  const terms = [...value.matchAll(/\{\{([^{}]+)\}\}/g)].map((term) => (term[1] ?? "").trim());
  if (terms.some((term) => !term) ||
      new Set(terms.map((term) => term.toLowerCase())).size !== terms.length) return null;
  return terms;
};

type Range = readonly [start: number, end: number];

const columnLabel = (table: Table, index: number): string => {
  const cell = table.children[0]?.children[index];
  return cell?.children.length === 1 && cell.children[0]?.type === "text" ? cell.children[0].value.trim() : "";
};

// Trimming here keeps every range on words, so ranges of neighbouring declarations never touch.
const span = (text: string, start: number, end: number, separator = ""): Range[] => {
  let from = start;
  let to = end;
  while (from < to && /\s/.test(text[from] ?? "")) from++;
  while (to > from && /\s/.test(text[to - 1] ?? "")) to--;
  if (separator && text.slice(from, to).endsWith(separator)) {
    to -= separator.length;
    while (to > from && /\s/.test(text[to - 1] ?? "")) to--;
  }
  return from < to ? [[from, to]] : [];
};

// Phrasing content's offsets, which leave out a heading's hashes and a cell's pipes.
const inline = (node: Nodes): Range | null => {
  if (!("children" in node)) return null;
  const start = node.children[0]?.position?.start.offset;
  const end = node.children.at(-1)?.position?.end.offset;
  return start === undefined || end === undefined ? null : [start, end];
};

const closingAnchor = (node: Nodes, pattern: string): string | null => {
  if (!("children" in node)) return null;
  const tail = node.children.at(-1);
  if (tail?.type !== "text") return null;
  for (const match of tail.value.matchAll(new RegExp(pattern, "g")))
    if (tail.value.slice(match.index + match[0].length).trim() === "") return match[0].slice(2, -1);
  return null;
};

// The source offset of a text node's closing anchor; escapes make its value's offsets differ from the source's.
const anchorOffset = (tail: Text, text: string, pattern: string): number | null => {
  const start = tail.position?.start.offset;
  const end = tail.position?.end.offset;
  if (start === undefined || end === undefined) return null;
  const source = text.slice(start, end);
  for (const match of source.matchAll(new RegExp(pattern, "g")))
    if (source.slice(match.index + match[0].length).trim() === "") return start + match.index;
  return null;
};

// A legacy claim's explanatory blocks. Module rows are relationships, a claim declared inside is its own text,
// and a lead that is one word and a colon only labels the bullets under it.
const explanation = (node: Nodes, text: string, pattern: string): Range[] => {
  const within = (child: Nodes): Range[] => explanation(child, text, pattern);
  if (node.type === "list" || node.type === "blockquote") return node.children.flatMap(within);
  if (node.type === "listItem") {
    const [lead, ...rest] = node.children;
    if (lead?.type !== "paragraph") return node.children.flatMap(within);
    const range = inline(lead);
    const words = range === null ? "" : text.slice(range[0], range[1]).trim();
    if (/^(Implementation|Proof):/.test(words) || closingAnchor(lead, pattern) !== null) return [];
    return [...(/^[^\s:]+:$/.test(words) ? [] : within(lead)), ...rest.flatMap(within)];
  }
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? [] : span(text, start, end);
};

// A law section is its heading's explanation and what follows it up to the bullet that closes with its id.
const lawText = (heading: Nodes, siblings: readonly Nodes[], id: string, text: string, pattern: string): Range[] => {
  const range = inline(heading);
  const dash = range === null ? -1 : text.slice(range[0], range[1]).indexOf("—");
  const ranges: Range[] = range === null || dash < 0 ? [] : span(text, range[0] + dash + 1, range[1]);
  for (const node of siblings) {
    if (node.type === "heading") break;
    for (const block of node.type === "list" ? node.children : [node]) {
      if (block.type === "listItem" && block.children[0] !== undefined &&
          closingAnchor(block.children[0], pattern) === id) return ranges;
      ranges.push(...explanation(block, text, pattern));
    }
  }
  return ranges;
};

const rowText = (table: Table, row: TableRow, text: string, anchor: number, separator: string): Range[] =>
  row.children.flatMap((cell, index) => {
    const label = columnLabel(table, index);
    const range = inline(cell);
    if (label === "Implementation" || label === "Proof" || range === null) return [];
    return index === row.children.length - 1
      ? span(text, range[0], Math.min(range[1], anchor), separator)
      : span(text, range[0], range[1]);
  });

export function tableModules(
  table: Table,
  row: TableRow,
  text: string,
  anchor: string,
  separator = "·",
): Pick<ClaimMarker, "implementation" | "proof"> | null {
  const roles: { implementation?: readonly string[]; proof?: readonly string[] } = {};
  const seen = new Set<string>();
  for (const index of (table.children[0]?.children ?? []).keys()) {
    const label = columnLabel(table, index);
    if (label !== "Implementation" && label !== "Proof") continue;
    if (seen.has(label)) return null;
    seen.add(label);
    const valueCell = row.children[index];
    if (valueCell === undefined) continue;
    if (valueCell.children.some((child) => child.type !== "text")) return null;
    if (valueCell.children.length === 0) continue;
    const start = valueCell.children[0]?.position?.start.offset;
    const end = valueCell.children.at(-1)?.position?.end.offset;
    if (start === undefined || end === undefined) return null;
    let value = text.slice(start, end).trim();
    if (index === row.children.length - 1) {
      value = value.replace(new RegExp(`${anchor}\\s*$`), "").trim();
      if (separator && value.endsWith(separator)) value = value.slice(0, -separator.length).trim();
    }
    if (!value) continue;
    const terms = moduleNames(value);
    if (terms === null) return null;
    roles[label === "Implementation" ? "implementation" : "proof"] = terms;
  }
  return roles;
}

// The table a list claim holds right after its promise paragraph: its rows, data the one claim holds over. A legacy
// claim's blocks are its explanation, so it holds none.
export function heldTable(node: Nodes, legacy = false): Table | undefined {
  const table = !legacy && node.type === "listItem" ? node.children[1] : undefined;
  return table?.type === "table" ? table : undefined;
}

// What a cell reads as: its words and code, without the Markdown around them.
const cellText = (node: Nodes): string =>
  node.type === "text" || node.type === "inlineCode"
    ? node.value
    : node.type === "break"
      ? " "
      : "children" in node
        ? node.children.map(cellText).join("")
        : "";

export function claimRows(table: Table): ClaimRows {
  const [header, ...rows] = table.children;
  return {
    fields: (header?.children ?? []).map((cell) => cellText(cell).trim()),
    cells: rows.map((row) => row.children.map((cell) => cellText(cell).trim())),
  };
}

// Only these two exact metadata rows may follow a claim's closing paragraph, or the table of rows it holds. They
// describe relationships to modules, independently of where those modules live.
export function claimModules(node: Nodes, text: string, legacy = false): Pick<ClaimMarker, "implementation" | "proof"> | null {
  if (node.type !== "listItem") return null;
  const blocks = heldTable(node, legacy) === undefined ? node.children : node.children.filter((_, index) => index !== 1);
  if (blocks.length !== 2) return null;
  const [paragraph, list] = blocks;
  if (paragraph?.type !== "paragraph" || list?.type !== "list" || list.ordered) return null;
  const roles: { implementation?: readonly string[]; proof?: readonly string[] } = {};
  for (const item of list.children) {
    const row = item.children[0];
    const start = row?.position?.start.offset;
    const end = row?.position?.end.offset;
    const value = start === undefined || end === undefined ? "" : text.slice(start, end);
    if (legacy && !/^(Implementation|Proof):/.test(value)) continue;
    if (
      item.children.length !== 1 ||
      row?.type !== "paragraph" ||
      row.children.some((child) => child.type !== "text")
    )
      return null;
    if (start === undefined || end === undefined) return null;
    // Reference resolution uses literal source notation, not decoded escapes or HTML entities.
    const match = /^(Implementation|Proof):\s*(\{\{[^{}\\]+\}\}(?:\s*,\s*\{\{[^{}\\]+\}\})*)\s*$/.exec(
      value,
    );
    if (match === null) return null;
    const role = match[1] === "Implementation" ? "implementation" : "proof";
    const terms = moduleNames(match[2] ?? "");
    if (roles[role] !== undefined || terms === null) return null;
    roles[role] = terms;
  }
  return Object.keys(roles).length === 0 ? null : roles;
}

export function claimInventory(
  text: string,
  options: {
    readonly separator?: string;
    readonly legacy?: boolean;
    readonly anchor?: string;
  } = {},
): ClaimInventory {
  const root = claimMarkdown(text);
  const declarations: ClaimMarker[] = [];
  const references: ClaimMarker[] = [];
  const declared = new Map<Text, number>();
  let legacyHeading: string | null = null;
  let legacyHeadingLine = 0;
  let headingMarkerConsumed = false;
  const pattern = options.anchor ?? "\\{#[\\w-]+\\}";
  const matches = (value: string): RegExpStringIterator<RegExpExecArray> =>
    value.matchAll(new RegExp(pattern, "g"));
  const marker = (node: Text, match: RegExpExecArray): ClaimMarker => ({
    anchor: match[0].slice(2, -1),
    line:
      (node.position?.start.line ?? 1) + node.value.slice(0, match.index).split("\n").length - 1,
  });
  const named = (node: Nodes): string[] =>
    node.type === "text"
      ? [...node.value.matchAll(/\{\{([^{}]+)\}\}/g)].map((match) => (match[1] ?? "").trim())
      : node.type !== "inlineCode" && "children" in node
        ? node.children.flatMap(named)
        : [];
  const separator = options.separator ?? "·";
  const lead = (node: Nodes, anchor: number): Range[] => {
    const range = inline(node);
    return range === null ? [] : span(text, range[0], Math.min(range[1], anchor), separator);
  };
  const close = (
    node: Nodes,
    modules: Pick<ClaimMarker, "implementation" | "proof"> = {},
    promise: Nodes = node,
    words: (anchor: number) => Range[] = (anchor) => lead(node, anchor),
    rows?: ClaimRows,
  ): void => {
    if (!("children" in node)) return;
    const tail = node.children.at(-1);
    if (tail?.type !== "text") return;
    const terms = [
      ...new Set([...named(promise), ...(modules.implementation ?? []), ...(modules.proof ?? [])]),
    ];
    for (const match of matches(tail.value)) {
      if (tail.value.slice(match.index + match[0].length).trim() !== "") continue;
      declared.set(tail, match.index);
      const at = { ...marker(tail, match), text: words(anchorOffset(tail, text, pattern) ?? text.length) };
      const held = rows === undefined ? at : { ...at, rows };
      const claim = terms.length === 0 ? held : { ...held, terms, ...modules };
      if (options.legacy && legacyHeading === claim.anchor && !headingMarkerConsumed) {
        headingMarkerConsumed = true;
        const index = declarations.findIndex(
          (heading) => heading.anchor === legacyHeading && heading.line === legacyHeadingLine,
        );
        const heading = declarations[index];
        if (heading !== undefined && terms.length > 0)
          declarations[index] = { ...heading, terms, ...modules };
      } else declarations.push(claim);
    }
  };
  const visit = (node: Nodes, siblings: readonly Nodes[] = [], index = 0): void => {
    if (node.type === "code") return;
    if (node.type === "table") {
      for (const row of node.children.slice(1)) {
        const cell = row.children.at(-1);
        if (cell !== undefined)
          close(cell, tableModules(node, row, text, pattern, options.separator) ?? {}, row, (anchor) =>
            rowText(node, row, text, anchor, separator),
          );
      }
    }
    if (node.type === "listItem") {
      const modules = claimModules(node, text, options.legacy);
      const table = heldTable(node, options.legacy);
      const paragraph =
        options.legacy || modules !== null || table !== undefined ? node.children[0] : node.children.at(-1);
      const more = (): Range[] =>
        options.legacy ? node.children.slice(1).flatMap((child) => explanation(child, text, pattern)) : [];
      const cells = (): Range[] =>
        (table?.children ?? []).flatMap((row) =>
          row.children.flatMap((cell) => {
            const range = inline(cell);
            return range === null ? [] : span(text, range[0], range[1]);
          }),
        );
      if (paragraph?.type === "paragraph")
        close(
          paragraph,
          modules ?? {},
          table === undefined ? paragraph : node,
          (anchor) => [...lead(paragraph, anchor), ...more(), ...cells()],
          table === undefined ? undefined : claimRows(table),
        );
    }
    if (node.type === "heading") {
      legacyHeading = null;
      headingMarkerConsumed = false;
      close(node);
      if (options.legacy && options.separator !== undefined && node.depth === 3) {
        const value = node.children
          .map((child) => (child.type === "text" ? child.value : ""))
          .join("");
        const prefix = `law ${options.separator} `;
        const law = value.startsWith(prefix)
          ? /^([\w-]+)(?:\s+—\s+.*)?$/.exec(value.slice(prefix.length))
          : null;
        if (law?.[1]) {
          legacyHeading = law[1];
          legacyHeadingLine = node.position?.start.line ?? 1;
          if (
            !declarations.some(
              (claim) => claim.anchor === law[1] && claim.line === node.position?.start.line,
            )
          )
            declarations.push({
              anchor: law[1],
              line: node.position?.start.line ?? 1,
              text: lawText(node, siblings.slice(index + 1), law[1], text, pattern),
            });
        }
      }
    }
    if (node.type === "text") {
      for (const match of matches(node.value)) {
        if (declared.get(node) !== match.index) references.push(marker(node, match));
      }
    }
    if (node.type === "inlineCode") {
      for (const match of matches(node.value)) {
        references.push({ anchor: match[0].slice(2, -1), line: node.position?.start.line ?? 1 });
      }
    }
    if ("children" in node) {
      const children: readonly Nodes[] = node.children;
      for (const [position, child] of children.entries()) visit(child, children, position);
    }
  };
  visit(root);
  return { declarations, references };
}
