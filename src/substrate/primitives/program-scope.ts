import type ts from "typescript";
import type { KitConfig } from "../../core/primitives/default-config.js";

export interface ProgramScope {
  readonly appRoot: string;
  readonly config: KitConfig;
  readonly program: ts.Program;
  readonly checker: ts.TypeChecker;
  readonly local: (file: string) => string;
  readonly source: ReadonlySet<string>;
  readonly workerTypes: ReadonlySet<string>;
}
