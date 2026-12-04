/**
 * Detects `ETXTBSY` ("text file busy"): Chromium at `/tmp/chromium` exec'd
 * while another writer still holds it open.
 */
export const isChromiumBinaryBusyError = (error: unknown): boolean => {
  if (error instanceof Error) {
    if ((error as NodeJS.ErrnoException).code === "ETXTBSY") return true;
    if (error.message.includes("ETXTBSY")) return true;
    return error.cause !== undefined && isChromiumBinaryBusyError(error.cause);
  }
  return typeof error === "string" && error.includes("ETXTBSY");
};
