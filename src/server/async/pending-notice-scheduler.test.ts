// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const { mockGetAsyncQueue, mockUpsertJobScheduler } = vi.hoisted(() => ({
  mockGetAsyncQueue: vi.fn(),
  mockUpsertJobScheduler: vi.fn(),
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("@/server/async/queue", () => ({ getAsyncQueue: mockGetAsyncQueue }));

import { ASYNC_JOB_NAMES, ASYNC_QUEUE_NAMES } from "@/server/async/contracts";
import { TEAM_CLOSE_CHECK_TIMEZONE } from "./team-close-check-scheduler";
import {
  PENDING_NOTICE_CRON,
  PENDING_NOTICE_SCHEDULER_ID,
  PENDING_NOTICE_TIMEZONE,
  registerPendingNoticeSchedule,
} from "./pending-notice-scheduler";

afterEach(() => vi.clearAllMocks());

describe("registerPendingNoticeSchedule", () => {
  const setup = () => {
    mockUpsertJobScheduler.mockResolvedValue(undefined);
    mockGetAsyncQueue.mockReturnValue({ upsertJobScheduler: mockUpsertJobScheduler });
  };

  it("schedules the sweep on the infrastructure queue every quarter of an hour", async () => {
    setup();
    await registerPendingNoticeSchedule();

    expect(mockGetAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.infrastructure);
    const [, repeat, template] = mockUpsertJobScheduler.mock.calls[0] ?? [];
    expect(repeat).toEqual({ pattern: "0,15,30,45 * * * *", tz: "Asia/Jakarta" });
    expect(repeat).toEqual({ pattern: PENDING_NOTICE_CRON, tz: PENDING_NOTICE_TIMEZONE });
    expect(template?.name).toBe(ASYNC_JOB_NAMES.pendingNoticeSweep);
    expect(template?.data).toEqual({ scheduledFor: "0,15,30,45 * * * *" });
  });

  it("names the timezone the team close check names", () => {
    expect(PENDING_NOTICE_TIMEZONE).toBe(TEAM_CLOSE_CHECK_TIMEZONE);
  });

  // BullMQ keys a schedule by its id, so a drifting id would double the run on every redeploy.
  it("always uses the same fixed scheduler id, so a redeploy replaces rather than duplicates", async () => {
    setup();
    await registerPendingNoticeSchedule();
    await registerPendingNoticeSchedule();

    expect(mockUpsertJobScheduler).toHaveBeenCalledTimes(2);
    for (const call of mockUpsertJobScheduler.mock.calls) {
      expect(call[0]).toBe("pending-notice-sweep");
      expect(call[0]).toBe(PENDING_NOTICE_SCHEDULER_ID);
    }
  });

  it("asks for a single attempt", async () => {
    setup();
    await registerPendingNoticeSchedule();

    const [, , template] = mockUpsertJobScheduler.mock.calls[0] ?? [];
    expect(template?.opts).toEqual({ attempts: 1 });
  });
});
