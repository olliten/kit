import type { BrowserContext } from "playwright-core";

export interface BrowserProof {
  readonly done: () => Promise<void>;
}

export function browserProof(
  context: BrowserContext,
  options: { readonly maps: string },
): Promise<BrowserProof>;
