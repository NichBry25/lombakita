import { after } from "next/server";

// The code Next.js gives after() when no request is being answered.
const AFTER_OUTSIDE_REQUEST_CODE = "E468";

const isAfterOutsideRequestError = (error: unknown): boolean =>
  error instanceof Error &&
  "__NEXT_ERROR_CODE" in error &&
  error.__NEXT_ERROR_CODE === AFTER_OUTSIDE_REQUEST_CODE;

/**
 * Hands work that has already started to after(), so the platform keeps the function alive until
 * the work settles. The answer does not wait for it. The worker and the scripts run the same
 * services outside a request, where the process lives on and there is nothing to hand over.
 * The caller handles a failure of the work before it passes the promise in.
 */
export const finishAfterResponse = (work: Promise<unknown>): void => {
  try {
    after(() => work);
  } catch (error) {
    if (!isAfterOutsideRequestError(error)) throw error;
  }
};
