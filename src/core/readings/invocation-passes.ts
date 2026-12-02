import type { InvocationEvidence } from "../primitives/invocation-evidence.js";
import type { Verdict } from "../primitives/verdict.js";
import { digest } from "./fact-keys.js";
import { runtimeOf, verdictOf } from "./verdict-reuse.js";

const record = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const invalidEnvelope = "Invocation evidence does not describe this governed root, runtime and scripts.";

// Traverse the envelope and test map as objects, letting JSON.parse validate each complete value.
// Only the current value can span input chunks; no complete envelope is assembled.
function invocationJson(source: Iterator<string>) {
  let chunk = "";
  let offset = 0;
  const peek = (): string | undefined => {
    while (offset === chunk.length) {
      const next = source.next();
      if (next.done === true) return undefined;
      chunk = next.value;
      offset = 0;
    }
    return chunk[offset];
  };
  const nonWhitespace = (): string | undefined => {
    let c = peek();
    while (c === " " || c === "\t" || c === "\r" || c === "\n") {
      offset++;
      c = peek();
    }
    return c;
  };
  const take = (expected: string): boolean => {
    if (nonWhitespace() !== expected) return false;
    offset++;
    return true;
  };
  const require = (expected: string): void => {
    if (!take(expected)) throw new SyntaxError(invalidEnvelope);
  };
  const value = (): unknown => {
    const pieces: string[] = [];
    let depth = 0;
    let quoted = false;
    let escaped = false;
    for (let c = peek(); c !== undefined; c = peek()) {
      const start = offset;
      for (; offset < chunk.length; offset++) {
        const char = chunk[offset];
        if (quoted) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === '"') quoted = false;
        } else {
          if (depth === 0 && (char === ":" || char === "," || char === "}")) break;
          if (char === '"') quoted = true;
          else if (char === "{" || char === "[") depth++;
          else if (char === "}" || char === "]") depth--;
        }
      }
      pieces.push(chunk.slice(start, offset));
      if (offset < chunk.length) break;
    }
    return JSON.parse(pieces.join(""));
  };
  const fields = function* (): Iterable<string> {
    require("{");
    if (take("}")) return;
    do {
      const key = value();
      if (typeof key !== "string") throw new SyntaxError(invalidEnvelope);
      require(":");
      yield key;
    } while (take(","));
    require("}");
  };
  const end = (): void => {
    if (nonWhitespace() !== undefined) throw new SyntaxError(invalidEnvelope);
  };
  return { value, fields, end };
}

// A supplied invocation is authoritative for this check: foreign or malformed evidence is an error, never a
// reason to fall back to an older stored pass. Every supplied identity must name an assigned test.
export function invocationPasses(
  text: string | Iterable<string>,
  root: string,
  runtime: string,
  scripts: string,
  commands: ReadonlyMap<string, string>,
): ReadonlyMap<string, Verdict> {
  const source = (typeof text === "string" ? [text] : text)[Symbol.iterator]();
  const json = invocationJson(source);
  const expected = new Map<string, unknown>([["version", 1], ["root", root], ["runtime", runtime], ["scripts", scripts]]);
  const seen = new Set<string>();
  const tests = new Map<string, Verdict>();
  try {
    for (const key of json.fields()) {
      if (seen.has(key)) throw new Error(invalidEnvelope);
      seen.add(key);
      if (key !== "tests") {
        if (!expected.has(key) || json.value() !== expected.get(key)) throw new Error(invalidEnvelope);
        continue;
      }
      for (const test of json.fields()) {
        if (tests.has(test)) throw new Error(invalidEnvelope);
        const command = commands.get(test);
        if (command === undefined) throw new Error(`Invocation evidence names ${test}, which no current test command takes.`);
        const entry = json.value();
        if (!record(entry) || entry["command"] !== command || Object.keys(entry).some((key) => !["command", "verdict"].includes(key)))
          throw new Error(`Invocation evidence for ${test} does not describe its current test command.`);
        const supplied = entry["verdict"];
        if (!record(supplied) || Object.keys(supplied).some((key) => !["check", "states", "ran", "execution", "measures"].includes(key)))
          throw new Error(`Invocation evidence for ${test} holds unsupported verdict fields.`);
        const execution = supplied["execution"];
        if (execution !== undefined && (!record(execution) || Object.keys(execution).some((key) => !["complete", "runtime", "loaded"].includes(key))))
          throw new Error(`Invocation evidence for ${test} holds unsupported execution fields.`);
        const verdict = verdictOf(JSON.stringify({ ...supplied, seconds: 0 }));
        if (verdict === null || verdict.check !== `test:${test}` ||
          (verdict.execution !== undefined && verdict.execution.runtime !== runtimeOf(command, runtime, scripts)))
          throw new Error(`Invocation evidence for ${test} is malformed or belongs to another execution context.`);
        tests.set(test, verdict);
      }
    }
    json.end();
    if (seen.size !== expected.size + 1) throw new Error(invalidEnvelope);
    return tests;
  } finally {
    source.return?.();
  }
}

// What a post-test check's pass is kept under: every offered byte but the root's location, which names where
// the tree is, not what it holds; a check given the evidence still validates the root it names.
export const invocationIdentity = (evidence: InvocationEvidence): string => digest(invocationChunks({ ...evidence, root: "." }));

export const invocationText = (evidence: InvocationEvidence): string => [...invocationChunks(evidence)].join("");

// A record with its keys in order, each value as `each` gives it.
const sortedRecord = <T, U>(record: Readonly<Record<string, T>>, each: (value: T) => U): Record<string, U> =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => [key, each(value)]));

// Every offered byte is an input of post-test checks. Keep diagnostics outside this public artifact rather
// than hashing a projection of fields a consumer can still read from the actual file.
export function* invocationChunks({ version, root, runtime, scripts, tests }: InvocationEvidence): Iterable<string> {
  yield `${JSON.stringify({ version, root, runtime, scripts }).slice(0, -1)},"tests":{`;
  let separator = "";
  const ordered = Object.fromEntries(Object.entries(tests).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  for (const [test, { command, verdict }] of Object.entries(ordered)) {
    yield `${separator}${JSON.stringify(test)}:${JSON.stringify({
      command,
      verdict: {
        check: verdict.check,
        states: Object.fromEntries(Object.entries(verdict.states).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)),
        ...(verdict.ran === undefined ? {} : { ran: Object.fromEntries(Object.entries(verdict.ran).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
          .map(([module, functions]) => [module, [...new Set(functions)].sort()])) }),
        ...(verdict.execution === undefined ? {} : { execution: {
          complete: verdict.execution.complete, runtime: verdict.execution.runtime, loaded: [...new Set(verdict.execution.loaded)].sort(),
        } }),
        // A test's measures are what a check after the tests reads of it, so they are part of its input.
        ...(verdict.measures === undefined ? {} : { measures: sortedRecord(verdict.measures, (measures) => sortedRecord(measures, (value) => value)) }),
      },
    })}`;
    separator = ",";
  }
  yield "}}";
}
