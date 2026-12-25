import type { BrowserContext, CDPSession, Page } from "playwright-core";
import type { BrowserCapture as Captured, BrowserCapturedScript } from "../../core/primitives/browser-execution.js";

export interface BrowserCaptureSession {
  readonly take: () => Promise<Captured>;
}

export interface BrowserCapture {
  readonly start: (context: BrowserContext) => Promise<BrowserCaptureSession>;
}

interface AttachedPage {
  readonly page: Page;
  readonly cdp: CDPSession;
  readonly scriptUrls: Map<string, string>;
  readonly cleanups: readonly (() => void)[];
}

export const browserCapture: BrowserCapture = {
  async start(context) {
    let complete = true;
    let taken = false;
    const browserName = context.browser()?.browserType().name();
    if (browserName !== undefined && browserName !== "chromium") complete = false;
    if (context.serviceWorkers().length > 0) complete = false;

    const seenPages = new Set<Page>();
    const attached: AttachedPage[] = [];
    const pending: Promise<void>[] = [];

    const markIncomplete = (): void => {
      if (!taken) complete = false;
    };

    const attach = (page: Page): Promise<void> => {
      if (seenPages.has(page)) return Promise.resolve();
      seenPages.add(page);
      if (page.isClosed() || page.workers().length > 0) {
        complete = false;
        return Promise.resolve();
      }
      page.on("close", markIncomplete);
      page.on("crash", markIncomplete);
      page.on("worker", markIncomplete);
      const cleanups = [
        () => page.off("close", markIncomplete),
        () => page.off("crash", markIncomplete),
        () => page.off("worker", markIncomplete),
      ];
      const task = (async (): Promise<void> => {
        try {
          const cdp = await context.newCDPSession(page);
          const scriptUrls = new Map<string, string>();
          cdp.on("Debugger.scriptParsed", (event) => {
            scriptUrls.set(event.scriptId, event.url);
          });
          cdp.on("Target.attachedToTarget", (event) => {
            if (!taken && event.targetInfo.type !== "page") complete = false;
          });
          await Promise.all([
            cdp.send("Target.setAutoAttach", {
              autoAttach: true,
              waitForDebuggerOnStart: false,
              flatten: true,
            }),
            cdp.send("Debugger.enable"),
            cdp.send("Profiler.enable"),
            cdp.send("Profiler.startPreciseCoverage", { callCount: true, detailed: true }),
          ]);
          attached.push({ page, cdp, scriptUrls, cleanups });
        } catch {
          for (const off of cleanups) off();
          complete = false;
        }
      })();
      pending.push(task);
      return task;
    };

    const onPage = (page: Page): void => {
      if (!taken) void attach(page);
    };
    context.on("page", onPage);
    context.on("close", markIncomplete);
    context.on("serviceworker", markIncomplete);

    await Promise.allSettled(context.pages().map(attach));

    let result: Promise<Captured> | undefined;
    const collect = async (): Promise<Captured> => {
      while (pending.length > 0) {
        const batch = pending.splice(0);
        await Promise.allSettled(batch);
      }
      taken = true;
      context.off("page", onPage);
      context.off("close", markIncomplete);
      context.off("serviceworker", markIncomplete);

      const scripts: BrowserCapturedScript[] = [];
      for (const { page, cdp, scriptUrls, cleanups } of attached) {
        for (const off of cleanups) off();
        if (page.isClosed()) {
          complete = false;
          await cdp.detach().catch(() => {});
          continue;
        }
        try {
          const coverage = await cdp.send("Profiler.takePreciseCoverage");
          for (const entry of coverage.result) {
            const { scriptSource } = await cdp.send("Debugger.getScriptSource", {
              scriptId: entry.scriptId,
            });
            scripts.push({
              url: entry.url || scriptUrls.get(entry.scriptId) || "",
              source: scriptSource,
              functions: entry.functions.map((fn) => ({
                functionName: fn.functionName,
                ranges: fn.ranges.map(({ startOffset, endOffset, count }) => ({
                  startOffset,
                  endOffset,
                  count,
                })),
              })),
            });
          }
          await cdp.send("Profiler.stopPreciseCoverage");
        } catch {
          complete = false;
        } finally {
          await cdp.detach().catch(() => {});
        }
      }
      return { complete, scripts };
    };

    return {
      take: () => (result ??= collect()),
    };
  },
};
