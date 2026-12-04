import { describe, expect, test } from "bun:test";
import { RENDER_PDF_INLINE_HTML_MAX_BYTES } from "../src/contract";
import { parseRenderPdfV1Request } from "../src/parseRenderPdfV1Request";

const HTML = "<html><body>Hi</body></html>";

describe("parseRenderPdfV1Request", () => {
  test("accepts inline html with options and correlation ids", () => {
    const parsed = parseRenderPdfV1Request({
      html: HTML,
      options: {
        format: "Letter",
        landscape: true,
        margin: { top: "0", bottom: "0.5in" },
        scale: 0.8,
      },
      allowedOrigins: ["https://cdn.example.com"],
      requestId: "job_123",
      orgId: "org-1",
    });
    expect(parsed).toEqual({
      ok: true,
      value: {
        html: HTML,
        options: {
          format: "Letter",
          landscape: true,
          margin: { top: "0", bottom: "0.5in" },
          scale: 0.8,
        },
        allowedOrigins: ["https://cdn.example.com"],
        requestId: "job_123",
        orgId: "org-1",
      },
    });
  });

  test("accepts presigned input and output links", () => {
    const parsed = parseRenderPdfV1Request({
      htmlUrl: "https://bucket.s3.amazonaws.com/in.html?X-Amz-Signature=a",
      outputUrl: "https://bucket.s3.amazonaws.com/out.pdf?X-Amz-Signature=b",
    });
    expect(parsed.ok).toBe(true);
  });

  test.each([
    ["neither html nor htmlUrl", {}],
    ["both html and htmlUrl", { html: HTML, htmlUrl: "https://a.example/x" }],
    ["blank html", { html: "   " }],
    ["plain http input", { htmlUrl: "http://a.example/x" }],
    ["credentials in a link", { htmlUrl: "https://u:p@a.example/x" }],
    ["an unknown field", { html: HTML, mode: "html" }],
    ["an unknown option", { html: HTML, options: { path: "/etc/passwd" } }],
    ["an unsupported format", { html: HTML, options: { format: "B5" } }],
    [
      "a margin that is not a length",
      { html: HTML, options: { margin: { top: "calc(1px)" } } },
    ],
    ["an out-of-range scale", { html: HTML, options: { scale: 5 } }],
    [
      "an origin with a path",
      { html: HTML, allowedOrigins: ["https://a.example/x"] },
    ],
    ["an http origin", { html: HTML, allowedOrigins: ["http://a.example"] }],
    ["a bad request id", { html: HTML, requestId: "has spaces" }],
    ["a non-object body", "html"],
  ])("refuses %s", (_label, body) => {
    expect(parseRenderPdfV1Request(body).ok).toBe(false);
  });

  test("sends html over the inline limit to htmlUrl", () => {
    const parsed = parseRenderPdfV1Request({
      html: "x".repeat(RENDER_PDF_INLINE_HTML_MAX_BYTES + 1),
    });
    expect(parsed).toEqual({
      ok: false,
      error: "html is too large to send inline; stage it and send htmlUrl",
    });
  });
});
