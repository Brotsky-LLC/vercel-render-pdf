import { handleRenderPdfRequest } from "../../src/handleRenderPdfRequest";
import { launchChromium } from "../../src/launchChromium";
import { resolveServiceTokens } from "../../src/resolveServiceTokens";

/** `POST /v1/render-pdf`: see src/contract.ts for the request and response. */
export async function POST(request: Request): Promise<Response> {
  return handleRenderPdfRequest(request, {
    acceptedTokens: resolveServiceTokens(process.env),
    launchBrowser: () => launchChromium(),
  });
}
