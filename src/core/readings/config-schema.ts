import { type Declaration, isRecord } from "./config-values.js";

export interface ConfigIssue {
  readonly key: string;
  readonly message: string;
}

type Keys = { readonly [key: string]: Section };
type Section = null | { readonly keys: Keys } | { readonly rows: Keys } | { readonly keys: Keys; readonly rows: Keys };

const GROUP: Keys = { id: null, command: null, under: null, reaching: null, capabilities: null, capacity: null, chunk: null, exclusive: null, contexts: null };

const CONFIG_KEYS: Keys = {
  app: null,
  roots: { keys: { src: null, spec: null, oracle: null } },
  terms: null,
  "claim-separator": null,
  "legacy-areas": null,
  comments: { keys: { platforms: null } },
  engines: { keys: { root: null, map: null, topics: null } },
  escapes: { keys: { scope: null } },
  proofs: { keys: { mode: null, branches: null, attribution: null, ports: null, parameters: null, singleProof: null } },
  stripped: null,
  "legacy-zones": { rows: { zone: null, root: null, files: null } },
  "legacy-test-roots": null,
  layout: { keys: { legacy: null, tools: null } },
  exceptions: null,
  bootstraps: null,
  entries: null,
  limits: { keys: { functionLines: null } },
  measures: null,
  cohesion: {
    keys: {
      importGroups: null,
      internalIslands: null,
      narrow: null,
      singleTopic: null,
      readingFanOut: null,
      readingForwarders: null,
      stringProtocols: null,
      shellStringProtocols: null,
      parseAtBoundary: null,
      discriminatedStates: null,
      duplicateHelpers: null,
    },
  },
  compositions: { keys: { mode: null } },
  rules: {
    keys: {
      "ungoverned-function": { keys: { off: null, browser: null, reason: null } },
      "ungoverned-branch": { keys: { off: null, browser: null, reason: null } },
      "excerpt-cohesion": { keys: { off: null, browser: null, reason: null } },
      "native-authority": { keys: { tests: null, reason: null } },
      "ambient-global": { keys: { tests: null, reason: null } },
    },
  },
  pending: { rows: { claim: null, test: null, reason: null } },
  refinements: { rows: { module: null, export: null } },
  generated: { rows: { module: null, claim: null } },
  "dependency-exclusions": { rows: { from: null, to: null, imports: null, reach: null } },
  ignore: null,
  verify: {
    keys: {
      checks: { rows: { id: null, command: null, after: null, needs: null } },
      tests: { keys: GROUP, rows: GROUP },
      share: null,
      capacity: null,
      env: null,
    },
  },
  adapters: {
    rows: {
      module: null,
      export: null,
      capability: null,
      kind: null,
      zones: null,
      contract: { keys: { type: null } },
      primitives: null,
      globals: null,
      packages: null,
    },
  },
  assets: null,
  packages: { rows: { name: null, capabilities: null, entrypointExports: null } },
};

export function configIssues(declaration: Declaration): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const visit = (value: Declaration, keys: Keys, path: string): void => {
    for (const [key, inner] of Object.entries(value)) {
      const at = path === "" ? key : `${path}.${key}`;
      const known = keys[key];
      if (known === undefined) {
        issues.push({ key: at, message: `${at} is not a key Kit reads.` });
        continue;
      }
      if (known === null) continue;
      if ("rows" in known && Array.isArray(inner))
        inner.forEach((row: unknown, index) => {
          if (isRecord(row)) visit(row, known.rows, `${at}[${index}]`);
        });
      if ("keys" in known && isRecord(inner)) visit(inner, known.keys, at);
    }
  };
  visit(declaration, CONFIG_KEYS, "");
  return issues.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
