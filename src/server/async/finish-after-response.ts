import { after } from "next/server";
import { logger } from "@/lib/logger";

// What after() throws when no request is being answered. Next.js gives that error no code, so the
// start of its message is what identifies it.
const AFTER_OUTSIDE_REQUEST_MESSAGE_START = "`after` was called outside a request scope";

const isAfterOutsideRequestError = (error: unknown): boolean =>
  error instanceof Error && error.message.startsWith(AFTER_OUTSIDE_REQUEST_MESSAGE_START);

const unsettledWorkStartedOutsideRequest = new Set<Promise<unknown>>();

const rememberUntilSettled = (work: Promise<unknown>): void => {
  unsettledWorkStartedOutsideRequest.add(work);
  const forget = (): void => {
    unsettledWorkStartedOutsideRequest.delete(work);
  };
  // Both outcomes are handled, so a failed work raises no unhandled rejection from this chain.
  void work.then(forget, forget);
};

/**
 * Hands work that has already started to after(), so the platform keeps the function alive until
 * the work settles. The answer does not wait for it. The worker and the scripts run the same
 * services outside a request, where after() takes no work, so the work is remembered until it
 * settles and a process that is about to end can wait for it.
 * The caller handles a failure of the work before it passes the promise in.
 *
 * It never throws: the write the work follows has committed, so an error here must not reach the
 * person or stop the caller.
 */
export const finishAfterResponse = (work: Promise<unknown>): void => {
  try {
    after(() => work);
  } catch (error) {
    if (isAfterOutsideRequestError(error)) {
      rememberUntilSettled(work);
      return;
    }
    logger.error("async.finish_after_response.failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

const waitUntilNoWorkIsUnsettled = async (): Promise<true> => {
  // A loop, because more work can be handed in while the earlier work is awaited.
  while (unsettledWorkStartedOutsideRequest.size > 0) {
    await Promise.allSettled(unsettledWorkStartedOutsideRequest);
  }
  return true;
};

/**
 * Waits for the work that finishAfterResponse() was given outside a request, for at most limitMs.
 * Resolves true when none of it is unsettled and false when the time ran out. It never rejects.
 */
export const waitForWorkStartedOutsideRequest = async (limitMs: number): Promise<boolean> => {
  let timer: NodeJS.Timeout | undefined;
  const timeRanOut = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), limitMs);
  });

  const allSettled = await Promise.race([waitUntilNoWorkIsUnsettled(), timeRanOut]);
  clearTimeout(timer);
  return allSettled;
};
