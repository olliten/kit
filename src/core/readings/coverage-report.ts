export interface CoveredFile {
  readonly file: string;
  readonly functions: readonly { readonly name: string; readonly line: number; readonly count: number }[];
}

const ANONYMOUS = /^\(?anonymous_\d+\)?$/;

function lcovFunctions(text: string): { readonly file: string; readonly functions: readonly { readonly name: string; readonly line: number; readonly count: number }[] }[] {
  const files: { file: string; functions: { name: string; line: number; count: number }[] }[] = [];
  let file: string | null = null;
  let listed: { name: string; line: number; count: number }[] = [];
  let counted = new Set<number>();
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("SF:")) {
      file = line.slice(3).trim();
      listed = [];
      counted = new Set();
    } else if (line.startsWith("FN:") && file !== null) {
      const match = /^FN:(\d+)(?:,\d+)?,(.+)$/.exec(line);
      if (match?.[1] !== undefined && match[2] !== undefined) listed.push({ name: match[2], line: Number(match[1]), count: 0 });
    } else if (line.startsWith("FNDA:") && file !== null) {
      const match = /^FNDA:(\d+),(.+)$/.exec(line);
      const index = listed.findIndex((each, at) => each.name === match?.[2] && !counted.has(at));
      const entry = listed[index];
      if (entry !== undefined && match?.[1] !== undefined) {
        entry.count = Number(match[1]);
        counted.add(index);
      }
    } else if (line === "end_of_record" && file !== null) {
      files.push({ file, functions: listed });
      file = null;
    }
  }
  return files;
}

export function coverageReport(text: string): CoveredFile[] {
  return lcovFunctions(text).map(({ file, functions }) => ({ file, functions: functions.filter((fn) => !ANONYMOUS.test(fn.name)) }));
}

export function ranLines(text: string): { readonly file: string; readonly lines: readonly number[] }[] {
  return lcovFunctions(text).map(({ file, functions }) => ({ file, lines: functions.filter((fn) => fn.count > 0).map((fn) => fn.line) }));
}

export function coverageBranches(
  text: string,
): {
  readonly file: string;
  readonly hit: readonly string[];
  readonly missed: readonly string[];
  readonly cleanLines?: readonly number[];
}[] {
  const files: {
    file: string;
    hit: string[];
    missed: string[];
    cleanLines?: number[];
  }[] = [];
  let file: string | null = null;
  let hit = new Set<string>();
  let missed = new Set<string>();
  let hitLines = new Set<number>();
  let lineBlocks = new Map<string, Map<string, number>>();
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("SF:")) {
      file = line.slice(3).trim();
      hit = new Set();
      missed = new Set();
      hitLines = new Set();
      lineBlocks = new Map();
    } else if (line.startsWith("DA:") && file !== null) {
      const match = /^DA:(\d+),(\d+)$/.exec(line);
      if (match !== null && Number(match[2]) > 0) hitLines.add(Number(match[1]));
    } else if (line.startsWith("BRDA:") && file !== null) {
      const match = /^BRDA:(\d+),(\d+),([^,]+),(.+)$/.exec(line);
      if (match?.[1] !== undefined && match[2] !== undefined && match[3] !== undefined && match[4] !== undefined) {
        let blocks = lineBlocks.get(match[1]);
        if (blocks === undefined) {
          blocks = new Map();
          lineBlocks.set(match[1], blocks);
        }
        let localBlock = blocks.get(match[2]);
        if (localBlock === undefined) {
          localBlock = blocks.size;
          blocks.set(match[2], localBlock);
        }
        const key = `${match[1]}:${localBlock}:${match[3]}`;
        const hits = Number(match[4]);
        if (Number.isFinite(hits) && hits > 0) {
          hit.add(key);
          missed.delete(key);
        } else if (!hit.has(key)) {
          missed.add(key);
        }
      }
    } else if (line === "end_of_record" && file !== null) {
      const missedLines = new Set([...missed].map((key) => Number(key.slice(0, key.indexOf(":")))));
      const cleanLines = [...hitLines].filter((num) => !missedLines.has(num)).sort((a, b) => a - b);
      if (hit.size > 0 || missed.size > 0 || cleanLines.length > 0) {
        files.push({
          file,
          hit: [...hit].sort(),
          missed: [...missed].sort(),
          ...(cleanLines.length === 0 ? {} : { cleanLines }),
        });
      }
      file = null;
    }
  }
  return files;
}
