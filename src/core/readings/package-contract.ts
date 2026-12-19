import type { KitConfig } from "../primitives/default-config.js";

type PackageContract = NonNullable<KitConfig["packages"]>[number];

export function packageContract(
  specifier: string,
  packages: readonly PackageContract[] | undefined,
): { readonly root: string | undefined; readonly declaration: PackageContract | undefined } {
  const root = specifier.startsWith("@")
    ? specifier.split("/").slice(0, 2).join("/")
    : specifier.split("/")[0];
  const declaration = /^[.#/]/.test(specifier)
    ? undefined
    : packages?.find((row) => row.name === specifier) ?? packages?.find((row) => row.name === root);
  return { root, declaration };
}
