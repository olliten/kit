import { createHash, Hash } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { InvocationEvidence } from "../../src/core/primitives/invocation-evidence.js";
import { invocationChunks, invocationIdentity, invocationPasses, invocationText } from "../../src/core/readings/invocation-passes.js";
import { keptRuns, runtimeOf, verdictOf } from "../../src/core/readings/verdict-reuse.js";

const root = "/app";
const runtime = "runtime";
const scripts = "scripts";
const proof = "oracle/sums/sums.test.ts";
const command = "node test.mjs";
const commands = new Map([[proof, command]]);
const pass = {
  check: `test:${proof}`, seconds: 1, states: { "src/core/readings/sum.ts": "file:current" },
  ran: { "src/core/readings/sum.ts": ["sum@1"] },
  execution: { complete: true, runtime: runtimeOf(command, runtime, scripts), loaded: [proof, "src/core/readings/sum.ts"] },
};
const publicPass = { check: pass.check, states: pass.states, ran: pass.ran, execution: pass.execution };
const evidence: InvocationEvidence = { version: 1, root, runtime, scripts, tests: { [proof]: { command, verdict: publicPass } } };

function* fragments(text: string, width: number): Iterable<string> {
  yield "";
  for (let start = 0; start < text.length; start += width) yield text.slice(start, start + width);
  yield "";
}

test("invocation evidence preserves attributable passing tests without requiring persistent storage", () => {
  expect(invocationPasses(JSON.stringify(evidence), root, runtime, scripts, commands)).toEqual(new Map([[proof, { ...pass, seconds: 0 }]]));
  const source = keptRuns(new Map([[proof, pass], ["oracle/other/missing.test.ts", undefined]]));
  expect(source.waiting).toEqual(["oracle/other/missing.test.ts"]);
  expect(source.runs.tests).toEqual({ [proof]: pass.ran });
  expect(source.runs.contexts).toEqual({ [proof]: pass.execution });
});

test("foreign or malformed invocation envelopes fail instead of falling back to stored passes", () => {
  for (const changed of [
    { ...evidence, version: 2 }, { ...evidence, root: "/another" }, { ...evidence, runtime: "other" },
    { ...evidence, scripts: "changed" }, { ...evidence, tests: [] },
  ]) expect(() => invocationPasses(JSON.stringify(changed), root, runtime, scripts, commands)).toThrow();
  expect(() => invocationPasses("not-json", root, runtime, scripts, commands)).toThrow();
});

test("a test's command, identity and execution runtime must match the current invocation", () => {
  for (const entry of [
    { command: "node another.mjs", verdict: publicPass },
    { command, verdict: { ...publicPass, check: "test:oracle/other/proves.test.ts" } },
    { command, verdict: { ...publicPass, execution: { ...pass.execution, runtime: "foreign" } } },
    { command, verdict: { ...publicPass, states: { file: 1 } } },
  ]) expect(() => invocationPasses(JSON.stringify({ ...evidence, tests: { [proof]: entry } }), root, runtime, scripts, commands)).toThrow();
});

test("unknown or unassigned test identities cannot enter invocation evidence", () => {
  expect(() => invocationPasses(JSON.stringify({ ...evidence, tests: { ...evidence.tests, "tests/unrelated.test.ts": { malformed: true } } }), root, runtime, scripts, commands)).toThrow();
  expect(invocationPasses(JSON.stringify({ ...evidence, tests: {} }), root, runtime, scripts, commands)).toEqual(new Map());
});

test("public invocation input excludes elapsed diagnostics while persistent verdicts retain them", () => {
  const diagnostic = { ...pass, seconds: 99 };
  const first = invocationText({ ...evidence, tests: { [proof]: { command, verdict: pass } } });
  const later = invocationText({ ...evidence, tests: { [proof]: { command, verdict: diagnostic } } });
  expect(first).toBe(later);
  expect(JSON.parse(first).tests[proof].verdict).not.toHaveProperty("seconds");
  expect(verdictOf(JSON.stringify(pass))?.seconds).toBe(1);
  expect(() => invocationPasses(JSON.stringify({ ...evidence, tests: { [proof]: { command, verdict: pass } } }), root, runtime, scripts, commands)).toThrow();
});

