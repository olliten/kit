import { afterEach, describe, expect, test } from "vitest";
import { capabilityCheck } from "../../src/core/compositions/capability-check.js";
import { DEFAULT_CONFIG, type KitConfig } from "../../src/core/primitives/default-config.js";
import { moduleFileOf } from "../../src/core/readings/placement-of.js";
import { readSnapshot } from "../../src/substrate/compositions/read-snapshot.js";
import { temporaryProjects } from "../substrate/adapters/temporary-project.js";

const REACT_TYPES = [
  "declare namespace React {",
  "  interface SyntheticEvent<T = Element> { readonly target: EventTarget & T; readonly currentTarget: EventTarget & T; preventDefault(): void; }",
  "  interface ChangeEvent<T = Element> extends SyntheticEvent<T> {}",
  "  interface FormEvent<T = Element> extends SyntheticEvent<T> {}",
  "  interface InputHTMLAttributes { value?: string; onChange?: (e: ChangeEvent<HTMLInputElement>) => void; }",
  "  interface FormHTMLAttributes { onSubmit?: (e: FormEvent<HTMLFormElement>) => void; children?: unknown; }",
  "  interface ButtonHTMLAttributes { type?: string; onClick?: () => void; children?: unknown; }",
  "  interface ReactElement { readonly type: unknown; }",
  "}",
  "declare namespace JSX {",
  "  interface Element extends React.ReactElement {}",
  "  interface IntrinsicElements {",
  "    form: React.FormHTMLAttributes;",
  "    input: React.InputHTMLAttributes;",
  "    button: React.ButtonHTMLAttributes;",
  "    div: { children?: unknown; className?: string };",
  "  }",
  "}",
  "declare module 'react/jsx-runtime' {",
  "  export function jsx(type: unknown, props: unknown): React.ReactElement;",
  "  export function jsxs(type: unknown, props: unknown): React.ReactElement;",
  "  export const Fragment: unique symbol;",
  "}",
].join("\n");

const openProjects: ReturnType<typeof temporaryProjects.open>[] = [];
afterEach(() => {
  for (const project of openProjects.splice(0)) project.dispose();
});

function checkApp(files: Readonly<Record<string, string>>, config: Partial<KitConfig> = {}) {
  const project = temporaryProjects.open("kit-jsx-");
  openProjects.push(project);
  project.write({
    "package.json": JSON.stringify({ type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "bundler",
        jsx: "react-jsx",
        lib: ["ES2022", "DOM"],
        strict: true,
        skipLibCheck: true,
        noEmit: true,
      },
      include: ["src"],
    }),
    "node_modules/@types/react/index.d.ts": REACT_TYPES,
    "node_modules/@types/react/jsx-runtime.d.ts": "export * from 'react/jsx-runtime';\n",
    "spec/terms.md": "# Terms\n",
    ...files,
  });
  const merged: KitConfig = {
    ...DEFAULT_CONFIG,
    packages: [{ name: "react/jsx-runtime", capabilities: [] }],
    ...config,
  };
  return capabilityCheck(readSnapshot(project.root, merged));
}

