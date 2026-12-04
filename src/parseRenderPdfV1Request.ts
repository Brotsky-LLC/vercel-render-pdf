import {
  RENDER_PDF_INLINE_HTML_MAX_BYTES,
  RENDER_PDF_MAX_ALLOWED_ORIGINS,
  RENDER_PDF_PAPER_FORMATS,
  type RenderPdfV1Margin,
  type RenderPdfV1Options,
  type RenderPdfV1Request,
} from "./contract";

export type ParsedRenderPdfV1Request =
  | { ok: true; value: RenderPdfV1Request }
  | { ok: false; error: string };

const REQUEST_KEYS = new Set([
  "html",
  "htmlUrl",
  "outputUrl",
  "options",
  "allowedOrigins",
  "requestId",
  "orgId",
]);
const OPTION_KEYS = new Set([
  "displayHeaderFooter",
  "footerTemplate",
  "format",
  "headerTemplate",
  "width",
  "height",
  "landscape",
  "margin",
  "preferCSSPageSize",
  "printBackground",
  "scale",
]);
const MARGIN_KEYS = ["top", "right", "bottom", "left"] as const;
const BOOLEAN_OPTION_KEYS = [
  "displayHeaderFooter",
  "landscape",
  "preferCSSPageSize",
  "printBackground",
] as const;
const TEMPLATE_OPTION_KEYS = ["headerTemplate", "footerTemplate"] as const;
const TEMPLATE_MAX_CHARS = 64 * 1024;
const CSS_LENGTH = /^\d+(\.\d+)?(px|in|cm|mm)?$/;
const CORRELATION_ID = /^[\w.:-]{1,128}$/;

class InvalidRequestError extends Error {}

const fail = (message: string): never => {
  throw new InvalidRequestError(message);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const rejectUnknownKeys = (
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  label: string
): void => {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`Unknown ${label} field: ${key}`);
  }
};

const parseHttpsUrl = (value: unknown, label: string): URL => {
  if (typeof value !== "string" || value.length > 8192)
    fail(`${label} must be a URL`);
  let url: URL;
  try {
    url = new URL(value as string);
  } catch {
    return fail(`${label} must be a URL`);
  }
  if (url.protocol !== "https:" || url.username || url.password)
    fail(`${label} must be an https URL without credentials`);
  return url;
};

const parseCssLength = (value: unknown, label: string): string => {
  if (typeof value !== "string" || !CSS_LENGTH.test(value))
    fail(`${label} must be a CSS length such as 40px`);
  return value as string;
};

const parseMargin = (value: unknown): RenderPdfV1Margin => {
  if (!isRecord(value)) return fail("options.margin must be an object");
  rejectUnknownKeys(value, new Set(MARGIN_KEYS), "options.margin");
  const margin: RenderPdfV1Margin = {};
  for (const side of MARGIN_KEYS) {
    if (value[side] !== undefined)
      margin[side] = parseCssLength(value[side], `options.margin.${side}`);
  }
  return margin;
};

const parseOptions = (value: unknown): RenderPdfV1Options => {
  if (!isRecord(value)) return fail("options must be an object");
  rejectUnknownKeys(value, OPTION_KEYS, "options");
  const options: RenderPdfV1Options = {};
  for (const key of BOOLEAN_OPTION_KEYS) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== "boolean")
      fail(`options.${key} must be a boolean`);
    options[key] = value[key] as boolean;
  }
  for (const key of TEMPLATE_OPTION_KEYS) {
    if (value[key] === undefined) continue;
    const template = value[key];
    if (typeof template !== "string" || template.length > TEMPLATE_MAX_CHARS)
      fail(`options.${key} must be a string under 64 KB`);
    options[key] = template as string;
  }
  if (value.format !== undefined) {
    if (!RENDER_PDF_PAPER_FORMATS.includes(value.format as never))
      fail("options.format is not a supported paper format");
    options.format = value.format as RenderPdfV1Options["format"];
  }
  if (value.width !== undefined)
    options.width = parseCssLength(value.width, "options.width");
  if (value.height !== undefined)
    options.height = parseCssLength(value.height, "options.height");
  if (value.margin !== undefined) options.margin = parseMargin(value.margin);
  if (value.scale !== undefined) {
    const scale = value.scale;
    if (typeof scale !== "number" || !(scale >= 0.1 && scale <= 2))
      fail("options.scale must be a number from 0.1 to 2");
    options.scale = scale as number;
  }
  return options;
};

const parseAllowedOrigins = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length > RENDER_PDF_MAX_ALLOWED_ORIGINS)
    fail(
      `allowedOrigins must be an array of at most ${RENDER_PDF_MAX_ALLOWED_ORIGINS} origins`
    );
  return (value as unknown[]).map((entry, index) => {
    const url = parseHttpsUrl(entry, `allowedOrigins[${index}]`);
    if (url.origin !== entry)
      fail(
        `allowedOrigins[${index}] must be a bare origin such as https://host`
      );
    return url.origin;
  });
};

const parseCorrelationId = (value: unknown, label: string): string => {
  if (typeof value !== "string" || !CORRELATION_ID.test(value))
    fail(`${label} must be 1 to 128 letters, digits, '.', ':', '_' or '-'`);
  return value as string;
};

const parseRequest = (body: unknown): RenderPdfV1Request => {
  if (!isRecord(body)) return fail("Request body must be a JSON object");
  rejectUnknownKeys(body, REQUEST_KEYS, "request");

  const hasHtml = body.html !== undefined;
  const hasHtmlUrl = body.htmlUrl !== undefined;
  if (hasHtml === hasHtmlUrl) fail("Send exactly one of html and htmlUrl");

  const request: RenderPdfV1Request = {};
  if (hasHtml) {
    const html = body.html;
    if (typeof html !== "string" || html.trim().length === 0)
      fail("html must be a non-empty string");
    if (Buffer.byteLength(html as string) > RENDER_PDF_INLINE_HTML_MAX_BYTES)
      fail("html is too large to send inline; stage it and send htmlUrl");
    request.html = html as string;
  } else {
    request.htmlUrl = parseHttpsUrl(body.htmlUrl, "htmlUrl").href;
  }
  if (body.outputUrl !== undefined)
    request.outputUrl = parseHttpsUrl(body.outputUrl, "outputUrl").href;
  if (body.options !== undefined) request.options = parseOptions(body.options);
  if (body.allowedOrigins !== undefined)
    request.allowedOrigins = parseAllowedOrigins(body.allowedOrigins);
  if (body.requestId !== undefined)
    request.requestId = parseCorrelationId(body.requestId, "requestId");
  if (body.orgId !== undefined)
    request.orgId = parseCorrelationId(body.orgId, "orgId");
  return request;
};

/**
 * Validates a `/v1/render-pdf` request body. Unknown fields are refused so a
 * caller typo fails loudly instead of being ignored.
 */
export const parseRenderPdfV1Request = (
  body: unknown
): ParsedRenderPdfV1Request => {
  try {
    return { ok: true, value: parseRequest(body) };
  } catch (error) {
    if (error instanceof InvalidRequestError)
      return { ok: false, error: error.message };
    throw error;
  }
};
