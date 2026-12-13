import type { Snapshot } from "../primitives/snapshot.js";
import {
  type AuthorityPart,
  type CapabilityContext,
  type CapabilityFinding,
  capabilityFinding,
  capabilityLimit,
  placed,
} from "./capability-context.js";
import { packageContract } from "./package-contract.js";

// What a module acquires by importing outside the checked code. A package an adapter declares is that adapter's
// raw operation, whatever a package row says; an entrypoint package grants its capabilities only for selected
// named exports at an exact entrypoint; a declared package grants its row; anything else is a limit. A module
// an adapter declares as page code is sent to the page by its source, so beyond a primitive's data it imports
// nothing at runtime: an import would bring the process's authority with it.
export function importAuthority(snapshot: Snapshot, context: CapabilityContext): AuthorityPart {
  const checked = new Set(context.files);
  const { startups } = context;
  const grants: { file: string; capability: string }[] = [];
  const rawFailures: string[] = [];
  const findings: CapabilityFinding[] = [];
  const grant = (file: string, capabilities: readonly string[]): void => {
    for (const capability of capabilities) grants.push({ file, capability });
  };
  const pageFiles = new Set(
    context.adapters.filter(({ adapter }) => adapter.kind === "external" && adapter.realm === "page").map(({ path }) => path),
  );
  for (const edge of (snapshot.compiler?.projects ?? []).flatMap((project) => project.imports)) {
    if (
      !edge.typeOnly &&
      pageFiles.has(edge.file) &&
      (edge.target === null || placed(snapshot, edge.target)?.layer !== "primitives")
    )
      findings.push(
        capabilityFinding(
          snapshot,
          startups,
          "R1",
          "realm-import",
          edge.file,
          "Page code is sent by its source: import only a primitive's data, or take the value as the script's argument.",
          edge.target ?? edge.specifier,
        ),
      );
    if (edge.typeOnly || !checked.has(edge.file) || (edge.target !== null && checked.has(edge.target))) continue;
    const { root: packageName, declaration } = packageContract(edge.specifier, snapshot.config.packages);
    const bound = context.adapters.filter(
      ({ adapter }) => adapter.kind === "external" && packageName !== undefined &&
        (adapter.packages?.includes(edge.specifier) === true || adapter.packages?.includes(packageName) === true),
    );
    const owners = bound.filter(({ path }) => path === edge.file);
    const local = edge.specifier.startsWith(".") || edge.specifier.startsWith("#");
    if (bound.length > 0 && !local) {
      for (const { adapter } of owners.length > 0 ? owners : bound) {
        grant(edge.file, [adapter.capability]);
        if (owners.length === 0) rawFailures.push(`${edge.file}:${adapter.capability}`);
      }
      if (owners.length === 0)
        findings.push(
          capabilityFinding(
            snapshot,
            startups,
            "R1",
            "package-import",
            edge.file,
            "Import this package only in the capability adapter that declares it, and use that adapter's contract here.",
            packageName ?? edge.specifier,
          ),
        );
    } else if (declaration?.entrypointExports !== undefined) {
      const named = edge.namedImports;
      if (
        startups.includes(edge.file) &&
        edge.specifier === declaration.name &&
        named !== undefined &&
        named !== null &&
        named.length > 0 &&
        named.every((name) => declaration.entrypointExports?.includes(name))
      )
        grant(edge.file, declaration.capabilities);
      else
        findings.push(
          capabilityLimit(
            "entrypoint-package",
            edge.file,
            "This package contract permits only selected named runtime exports in an exact declared entrypoint.",
            edge.specifier,
          ),
        );
    } else if (declaration !== undefined && !local) grant(edge.file, declaration.capabilities);
    else
      findings.push(
        capabilityLimit(
          "external-boundary",
          edge.file,
          "This runtime import has no classified local source or adapter authority.",
          edge.specifier,
        ),
      );
  }
  return { grants, natives: [], globalWindow: [], rawFailures, findings };
}
