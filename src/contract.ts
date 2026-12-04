/**
 * The `/v1/render-pdf` contract. Callers can copy or import this file so both
 * sides compile against the same shapes. A breaking change becomes `/v2`,
 * served alongside `/v1` until callers have moved.
 *
 * Keep this file free of imports: it is read from both projects.
 */

export const RENDER_PDF_V1_PATH = "/v1/render-pdf";

/** Vercel caps a function request and response body at 4.5 MB. */
export const VERCEL_BODY_MAX_BYTES = 4.5 * 1024 * 1024;

/** Bigger HTML goes through a presigned `htmlUrl` instead of the body. */
export const RENDER_PDF_INLINE_HTML_MAX_BYTES = 3 * 1024 * 1024;

/** Bigger PDFs need a presigned `outputUrl`. */
export const RENDER_PDF_INLINE_PDF_MAX_BYTES = 4 * 1024 * 1024;

/** Large enough for HTML reports with inlined photos. */
export const RENDER_PDF_REMOTE_HTML_MAX_BYTES = 64 * 1024 * 1024;

export const RENDER_PDF_MAX_ALLOWED_ORIGINS = 10;

export const RENDER_PDF_PAPER_FORMATS = [
  "Letter",
  "Legal",
  "Tabloid",
  "Ledger",
  "A0",
  "A1",
  "A2",
  "A3",
  "A4",
  "A5",
  "A6",
] as const;

export type RenderPdfPaperFormat = (typeof RENDER_PDF_PAPER_FORMATS)[number];

export interface RenderPdfV1Margin {
  top?: string;
  right?: string;
  bottom?: string;
  left?: string;
}

/** The subset of Playwright `page.pdf` options a caller may set. */
export interface RenderPdfV1Options {
  displayHeaderFooter?: boolean;
  footerTemplate?: string;
  format?: RenderPdfPaperFormat;
  headerTemplate?: string;
  width?: string;
  height?: string;
  landscape?: boolean;
  margin?: RenderPdfV1Margin;
  preferCSSPageSize?: boolean;
  printBackground?: boolean;
  scale?: number;
}

export interface RenderPdfV1Request {
  /** The full HTML to print. Exactly one of `html` and `htmlUrl`. */
  html?: string;
  /** A presigned HTTPS GET link to the staged HTML. */
  htmlUrl?: string;
  /** A presigned HTTPS PUT link; the service uploads the PDF there. */
  outputUrl?: string;
  options?: RenderPdfV1Options;
  /**
   * HTTPS origins the page may load images and fonts from. Everything else
   * except `data:` and `blob:` is blocked inside the browser.
   */
  allowedOrigins?: string[];
  /** Log correlation only. The service never looks either one up. */
  requestId?: string;
  orgId?: string;
}

/** Returned when the PDF was uploaded to `outputUrl`. */
export interface RenderPdfV1UploadedResponse {
  delivery: "uploaded";
  byteLength: number;
}

export type RenderPdfV1ErrorCode =
  | "METHOD_NOT_ALLOWED"
  | "NOT_CONFIGURED"
  | "UNAUTHORIZED"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_REQUEST"
  | "HTML_FETCH_FAILED"
  | "RENDER_TIMEOUT"
  | "RENDER_FAILED"
  | "PDF_TOO_LARGE_FOR_INLINE"
  | "UPLOAD_FAILED";

export interface RenderPdfV1ErrorResponse {
  error: string;
  code: RenderPdfV1ErrorCode;
}
