import { sourceLoader } from "../adapters/source-loader.mjs";

/** @type {Promise<Record<string, unknown>> | undefined} */
let loaded;
export function configuration() {
  return (loaded ??= sourceLoader.load(decodeURIComponent(new URL("../../..", import.meta.url).pathname).replace(/\/$/, ""), [
    "src/core/compositions/kit-configuration.ts",
    "src/core/readings/test-roots.ts",
  ]));
}
