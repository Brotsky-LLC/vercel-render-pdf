import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright-core";
import { launchChromium } from "../src/launchChromium";
import { renderHtmlToPdf } from "../src/renderHtmlToPdf";

/** The cloud agent image and Playwright installs keep Chromium here. */
const findLocalChromium = (): string | null => {
  const fromEnv = process.env.CHROMIUM_EXECUTABLE_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH ?? "/opt/pw-browsers";
  if (!existsSync(root)) return null;
  for (const dir of readdirSync(root).filter((name) =>
    name.startsWith("chromium-")
  )) {
    const candidate = `${root}/${dir}/chrome-linux64/chrome`;
    if (existsSync(candidate)) return candidate;
  }
  return null;
};

const chromiumPath = findLocalChromium();

describe.skipIf(!chromiumPath)(
  "renderHtmlToPdf with local Chromium",
  () => {
    let browser: Browser;
    let server: Server;
    let serverHits = 0;

    beforeAll(async () => {
      browser = await launchChromium({
        CHROMIUM_EXECUTABLE_PATH: chromiumPath ?? "",
      });
      server = createServer((_request, response) => {
        serverHits += 1;
        response.end("x");
      });
      server.on("upgrade", (_request, socket) => {
        serverHits += 1;
        socket.destroy();
      });
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve)
      );
    }, 60_000);

    afterAll(async () => {
      await browser?.close();
      server?.close();
    });

    test("prints a PDF and blocks every request and WebSocket outside data: URLs", async () => {
      const { port } = server.address() as AddressInfo;
      const html = `<html><body><h1>Report</h1>
        <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
        <img src="http://127.0.0.1:${port}/leak.png">
        <link rel="stylesheet" href="http://127.0.0.1:${port}/leak.css">
        <script>fetch("http://127.0.0.1:${port}/leak").catch(() => {});</script>
        <script>new WebSocket("ws://127.0.0.1:${port}/leak-ws");</script>
      </body></html>`;
      const pdf = await renderHtmlToPdf(browser, html, { format: "Letter" });
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(serverHits).toBe(0);
    }, 60_000);
  }
);
