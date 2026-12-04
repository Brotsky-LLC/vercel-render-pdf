/**
 * Whether the page being printed may load `url`. Templates inline their
 * images as `data:` URLs, so by default nothing leaves the browser; a caller
 * opts specific HTTPS origins in. This is what stops a bad template from
 * making the service fetch an internal address (SSRF).
 */
export const isAllowedPageRequestUrl = (
  url: string,
  allowedOrigins: ReadonlySet<string>
): boolean => {
  if (url.startsWith("data:") || url.startsWith("blob:")) return true;
  if (url === "about:blank") return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === "https:" && allowedOrigins.has(parsed.origin);
};