test("canonical invocation input is stable under map ordering and sensitive to every offered proof component", () => {
  const offered = { ...publicPass, states: { a: "file:a", b: "file:b" }, ran: { module: ["one@1", "two@2"] } };
  const original = invocationText({ ...evidence, tests: { [proof]: { command, verdict: offered } } });
  const reordered = { ...offered, states: { b: "file:b", a: "file:a" }, ran: { module: ["two@2", "one@1", "one@1"] }, execution: { ...offered.execution, loaded: [...offered.execution.loaded].reverse() } };
  expect(invocationText({ ...evidence, tests: { [proof]: { command, verdict: reordered } } })).toBe(original);
  for (const changed of [
    { command: "node changed.mjs", verdict: offered },
    { command, verdict: { ...offered, states: { a: "file:changed", b: "file:b" } } },
    { command, verdict: { ...offered, ran: { module: ["one@1"] } } },
    { command, verdict: { ...offered, execution: { ...offered.execution, complete: false } } },
    { command, verdict: { ...offered, execution: { ...offered.execution, loaded: [proof] } } },
  ]) expect(invocationText({ ...evidence, tests: { [proof]: changed } })).not.toBe(original);
  expect(invocationText({ ...evidence, tests: {} })).not.toBe(original);
});

test("unsupported public fields cannot become hidden inputs of a post-test check", () => {
  for (const changed of [
    { ...evidence, seconds: 1 },
    { ...evidence, tests: { [proof]: { command, seconds: 1, verdict: publicPass } } },
    { ...evidence, tests: { [proof]: { command, verdict: { ...publicPass, seconds: 1 } } } },
    { ...evidence, tests: { [proof]: { command, verdict: { ...publicPass, execution: { ...publicPass.execution, seconds: 1 } } } } },
  ]) expect(() => invocationPasses(JSON.stringify(changed), root, runtime, scripts, commands)).toThrow();
});

test("invocation chunks preserve the canonical version 1 bytes and normalized root identity", () => {
  const first = "oracle/\"a🐈.test.ts";
  const last = "oracle/z.test.ts";
  const line = "node test\\script.mjs";
  const offered: InvocationEvidence = { ...evidence, tests: {
    [last]: { command, verdict: { check: `test:${last}`, states: {} } },
    [first]: { command: line, verdict: {
      check: `test:${first}`,
      states: { z: "a\n\t\u0001\\\"}🐈", ["__proto__"]: "file:prototype", "10": "file:ten", "2": "file:two", a: "file:a" },
      ran: { z: [], "10": ["two", "one", "one"], "2": ["one"], a: ["["] },
      execution: { complete: true, runtime, loaded: [last, first, last] },
    } },
  } };
  const legacy = [
    String.raw`{"version":1,"root":"/app","runtime":"runtime","scripts":"scripts","tests":{`,
    String.raw`"oracle/\"a🐈.test.ts":{"command":"node test\\script.mjs","verdict":{"check":"test:oracle/\"a🐈.test.ts",`,
    String.raw`"states":{"2":"file:two","10":"file:ten","__proto__":"file:prototype","a":"file:a","z":"a\n\t\u0001\\\"}🐈"},`,
    String.raw`"ran":{"2":["one"],"10":["one","two"],"a":["["],"z":[]},`,
    String.raw`"execution":{"complete":true,"runtime":"runtime","loaded":["oracle/\"a🐈.test.ts","oracle/z.test.ts"]}}},`,
    String.raw`"oracle/z.test.ts":{"command":"node test.mjs","verdict":{"check":"test:oracle/z.test.ts","states":{}}}}}`,
  ].join("");
  const normalized = legacy.replace('"root":"/app"', '"root":"."');
  const identity = createHash("sha256").update(normalized).digest("hex");
  expect(invocationText(offered)).toBe(legacy);
  expect([...invocationChunks(offered)].join("")).toBe(legacy);
  expect(invocationIdentity(offered)).toBe(identity);
  expect(invocationIdentity({ ...offered, root: "/elsewhere/🐈" })).toBe(identity);
  expect(invocationIdentity({ ...offered, scripts: "changed" })).not.toBe(identity);

  const decoded = invocationPasses(fragments(legacy, 1), root, runtime, scripts, new Map([[first, line], [last, command]]));
  expect([...decoded.keys()]).toEqual([first, last]);
  expect(decoded.get(first)).toEqual({
    check: `test:${first}`, seconds: 0, states: offered.tests[first]?.verdict.states,
    ran: { "2": ["one"], "10": ["one", "two"], a: ["["], z: [] },
    execution: { complete: true, runtime, loaded: [first, last] },
  });
  expect(decoded.get(last)).toEqual({ check: `test:${last}`, seconds: 0, states: {} });
});

test("fragmented invocation evidence accepts JSON escape spellings, whitespace and envelope field order", () => {
  const wire = `\r\n{\t"tests": {${String.raw`"oracle\/sums/sums.test.ts"`}: ${JSON.stringify(evidence.tests[proof])}},
    "scripts": "scripts", "runtime": "runtime", "root": ${String.raw`"\u002fapp"`}, "version": 1e0\r\n}\t `;
  expect(invocationPasses(fragments(wire, 1), root, runtime, scripts, commands)).toEqual(new Map([[proof, { ...pass, seconds: 0 }]]));
});

