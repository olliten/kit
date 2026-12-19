import { sourceLoader } from "../adapters/source-loader.mjs";

let loaded: Promise<Record<string, unknown>> | undefined;
export function configuration(): Promise<Record<string, unknown>> {
  return (loaded ??= sourceLoader.load(decodeURIComponent(new URL("../../..", import.meta.url).pathname).replace(/\/$/, ""), [
    "src/core/compositions/kit-configuration.ts",
    "src/core/readings/test-roots.ts",
    "src/core/readings/test-groups.ts",
    "src/substrate/compositions/test-discovery.ts",
  ]));
}

export const configurationRunner = { configuration };
