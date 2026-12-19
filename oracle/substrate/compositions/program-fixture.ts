import { join, relative, sep } from "node:path";
import ts, { type CompilerOptions } from "typescript";
import { DEFAULT_CONFIG, type KitConfig } from "../../../src/core/primitives/default-config.js";
import { compilerWorkspace } from "../../../src/substrate/adapters/compiler.js";
import type { ProgramScope } from "../../../src/substrate/primitives/program-scope.js";
import { fixtureFiles } from "../../core/readings/fixture-files.js";
import { temporaryProjects } from "../adapters/temporary-project.js";

export interface ProgramFixture {
  readonly scope: ProgramScope;
  readonly workerGlobals: ReadonlySet<string>;
  readonly importTarget: (specifier: string, containingFile: string) => string | null;
  readonly ambientTargets: ReadonlyMap<string, { readonly declarationTarget: string }>;
  readonly files: readonly string[];
}

let last: { readonly key: string; readonly fixture: ProgramFixture } | undefined;

export function openProgram(
  files: Readonly<Record<string, string>>,
  config: Partial<KitConfig> = {},
  compilerOptions: Pick<CompilerOptions, "paths" | "skipLibCheck"> = {},
): ProgramFixture {
  const key = JSON.stringify([files, config, compilerOptions]);
  if (last?.key === key) return last.fixture;
  const project = temporaryProjects.open("kit-program-");
  try {
    project.write(fixtureFiles(files, config, compilerOptions));
    const { parsed, program } = compilerWorkspace.load(join(project.root, "tsconfig.json"));
    const errors = ts.getPreEmitDiagnostics(program).filter((item) => item.category === ts.DiagnosticCategory.Error);
    if (errors.length > 0)
      throw new Error(errors.map((item) => ts.flattenDiagnosticMessageText(item.messageText, " ")).join("\n"));
    const checker = program.getTypeChecker();
    const local = (file: string): string => relative(project.root, file).split(sep).join("/");
    const source = new Set(
      Object.keys(files).filter(
        (path) =>
          /\.[mc]?[jt]sx?$/.test(path) &&
          !/\.d\.[mc]?ts$/.test(path) &&
          !path.startsWith("node_modules/") &&
          (!/\.test\./.test(path) || (config.exceptions ?? []).includes(path)),
      ),
    );
    const resolved = new Map<string, string | null>();
    for (const sf of program.getSourceFiles()) {
      if (!source.has(local(sf.fileName))) continue;
      const visit = (node: ts.Node): void => {
        const specifier =
          (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined
            ? node.moduleSpecifier
            : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
              ? node.arguments[0]
              : undefined;
        if (specifier !== undefined && ts.isStringLiteralLike(specifier)) {
          const target = compilerWorkspace.resolve(specifier.text, sf.fileName, parsed.options);
          resolved.set(`${sf.fileName}\n${specifier.text}`, target === undefined ? null : local(target.resolvedFileName));
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    const host = compilerWorkspace.workerHost();
    const fixture: ProgramFixture = {
      scope: { appRoot: project.root, config: { ...DEFAULT_CONFIG, ...config }, program, checker, local, source, workerTypes: new Set(host.types) },
      workerGlobals: new Set(host.globals),
      importTarget: (specifier, containingFile) => resolved.get(`${containingFile}\n${specifier}`) ?? null,
      ambientTargets: new Map(
        checker.getAmbientModules().flatMap((symbol) => {
          const homes = [...new Set((symbol.declarations ?? []).map((node) => local(node.getSourceFile().fileName)))];
          return homes.length === 1 && homes[0] !== undefined ? [[symbol.name, { declarationTarget: homes[0] }] as const] : [];
        }),
      ),
      files: [...source],
    };
    last = { key, fixture };
    return fixture;
  } finally {
    project.dispose();
  }
}
