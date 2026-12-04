import { expect, test } from "bun:test";
import { isAllowedPageRequestUrl } from "../src/isAllowedPageRequestUrl";

const ALLOWED = new Set(["https://cdn.example.com"]);

test.each([
  ["data:image/png;base64,AAAA", true],
  ["blob:https://x/1", true],
  ["about:blank", true],
  ["https://cdn.example.com/logo.png", true],
  ["https://cdn.example.com.evil.test/logo.png", false],
  ["http://cdn.example.com/logo.png", false],
  ["http://169.254.169.254/latest/meta-data/", false],
  ["http://localhost:3000/api/internal", false],
  ["file:///etc/passwd", false],
  ["not a url", false],
])("page request %s allowed=%p", (url, allowed) => {
  expect(isAllowedPageRequestUrl(url, ALLOWED)).toBe(allowed);
});
