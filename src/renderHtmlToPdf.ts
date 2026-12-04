import type { Browser, Page } from "playwright-core";
import type { RenderPdfV1Options } from "./contract";
import { isAllowedPageRequestUrl } from "./isAllowedPageRequestUrl";
import { raceWithTimeout } from "./raceWithTimeout";

/** Upper bound on one render. */
export const RENDER_STEP_TIMEOUT_MS = 120_000;

/** Images are inline or on an allowed origin, so they settle quickly. */
const IMAGE_WAIT_TIMEOUT_MS = 10_000;

const DEFAULT_OPTIONS: RenderPdfV1Options = {
  format: "A4",
  printBackground: true,
  margin: { top: "40px", right: "32px", bottom: "40px", left: "32px" },
};

const mergeOptions = (overrides?: RenderPdfV1Options): RenderPdfV1Options =>
  overrides
    ? {
        ...DEFAULT_OPTIONS,
        ...overrides,
        margin: { ...DEFAULT_OPTIONS.margin, ...overrides.margin },
      }
    : DEFAULT_OPTIONS;

const waitForImages = (page: Page): Promise<void> =>
  page.evaluate(async (timeoutMs) => {
    await Promise.all(
      Array.from(document.images).map(
        (image) =>
          new Promise<void>((resolve) => {
            if (image.complete) return resolve();
            image.addEventListener("load", () => resolve(), { once: true });
            image.addEventListener("error", () => resolve(), { once: true });
            window.setTimeout(resolve, timeoutMs);
          })
      )
    );
  }, IMAGE_WAIT_TIMEOUT_MS);

/**
 * Prints `html` to a PDF in a fresh browser context. Every request the page
 * makes is aborted unless it is `data:`, `blob:` or on `allowedOrigins`, and
 * service workers are blocked so nothing slips past the route handler.
 * WebSockets bypass `route`, so every one is closed unconnected.
 */
export const renderHtmlToPdf = async (
  browser: Browser,
  html: string,
  options: RenderPdfV1Options | undefined,
  allowedOrigins: readonly string[] = []
): Promise<Buffer> => {
  const origins = new Set(allowedOrigins);
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    await context.route("**/*", (route) =>
      isAllowedPageRequestUrl(route.request().url(), origins)
        ? route.continue()
        : route.abort("blockedbyclient")
    );
    // `route` never sees WebSockets; close every one before it connects.
    await context.routeWebSocket(/.*/, (socket) => socket.close());
    const page = await context.newPage();
    await page.setContent(html, {
      waitUntil: "domcontentloaded",
      timeout: RENDER_STEP_TIMEOUT_MS,
    });
    await waitForImages(page);
    const pdf = await raceWithTimeout(
      page.pdf(mergeOptions(options)),
      RENDER_STEP_TIMEOUT_MS,
      `PDF print timed out after ${RENDER_STEP_TIMEOUT_MS}ms`
    );
    return Buffer.from(pdf);
  } finally {
    await context.close();
  }
};
