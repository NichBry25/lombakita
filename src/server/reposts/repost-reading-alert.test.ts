// @vitest-environment node

// The count is staged here. Which rows it counts is measured against a real database in
// repost-reading-db.integration.test.ts.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const scheduledTasks: Array<() => unknown> = [];
  return {
    scheduledTasks,
    after: vi.fn((task: () => unknown) => {
      scheduledTasks.push(task);
    }),
    captureMessage: vi.fn(),
    flush: vi.fn(async () => true),
    logWarn: vi.fn(),
    count: vi.fn(),
  };
});

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: mocks.logWarn, error: vi.fn(), info: vi.fn() },
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage: mocks.captureMessage, flush: mocks.flush }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: mocks.after,
}));

import type { Database } from "@/server/db/client";
import {
  alertOnManyStaffReadings,
  STAFF_READING_ALERT_MESSAGE,
} from "@/server/reposts/repost-reading-alert";

const db = {
  select: () => ({ from: () => ({ where: mocks.count }) }),
} as unknown as Database;

// Already the 28th in WIB.
const NOW = new Date("2026-12-27T18:00:00.000Z");

const readingsInTheWindow = (readings: number) => mocks.count.mockResolvedValue([{ readings }]);

const sendScheduledMessages = async (): Promise<void> => {
  for (const task of mocks.scheduledTasks) {
    await task();
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.scheduledTasks.length = 0;
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("alertOnManyStaffReadings", () => {
  it("sends nothing at 99 readings", async () => {
    readingsInTheWindow(99);

    await alertOnManyStaffReadings("user-1", db, NOW);
    await sendScheduledMessages();

    expect(mocks.captureMessage).not.toHaveBeenCalled();
  });

  it.each([100, 101])("sends one message at %i readings", async (readings) => {
    readingsInTheWindow(readings);

    await alertOnManyStaffReadings("user-1", db, NOW);
    await sendScheduledMessages();

    expect(mocks.captureMessage.mock.calls).toEqual([
      [
        STAFF_READING_ALERT_MESSAGE,
        {
          level: "warning",
          fingerprint: [STAFF_READING_ALERT_MESSAGE, "user-1", "2026-12-28"],
          tags: { userId: "user-1" },
        },
      ],
    ]);
  });

  it("does not wait for Sentry", async () => {
    readingsInTheWindow(100);

    await alertOnManyStaffReadings("user-1", db, NOW);

    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(mocks.captureMessage).not.toHaveBeenCalled();
    expect(mocks.flush).not.toHaveBeenCalled();
  });

  it("resolves and logs when the count fails", async () => {
    mocks.count.mockRejectedValue(new Error("connect ECONNREFUSED 10.20.30.41:5432"));

    await expect(alertOnManyStaffReadings("user-1", db, NOW)).resolves.toBeUndefined();

    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith("repost.reading_alert.failed", {
      userId: "user-1",
      detail: "Error",
    });
  });

  it("resolves and logs when the report fails", async () => {
    readingsInTheWindow(100);
    mocks.captureMessage.mockImplementationOnce(() => {
      throw new Error("Sentry is down");
    });

    await expect(alertOnManyStaffReadings("user-1", db, NOW)).resolves.toBeUndefined();
    await expect(sendScheduledMessages()).resolves.toBeUndefined();

    expect(mocks.logWarn).toHaveBeenCalledWith("repost.reading_alert.sentry_failed", {
      where: "repost_reading_alert",
    });
  });

  it("resolves and logs when the report cannot be scheduled", async () => {
    readingsInTheWindow(100);
    mocks.after.mockImplementationOnce(() => {
      throw new Error("outside a request");
    });

    await expect(alertOnManyStaffReadings("user-1", db, NOW)).resolves.toBeUndefined();

    expect(mocks.logWarn).toHaveBeenCalledWith("repost.reading_alert.sentry_skipped", {
      where: "repost_reading_alert",
    });
  });
});
