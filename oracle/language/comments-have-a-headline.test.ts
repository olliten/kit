import { expect, test } from "vitest";
import { configuredKit, kitConfig } from "../../src/core/compositions/kit-configuration.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { commentDebt } from "../../src/core/readings/comment-debt.js";
import { commentShape } from "../../src/core/readings/comment-shape.js";
import { snapshotOf } from "../core/readings/fixture-snapshot.js";

const PLATFORMS = ["Safari", "Node", "pdf.js"];
const shape = (text: string) => commentShape(text, PLATFORMS);

test.each([
  ["cost", "// cost: one pass, since a year of steps is 40 MB"],
  ["cost with a multiplier", "// cost: the index makes lookups 30× faster"],
  ["cost in items", "// cost: holds at most 500 items in memory"],
  ["platform", "// platform: Safari fires blur before the click lands"],
  ["platform with a dotted name", "// platform: pdf.js reports pages from one"],
  ["order", "// order: read the config before the snapshot"],
  ["workaround", "// workaround: https://github.com/microsoft/TypeScript/issues/9998"],
])("a %s headline in its shape is a comment", (_, text) => {
  expect(shape(text)).toBeUndefined();
});

test.each([
  ["cost without a number", "// cost: one pass is enough here"],
  ["cost without a unit", "// cost: one pass over 40 of them"],
  ["platform not declared", "// platform: Netscape loses focus on load"],
  ["platform only as part of a word", "// platform: Nodes are cheap here"],
  ["order without before", "// order: read the config, then the snapshot"],
  ["order with nothing before it", "// order: before the snapshot"],
  ["workaround without a URL", "// workaround: the compiler loses the narrowing"],
  ["workaround with a URL that names no issue", "// workaround: https://github.com/microsoft/TypeScript"],
])("%s is not", (_, text) => {
  expect(shape(text)).toEqual(expect.any(String));
});

test.each([
  ["no headline", "// One pass: the amounts list can hold a year of steps."],
  ["a headline not at the start", "// One pass. cost: 40 MB"],
  ["two headlines", "// cost: order: 40 MB before the read"],
  ["an unknown headline", "// note: 40 MB before the read"],
  ["a capitalised headline", "// Cost: 40 MB per read"],
  ["an empty headline", "// cost:"],
  ["a block", "/* cost: 40 MB per read */"],
  ["a JSDoc", "/** cost: 40 MB per read */"],
  ["a line longer than 100 characters", `// cost: 40 MB per read ${"and more ".repeat(10)}`],
  ["a run of line comments", "// cost: 40 MB per read\n// order: a before b"],
])("%s is not a comment", (_, text) => {
  expect(shape(text)).toEqual(expect.any(String));
});

test("a run of line comments on adjacent lines is judged whole, a blank line apart they are two", () => {
  const debt = (...comments: string[]) =>
    commentDebt(snapshotOf({ comments })).map((f) => [f.debtKey, f.measures]);
  expect(
    debt("src/main.ts:3#// cost: 40 MB per read", "src/main.ts:4#// order: a before b"),
  ).toEqual([["R3:comment-shape:src/main.ts", { "comment-lines": 2 }]]);
  expect(debt("src/main.ts:3#// cost: 40 MB per read", "src/main.ts:5#// order: a before b")).toEqual([]);
});

test("a style file's comment is a block, and so a finding", () => {
  const [found] = commentDebt(snapshotOf({ comments: ["src/look.css:1#/* cost: 2 KB */"] }));
  expect(found?.debtKey).toBe("R3:comment-shape:src/look.css");
});

const declared = (yaml: string) =>
  configuredKit(
    DEFAULT_CONFIG,
    kitConfig(`\`\`\`yaml\nroots:\n  src: src/\n  spec: spec/\n  oracle: oracle/\n${yaml}\n\`\`\`\n`),
  );

test("the platforms are the config's comments.platforms, a list of names", () => {
  const config = declared("comments:\n  platforms: [Safari, pdf.js]");
  const debt = (text: string) =>
    commentDebt({ ...snapshotOf({ comments: [`src/main.ts:1#${text}`] }), config }).length;
  expect(debt("// platform: Safari fires blur before the click lands")).toBe(0);
  expect(debt("// platform: Firefox fires blur before the click lands")).toBe(1);
  expect(() => declared("comments:\n  platforms: Safari")).toThrow(/comments\.platforms/);
  expect(() => declared("comments:\n  platform: [Safari]")).toThrow(/comments\.platform\b/);
});

test("the fix names the four headlines and where behaviour and reasons belong", () => {
  const [found] = commentDebt(snapshotOf({ comments: ["src/core/readings/total.ts:7#// Sums the steps."] }));
  expect(found?.fix).toMatch(/cost:.*platform:.*order:.*workaround:/s);
  expect(found?.fix).toContain("src/core/readings/total.ts:7");
  expect(found?.fix).toContain("behaviour belongs in the spec");
  expect(found?.fix).toContain("reasons belong in tests or commit messages");
});
