import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/notifications/inbox-write");

import { logger } from "@/lib/logger";
import {
  writeNotification,
  type NotificationWriter,
  type RegistrationLink,
} from "@/server/notifications/notification-service";
import type {
  NotificationType,
  RegistrationLinkedNotificationType,
} from "@/server/notifications/notification-types";

// Runs one inbox write and never rethrows. A failure is logged at warn level as
// `notification.inbox.failed` and swallowed; a success is logged as `notification.inbox.written`.
const runInboxWriteSafely = async (
  write: () => Promise<void>,
  input: { userId: string; type: NotificationType },
  context: { event: string; jobId?: string | undefined },
): Promise<void> => {
  try {
    await write();
    logger.info("notification.inbox.written", {
      userId: input.userId,
      type: input.type,
    });
  } catch (error) {
    logger.warn("notification.inbox.failed", {
      event: context.event,
      jobId: context.jobId,
      userId: input.userId,
      type: input.type,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

// The in-app half of a dual-write worker. An inbox-write failure is caught, logged and swallowed,
// so a database failure in the notification path never propagates past the worker's email block,
// which keeps its own rethrow-on-failure semantics for BullMQ retry.
export const writeInboxNotificationSafely = async (
  db: NotificationWriter,
  input: {
    userId: string;
    type: NotificationType;
    title: string;
    body: string;
  },
  context: { event: string; jobId?: string | undefined },
): Promise<void> => {
  await runInboxWriteSafely(
    () => writeNotification(db, input.userId, input.type, input.title, input.body),
    input,
    context,
  );
};

// The same isolated write for the notice types that point at the recipient's registration.
export const writeRegistrationLinkedInboxNotificationSafely = async (
  db: NotificationWriter,
  input: {
    userId: string;
    type: RegistrationLinkedNotificationType;
    title: string;
    body: string;
    registrationLink: RegistrationLink;
  },
  context: { event: string; jobId?: string | undefined },
): Promise<void> => {
  await runInboxWriteSafely(
    () =>
      writeNotification(
        db,
        input.userId,
        input.type,
        input.title,
        input.body,
        input.registrationLink,
      ),
    input,
    context,
  );
};
