import type { BrowserContextRecord } from "../../core/primitives/browser-execution.js";
import { browserMapOf } from "../../core/readings/browser-map.js";
import type { BrowserCaptureSession } from "../adapters/browser-capture.js";
import { textFiles } from "../adapters/text-files.js";

export interface BrowserProof {
  readonly done: () => Promise<void>;
}

export interface BrowserProofEnvironment {
  readonly coverage: string | undefined;
  readonly test: string | undefined;
  readonly runtime: string | undefined;
}

export function recordBrowserProof(
  session: BrowserCaptureSession,
  options: { readonly maps: string },
  environment: BrowserProofEnvironment,
): BrowserProof {
  const { coverage, test, runtime } = environment;
  if (coverage === undefined || test === undefined || runtime === undefined) return { done: async () => {} };
  return {
    async done() {
      const captured = await session.take();
      const maps = textFiles.exists(options.maps) ? browserMapOf(JSON.parse(textFiles.read(options.maps))) : undefined;
      const attributed = false;
      const record: BrowserContextRecord = { complete: captured.complete && maps !== undefined && attributed, loaded: [], runtime };
      const directory = `${coverage}/${encodeURIComponent(test)}`;
      textFiles.directory(directory);
      textFiles.write(`${directory}/browser-context.json`, JSON.stringify(record));
    },
  };
}
