import { describe, expect, test } from "bun:test";
import type { Browser } from "playwright-core";
import {
  handleRenderPdfRequest,
  type RenderPdfHandlerDeps,
} from "../src/handleRenderPdfRequest";

const TOKEN = "t".repeat(40);
const PDF = Buffer.from("%PDF-1.7 fake");

interface FakeBrowserState {
  closed: number;
  routes: number;
  webSocketRoutes: number;
}

const fakeBrowser = (
  state: FakeBrowserState,
  pdf: () => Promise<Buffer> = async () => PDF
): Browser =>
  ({
    newContext: async () => ({
      route: async () => {
        state.routes += 1;
      },
      routeWebSocket: async () => {
        state.webSocketRoutes += 1;
      },
      newPage: async () => ({
        setContent: async () => undefined,
        evaluate: async () => undefined,
        pdf,
      }),
      close: async () => undefined,
    }),
    close: async () => {
      state.closed += 1;
    },
  }) as unknown as Browser;

const setup = (overrides: Partial<RenderPdfHandlerDeps> = {}) => {
  const state: FakeBrowserState = { closed: 0, routes: 0, webSocketRoutes: 0 };
  const logs: Record<string, unknown>[] = [];
  const deps: RenderPdfHandlerDeps = {
    acceptedTokens: [TOKEN],
    launchBrowser: async () => fakeBrowser(state),
    log: (_level, fields) => logs.push(fields),
    ...overrides,
  };
  return { state, logs, deps };
};

const post = (body: unknown, token = TOKEN): Request =>
  new Request("https://render.test/v1/render-pdf", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("handleRenderPdfRequest", () => {
  test("returns inline PDF bytes, blocks page network and WebSockets, and closes the browser", async () => {
    const { state, deps } = setup();
    const response = await handleRenderPdfRequest(
      post({ html: "<p>Hi</p>" }),
      deps
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PDF);
    expect(state).toEqual({ closed: 1, routes: 1, webSocketRoutes: 1 });
  });

  test("fails closed with 503 when no token is configured", async () => {
    const { deps } = setup({ acceptedTokens: [] });
    const response = await handleRenderPdfRequest(
      post({ html: "<p>Hi</p>" }),
      deps
    );
    expect(response.status).toBe(503);
  });

  test("refuses a wrong token without logging it", async () => {
    const { deps, logs } = setup();
    const wrong = "w".repeat(40);
    const response = await handleRenderPdfRequest(
      post({ html: "<p>Hi</p>" }, wrong),
      deps
    );
    expect(response.status).toBe(401);
    expect(JSON.stringify(logs)).not.toContain(wrong);
  });

  test("refuses GET, bad JSON and invalid requests", async () => {
    const { deps } = setup();
    const get = new Request("https://render.test/v1/render-pdf");
    expect((await handleRenderPdfRequest(get, deps)).status).toBe(405);
    expect((await handleRenderPdfRequest(post("{nope"), deps)).status).toBe(
      400
    );
    const invalid = await handleRenderPdfRequest(
      post({ html: "<p/>", extra: 1 }),
      deps
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({
      code: "INVALID_REQUEST",
      error: "Unknown request field: extra",
    });
  });

  test("refuses a body over Vercel's 4.5 MB cap", async () => {
    const { deps } = setup();
    const response = await handleRenderPdfRequest(
      post({ html: "x".repeat(5 * 1024 * 1024) }),
      deps
    );
    expect(response.status).toBe(413);
  });

  test("reads htmlUrl and uploads to outputUrl without logging the signature", async () => {
    const calls: { url: string; method: string; body?: Buffer }[] = [];
    const fetchFn = (async (input: string, init: RequestInit) => {
      calls.push({
        url: input,
        method: init.method ?? "GET",
        body: init.body ? Buffer.from(init.body as Uint8Array) : undefined,
      });
      return init.method === "PUT"
        ? new Response(null, { status: 200 })
        : new Response("<p>Staged</p>", { status: 200 });
    }) as unknown as typeof fetch;
    const { deps, logs } = setup({ fetchFn });
    const response = await handleRenderPdfRequest(
      post({
        htmlUrl: "https://bucket.s3.test/in.html?X-Amz-Signature=secret-in",
        outputUrl: "https://bucket.s3.test/out.pdf?X-Amz-Signature=secret-out",
        requestId: "job_1",
      }),
      deps
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      delivery: "uploaded",
      byteLength: PDF.byteLength,
    });
    expect(calls.map((call) => call.method)).toEqual(["GET", "PUT"]);
    expect(calls[1].body).toEqual(PDF);
    expect(JSON.stringify(logs)).not.toContain("secret-");
  });

  test("answers 502 when htmlUrl fails, without launching a browser", async () => {
    let launched = false;
    const fetchFn = (async () =>
      new Response("denied", { status: 403 })) as unknown as typeof fetch;
    const { deps, logs } = setup({
      fetchFn,
      launchBrowser: async () => {
        launched = true;
        throw new Error("unreachable");
      },
    });
    const response = await handleRenderPdfRequest(
      post({
        htmlUrl: "https://bucket.s3.test/in.html?X-Amz-Signature=secret",
      }),
      deps
    );
    expect(response.status).toBe(502);
    expect(launched).toBe(false);
    expect(JSON.stringify(logs)).not.toContain("secret");
  });

  test("leaves signed URLs out of error logs", async () => {
    const fetchFn = (async (url: string) => {
      throw new TypeError(`Could not fetch ${url}`);
    }) as unknown as typeof fetch;
    const { deps, logs } = setup({ fetchFn });
    const response = await handleRenderPdfRequest(
      post({
        htmlUrl: "https://bucket.s3.test/in.html?X-Amz-Signature=private-signature",
      }),
      deps
    );
    expect(response.status).toBe(502);
    expect(logs).toContainEqual(
      expect.objectContaining({ errorName: "TypeError", host: "bucket.s3.test" })
    );
    expect(JSON.stringify(logs)).not.toContain("private-signature");
  });

  test("answers 504 on a print timeout and 500 on a crash, closing the browser", async () => {
    for (const [name, status] of [
      ["TimeoutError", 504],
      ["Error", 500],
    ] as const) {
      const state: FakeBrowserState = {
        closed: 0,
        routes: 0,
        webSocketRoutes: 0,
      };
      const { deps } = setup({
        launchBrowser: async () =>
          fakeBrowser(state, async () => {
            const error = new Error("boom");
            error.name = name;
            throw error;
          }),
      });
      const response = await handleRenderPdfRequest(
        post({ html: "<p>Hi</p>" }),
        deps
      );
      expect(response.status).toBe(status);
      expect(state.closed).toBe(1);
    }
  });
});
