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
  INSTAGRAM_WORKER_CRON,
  INSTAGRAM_WORKER_SCHEDULER_ID,
  INSTAGRAM_WORKER_TIMEZONE,
  registerInstagramWorkerSchedule,
} from "./instagram-worker-scheduler";

afterEach(() => vi.clearAllMocks());

describe("registerInstagramWorkerSchedule", () => {
  const setup = () => {
    mockUpsertJobScheduler.mockResolvedValue(undefined);
    mockGetAsyncQueue.mockReturnValue({ upsertJobScheduler: mockUpsertJobScheduler });
  };

  it("schedules the run on the infrastructure queue at 09:00 and 18:00", async () => {
    setup();
    await registerInstagramWorkerSchedule();

    expect(mockGetAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.infrastructure);
    const [, repeat, template] = mockUpsertJobScheduler.mock.calls[0] ?? [];
    expect(repeat).toEqual({ pattern: "0 9,18 * * *", tz: "Asia/Jakarta" });
    expect(repeat).toEqual({ pattern: INSTAGRAM_WORKER_CRON, tz: INSTAGRAM_WORKER_TIMEZONE });
    expect(template?.name).toBe(ASYNC_JOB_NAMES.instagramWorkerRun);
    expect(template?.data).toEqual({ scheduledFor: "0 9,18 * * *" });
  });

  it("always uses the same fixed scheduler id, so a redeploy replaces rather than duplicates", async () => {
    setup();
    await registerInstagramWorkerSchedule();
    await registerInstagramWorkerSchedule();

    expect(mockUpsertJobScheduler).toHaveBeenCalledTimes(2);
    for (const call of mockUpsertJobScheduler.mock.calls) {
      expect(call[0]).toBe("instagram-worker-run");
      expect(call[0]).toBe(INSTAGRAM_WORKER_SCHEDULER_ID);
    }
  });

  it("asks for a single attempt", async () => {
    setup();
    await registerInstagramWorkerSchedule();

    const [, , template] = mockUpsertJobScheduler.mock.calls[0] ?? [];
    expect(template?.opts).toEqual({ attempts: 1 });
  });

  it("names the timezone the team close check names", () => {
    expect(INSTAGRAM_WORKER_TIMEZONE).toBe(TEAM_CLOSE_CHECK_TIMEZONE);
  });
});
