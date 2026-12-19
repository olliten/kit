import type { BrowserContext } from "playwright-core";
import type { BrowserCapture as Captured } from "../../core/primitives/browser-execution.js";

export interface BrowserCaptureSession {
  readonly take: () => Promise<Captured>;
}

export interface BrowserCapture {
  readonly start: (context: BrowserContext) => Promise<BrowserCaptureSession>;
}

export const browserCapture: BrowserCapture = {
  async start() {
    return { take: async () => ({ complete: false, scripts: [] }) };
  },
};