test("a fragmented invocation rejects malformed, truncated and foreign input even after a valid record", () => {
  const wire = JSON.stringify(evidence);
  const { tests, ...fields } = evidence;
  const foreignAfterTests = JSON.stringify({ tests, ...fields, root: "/other" });
  for (const invalid of [
    "", wire.slice(0, -1), wire.slice(0, -4), `${wire} {}`, `${wire}\u00a0`, `${wire.slice(0, -1)},}`,
    wire.replace('"scripts":"scripts"', '"scripts" "scripts"'),
    wire.replace('"scripts":"scripts"', String.raw`"scripts":"\u12xz"`),
    foreignAfterTests,
    wire.replace('"runtime":"runtime"', '"runtime":"other"'),
    wire.replace(JSON.stringify(proof), '"oracle/unassigned.test.ts"'),
  ]) expect(() => invocationPasses(fragments(invalid, 1), root, runtime, scripts, commands)).toThrow();
});

test("duplicate invocation envelope fields and test identities grant no credit", () => {
  const wire = JSON.stringify(evidence);
  for (const [field, value] of Object.entries(evidence)) {
    const duplicate = `${wire.slice(0, -1)},${JSON.stringify(field)}:${JSON.stringify(value)}}`;
    expect(() => invocationPasses(duplicate, root, runtime, scripts, commands)).toThrow();
  }
  const entry = JSON.stringify(evidence.tests[proof]);
  const repeated = `${wire.slice(0, -2)},${JSON.stringify(proof)}:${entry}}}`;
  const escaped = `${wire.slice(0, -2)},${String.raw`"oracle\/sums/sums.test.ts"`}:${entry}}}`;
  const escapedField = `${wire.slice(0, -1)},${String.raw`"te\u0073ts"`}:${JSON.stringify(evidence.tests)}}`;
  for (const invalid of [repeated, escaped, escapedField]) {
    expect(() => invocationPasses(fragments(invalid, 1), root, runtime, scripts, commands)).toThrow();
  }
});

test("chunked invocation I/O fits a per-operation limit smaller than the aggregate evidence", () => {
  const limit = 16_384;
  const text = "file:" + "x".repeat(1_024);
  const entries = Array.from({ length: 64 }, (_, index) => {
    const test = `oracle/large/${index.toString().padStart(2, "0")}.test.ts`;
    return [test, { command, verdict: { check: `test:${test}`, states: { input: text } } }] as const;
  });
  const offered: InvocationEvidence = { ...evidence, tests: Object.fromEntries(entries) };
  const assigned = new Map(entries.map(([test]) => [test, command]));
  const wire = JSON.stringify(offered);
  const identity = createHash("sha256").update(JSON.stringify({ ...offered, root: "." })).digest("hex");
  expect(wire.length).toBeGreaterThan(limit);
  const checkSize = (input: string | NodeJS.ArrayBufferView) => {
    const length = typeof input === "string" ? Buffer.byteLength(input) : input.byteLength;
    if (length > limit) throw new RangeError(`A ${length}-byte invocation operation exceeds ${limit} bytes.`);
  };
  const { parse, stringify } = JSON;
  const update = Hash.prototype.update;
  const stringifying = vi.spyOn(JSON, "stringify").mockImplementation((value, replacer, space) => {
    const encoded = stringify(value, replacer, space);
    if (encoded !== undefined) checkSize(encoded);
    return encoded;
  });
  const parsing = vi.spyOn(JSON, "parse").mockImplementation((encoded, reviver) => {
    checkSize(encoded);
    return parse(encoded, reviver);
  });
  const hashing = vi.spyOn(Hash.prototype, "update").mockImplementation(function (this: Hash, input, encoding) {
    checkSize(input);
    return Reflect.apply(update, this, encoding === undefined ? [input] : [input, encoding]);
  });
  let chunks: string[];
  let actualIdentity: string;
  let decoded: ReturnType<typeof invocationPasses>;
  try {
    chunks = [...invocationChunks(offered)];
    chunks.forEach(checkSize);
    actualIdentity = invocationIdentity(offered);
    decoded = invocationPasses(fragments(wire, 97), root, runtime, scripts, assigned);
  } finally {
    hashing.mockRestore();
    parsing.mockRestore();
    stringifying.mockRestore();
  }
  expect(chunks.join("")).toBe(wire);
  expect(actualIdentity).toBe(identity);
  expect(decoded).toEqual(new Map(entries.map(([test, { verdict }]) => [test, { ...verdict, seconds: 0 }])));
});
