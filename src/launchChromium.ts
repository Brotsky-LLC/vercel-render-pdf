import type { Browser, LaunchOptions } from "playwright-core";
import { isChromiumBinaryBusyError } from "./isChromiumBinaryBusyError";

interface ServerlessChromiumModule {
  args: string[];
  setGraphicsMode: boolean;
  executablePath: (input?: string) => Promise<string | null>;
}

interface PreparedChromium {
  args: string[];
  executablePath: string;
}

const BUSY_RETRY_DELAYS_MS = [250, 750, 1500];

/**
 * One extraction per instance. `@sparticuz/chromium` writes the binary to
 * `/tmp/chromium` and a concurrent caller can exec it mid-write (`ETXTBSY`),
 * so every caller awaits the same promise. A failed attempt clears it.
 */
let preparedChromium: Promise<PreparedChromium> | null = null;

const prepareServerlessChromium = (): Promise<PreparedChromium> => {
  if (preparedChromium) return preparedChromium;
  const attempt = (async () => {
    const { default: chromium } = (await import("@sparticuz/chromium")) as {
      default: ServerlessChromiumModule;
    };
    chromium.setGraphicsMode = false;
    const executablePath = await chromium.executablePath();
    if (!executablePath)
      throw new Error("Unable to resolve the Chromium executable path");
    return { args: chromium.args, executablePath };
  })();
  preparedChromium = attempt;
  attempt.catch(() => {
    if (preparedChromium === attempt) preparedChromium = null;
  });
  return attempt;
};

/**
 * Launches headless Chromium. On Vercel this is `@sparticuz/chromium`; set
 * `CHROMIUM_EXECUTABLE_PATH` to use a local Chromium instead (dev and tests).
 * Launches headless Chromium for the render.
 */
export const launchChromium = async (
  env: Record<string, string | undefined> = process.env,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms))
): Promise<Browser> => {
  const { chromium } = await import("playwright-core");
  const localPath = env.CHROMIUM_EXECUTABLE_PATH?.trim();
  if (localPath)
    return chromium.launch({ headless: true, executablePath: localPath });

  const { args, executablePath } = await prepareServerlessChromium();
  const options: LaunchOptions = { headless: true, args, executablePath };
  for (let attempt = 0; ; attempt++) {
    try {
      return await chromium.launch(options);
    } catch (error) {
      const delay = BUSY_RETRY_DELAYS_MS[attempt];
      if (delay === undefined || !isChromiumBinaryBusyError(error)) throw error;
      await sleep(delay);
    }
  }
};
