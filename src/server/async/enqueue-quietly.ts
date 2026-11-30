import { logger } from "@/lib/logger";

/**
 * Runs an enqueue after the write it announces has committed. A failure is logged as
 * `<event>.enqueue_failed` and never thrown, so a queue outage cannot undo or hide that write.
 */
export const enqueueQuietly = async (
  event: string,
  send: () => Promise<unknown>,
): Promise<void> => {
  try {
    await send();
  } catch (error) {
    logger.warn(`${event}.enqueue_failed`, {
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