describe("JSX views, adapters, and static asset imports", () => {
  test("a shell JSX view with intrinsic tags, UI callbacks, and read-only SyntheticEvent data reads has zero authority findings", () => {
    const result = checkApp({
      "src/shell/readings/form-view.tsx": [
        "export interface FormProps {",
        "  readonly value: string;",
        "  readonly onChange: (next: string) => void;",
        "  readonly onSubmit: () => void;",
        "}",
        "export function FormView({ value, onChange, onSubmit }: FormProps) {",
        "  return (",
        "    <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>",
        "      <input value={value} onChange={(e) => onChange(e.target.value)} />",
        '      <button type="submit">Save</button>',
        "    </form>",
        "  );",
        "}",
      ].join("\n"),
    });
    expect(result.findings).toEqual([]);
  });

  test("calling DOM methods or mutating SyntheticEvent targets in a shell JSX view still triggers native-authority", () => {
    const result = checkApp({
      "src/shell/readings/mutate-view.tsx": [
        "export function MutateView() {",
        '  return <input onChange={(e) => { e.target.value = "x"; }} />;',
        "}",
      ].join("\n"),
      "src/shell/readings/focus-view.tsx": [
        "export function FocusView() {",
        "  return <input onChange={(e) => { e.target.focus(); }} />;",
        "}",
      ].join("\n"),
    });
    expect(result.findings.some((f) => f.path === "src/shell/readings/mutate-view.tsx" && f.debtKey.startsWith("R1:native-authority:"))).toBe(true);
    expect(result.findings.some((f) => f.path === "src/shell/readings/focus-view.tsx" && f.debtKey.startsWith("R1:native-authority:"))).toBe(true);
  });

  test("uppercase ambient global JSX components are still caught while destructured property names are not", () => {
    const result = checkApp({
      "node_modules/@types/ambient-widget/index.d.ts":
        "declare function AmbientWidget(): React.ReactElement;\ndeclare const defaultVal: { readonly default: number };\n",
      "src/shell/readings/uses-ambient.tsx":
        "export function UsesAmbient() { return <AmbientWidget />; }\n",
      "src/core/readings/destructured.ts":
        "export function readDefault(box: { readonly default: string }): string { const { default: value } = box; return value; }\n",
    });
    expect(result.findings.map((f) => f.debtKey)).toContain("R1:ambient-global:src/shell/readings/uses-ambient.tsx:AmbientWidget");
    expect(result.findings.filter((f) => f.path === "src/core/readings/destructured.ts")).toEqual([]);
  });

  test("callbacks stay forbidden in core TSX files and in non-JSX shell readings", () => {
    const result = checkApp({
      "src/core/readings/core-view.tsx":
        "export function CoreView({ onClick }: { readonly onClick: () => void }) { return <button onClick={onClick}>x</button>; }\n",
      "src/shell/readings/helper.ts":
        "export function helper(run: () => void): void { run(); }\n",
    });
    expect(result.findings.map((f) => f.debtKey)).toContain("R1:takes-behaviour:src/core/readings/core-view.tsx:CoreView");
    expect(result.findings.map((f) => f.debtKey)).toContain("R1:takes-behaviour:src/shell/readings/helper.ts:helper");
  });

  test("moduleFileOf preserves .tsx and .jsx extensions for adapter registration", () => {
    expect(moduleFileOf("shell/adapters/score-surface.tsx", "src")).toBe("src/shell/adapters/score-surface.tsx");
    expect(moduleFileOf("shell/adapters/widget.jsx", "src")).toBe("src/shell/adapters/widget.jsx");
    const result = checkApp(
      {
        "src/shell/adapters/surface.tsx": [
          "export interface SurfaceProps { readonly label: string; }",
          "export function Surface({ label }: SurfaceProps) { return <div>{label}</div>; }",
        ].join("\n"),
      },
      {
        adapters: [
          {
            module: "shell/adapters/surface.tsx",
            export: "Surface",
            capability: "surface",
            kind: "external",
            zones: ["shell"],
            globals: ["document"],
          },
        ],
      },
    );
    expect(result.findings).toEqual([]);
  });

  test("declared local static assets are classified while undeclared or code suffixes fail", () => {
    const result = checkApp(
      {
        "src/vite-env.d.ts":
          "declare module '*.css' {}\ndeclare module '*.lego?raw' { const text: string; export default text; }\ndeclare module '*.svg' { const url: string; export default url; }\n",
        "styles/app.css": "body {}\n",
        "data/tune.lego": "1\n",
        "data/icon.svg": "<svg />\n",
        "src/shell/readings/styled.tsx": [
          "import '../../../styles/app.css';",
          "import tune from '../../../data/tune.lego?raw';",
          "export function Styled() { return <div>{tune}</div>; }",
        ].join("\n"),
        "src/shell/readings/undeclared.tsx": [
          "import icon from '../../../data/icon.svg';",
          "export function Undeclared() { return <div>{icon}</div>; }",
        ].join("\n"),
      },
      { assets: [".css", ".lego?raw"] },
    );
    expect(result.findings.filter((f) => f.path === "src/shell/readings/styled.tsx")).toEqual([]);
    expect(result.findings.map((f) => f.debtKey)).toContain("R1:external-boundary:src/shell/readings/undeclared.tsx:../../../data/icon.svg");
  });
});
