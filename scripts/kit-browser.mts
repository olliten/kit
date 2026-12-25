import type { BrowserContext } from "playwright-core";
import { browserCapture } from "../src/substrate/adapters/browser-capture.js";
import {
  type BrowserProof,
  browserProofEnvironment,
  recordBrowserProof,
} from "../src/substrate/compositions/browser-proof.js";

export type { BrowserProof };

export async function browserProof(
  context: BrowserContext,
  options: { readonly maps: string },
): Promise<BrowserProof> {
  const environment = browserProofEnvironment();
  const active = Boolean(environment.coverage && environment.test && environment.runtime);
  return recordBrowserProof(active ? await browserCapture.start(context) : undefined, options, environment);
}
