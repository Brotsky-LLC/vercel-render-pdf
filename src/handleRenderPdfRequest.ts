import type { Browser } from "playwright-core";
import {
  RENDER_PDF_INLINE_PDF_MAX_BYTES,
  RENDER_PDF_REMOTE_HTML_MAX_BYTES,
  type RenderPdfV1ErrorCode,
  type RenderPdfV1ErrorResponse,
  type RenderPdfV1Request,
  type RenderPdfV1UploadedResponse,
  VERCEL_BODY_MAX_BYTES,
} from "./contract";
import { isAuthorizedServiceRequest } from "./isAuthorizedServiceRequest";
import { type LogLevel, logWithPino } from "./logger";
import { parseRenderPdfV1Request } from "./parseRenderPdfV1Request";
import { BodyTooLargeError, readBodyWithLimit } from "./readBodyWithLimit";
import { renderHtmlToPdf } from "./renderHtmlToPdf";

export interface RenderPdfHandlerDeps {
  acceptedTokens: readonly string[];
  launchBrowser: () => Promise<Browser>;
  fetchFn?: typeof fetch;
  /** Defaults to the service's pino logger. */
  log?: (level: LogLevel, fields: Record<string, unknown>) => void;
  now?: () => number;
}

/** Leaves room for the response under the function's 300 s limit. */
const REMOTE_IO_TIMEOUT_MS = 60_000;

const jsonError = (
  status: number,
  code: RenderPdfV1ErrorCode,
  error: string
): Response =>
  Response.json({ error, code } satisfies RenderPdfV1ErrorResponse, {
    status,
    headers: { "Cache-Control": "no-store" },
  });

/** Only the host goes to the logs; a presigned query string is a credential. */
const hostOf = (url: string): string => new URL(url).host;
const getErrorName = (error: unknown): string =>
  error instanceof Error ? error.name : "UnknownError";

const loadHtml = async (
  request: RenderPdfV1Request,
  fetchFn: typeof fetch
): Promise<string> => {
  if (request.html !== undefined) return request.html;
  const response = await fetchFn(request.htmlUrl as string, {
    method: "GET",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(REMOTE_IO_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`htmlUrl answered ${response.status}`);
  }
  const html = (
    await readBodyWithLimit(response.body, RENDER_PDF_REMOTE_HTML_MAX_BYTES)
  ).toString("utf8");
  if (html.trim().length === 0) throw new Error("htmlUrl returned no HTML");
  return html;
};

const uploadPdf = async (
  outputUrl: string,
  pdf: Buffer,
  fetchFn: typeof fetch
): Promise<void> => {
  const response = await fetchFn(outputUrl, {
    method: "PUT",
    redirect: "error",
    headers: { "Content-Type": "application/pdf" },
    body: new Uint8Array(pdf),
    signal: AbortSignal.timeout(REMOTE_IO_TIMEOUT_MS),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`outputUrl answered ${response.status}`);
};

/**
 * `POST /v1/render-pdf`: token check, request validation, then
 * one browser per request that is always closed. The service holds no data
 * and no credentials beyond its own token; HTML in and PDF out travel inline
 * or through presigned links the caller hands it.
 */
export const handleRenderPdfRequest = async (
  request: Request,
  deps: RenderPdfHandlerDeps
): Promise<Response> => {
  const fetchFn = deps.fetchFn ?? fetch;
  const log = deps.log ?? logWithPino;
  const now = deps.now ?? Date.now;
  const startedAt = now();

  if (request.method !== "POST")
    return jsonError(405, "METHOD_NOT_ALLOWED", "Use POST");
  if (deps.acceptedTokens.length === 0) {
    log("error", { msg: "INTERNAL_SERVICE_TOKEN is not set or too short" });
    return jsonError(503, "NOT_CONFIGURED", "Render service is not configured");
  }
  if (
    !isAuthorizedServiceRequest(
      request.headers.get("authorization"),
      deps.acceptedTokens
    )
  ) {
    log("warn", { msg: "Unauthorized render request" });
    return jsonError(401, "UNAUTHORIZED", "Unauthorized");
  }

  let body: unknown;
  try {
    const raw = await readBodyWithLimit(request.body, VERCEL_BODY_MAX_BYTES);
    body = JSON.parse(raw.toString("utf8"));
  } catch (error) {
    if (error instanceof BodyTooLargeError)
      return jsonError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    return jsonError(400, "INVALID_REQUEST", "Request body must be JSON");
  }

  const parsed = parseRenderPdfV1Request(body);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);
  const renderRequest = parsed.value;
  const context = {
    requestId: renderRequest.requestId,
    orgId: renderRequest.orgId,
    source: renderRequest.htmlUrl ? "htmlUrl" : "html",
    delivery: renderRequest.outputUrl ? "uploaded" : "inline",
  };

  let html: string;
  try {
    html = await loadHtml(renderRequest, fetchFn);
  } catch (error) {
    log("warn", {
      ...context,
      msg: "Could not load htmlUrl",
      host: hostOf(renderRequest.htmlUrl as string),
      errorName: getErrorName(error),
    });
    return jsonError(502, "HTML_FETCH_FAILED", "Could not load htmlUrl");
  }

  let pdf: Buffer;
  let browser: Browser | null = null;
  try {
    browser = await deps.launchBrowser();
    pdf = await renderHtmlToPdf(
      browser,
      html,
      renderRequest.options,
      renderRequest.allowedOrigins
    );
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    log("error", {
      ...context,
      msg: "PDF render failed",
      ms: now() - startedAt,
      errorName: getErrorName(error),
    });
    return timedOut
      ? jsonError(504, "RENDER_TIMEOUT", "PDF render timed out")
      : jsonError(500, "RENDER_FAILED", "PDF render failed");
  } finally {
    await browser?.close().catch(() => undefined);
  }

  if (renderRequest.outputUrl) {
    try {
      await uploadPdf(renderRequest.outputUrl, pdf, fetchFn);
    } catch (error) {
      log("error", {
        ...context,
        msg: "PDF upload failed",
        host: hostOf(renderRequest.outputUrl),
        errorName: getErrorName(error),
      });
      return jsonError(502, "UPLOAD_FAILED", "Could not upload to outputUrl");
    }
    log("info", {
      ...context,
      msg: "Rendered",
      byteLength: pdf.byteLength,
      ms: now() - startedAt,
    });
    return Response.json(
      {
        delivery: "uploaded",
        byteLength: pdf.byteLength,
      } satisfies RenderPdfV1UploadedResponse,
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  if (pdf.byteLength > RENDER_PDF_INLINE_PDF_MAX_BYTES)
    return jsonError(
      413,
      "PDF_TOO_LARGE_FOR_INLINE",
      "PDF is too large to return inline; send outputUrl"
    );
  log("info", {
    ...context,
    msg: "Rendered",
    byteLength: pdf.byteLength,
    ms: now() - startedAt,
  });
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(pdf.byteLength),
      "Cache-Control": "no-store",
    },
  });
};
