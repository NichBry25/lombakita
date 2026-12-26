// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Job } from "bullmq";
import { serverEnv } from "@/config/env.server";
import { ASYNC_JOB_NAMES, ASYNC_QUEUE_NAMES } from "@/server/async/contracts";

const { getAsyncQueue } = vi.hoisted(() => ({
  getAsyncQueue: vi.fn(),
}));

vi.mock("@/server/async/queue", () => ({
  getAsyncQueue,
}));

import {
  enqueueAsyncJob,
  enqueueCompetitionCategoryCancelled,
  enqueueCompetitionSearchSync,
  enqueueProbeJob,
  enqueueTeamCancelledBelowMinimum,
  enqueueTeamJoinReminder,
} from "@/server/async/enqueue";

const stampedOptions = (jobId: string) => ({ jobId, enqueuedByEnvironment: serverEnv.appEnv });

const createAcceptingQueue = () => ({
  getJob: vi.fn(async () => undefined),
  add: vi.fn(async (_name: string, _payload: unknown, options: { jobId: string }) => ({
    id: options.jobId,
  })),
});

const validateBullmqJobId = (jobId: string): void => {
  const validateOptions = Reflect.get(Job.prototype, "validateOptions") as (
    this: { name: string; opts: { jobId: string } },
    jobData: { data: string },
  ) => void;
  validateOptions.call(
    { name: ASYNC_JOB_NAMES.competitionSearchSync, opts: { jobId } },
    { data: "{}" },
  );
};

describe("enqueueCompetitionSearchSync", () => {
  const competitionId = "12345678-1234-1234-1234-123456789abc";

  beforeEach(() => {
    vi.clearAllMocks();
    getAsyncQueue.mockReturnValue(createAcceptingQueue());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["upsert", "remove"] as const)("builds a BullMQ-valid id for %s", async (action) => {
    vi.spyOn(Date, "now").mockReturnValue(1791331200000);

    const result = await enqueueCompetitionSearchSync({ competitionId, action });

    expect(() => validateBullmqJobId(result.jobId)).not.toThrow();
    expect(result.jobId).not.toContain(":");
    expect(result.jobId).not.toMatch(/^\d+$/);
    expect(result.idempotencyKey).toBe(`${competitionId}__${action}__1791331200000`);
    expect(result.jobId).toBe(`competition.search.sync__${result.idempotencyKey}`);
  });

  it.each(["upsert", "remove"] as const)(
    "uses distinct job ids for repeated %s enqueues in different milliseconds",
    async (action) => {
      vi.spyOn(Date, "now").mockReturnValueOnce(1791331200000).mockReturnValueOnce(1791331200001);

      const first = await enqueueCompetitionSearchSync({ competitionId, action });
      const second = await enqueueCompetitionSearchSync({ competitionId, action });

      expect(second.jobId).not.toBe(first.jobId);
      expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
    },
  );
});

describe("enqueueAsyncJob colon guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(["invalid:key", "legacy:repeat:key"])(
    "rejects %s before queue.add through the production probe helper",
    async (probeId) => {
      const queue = createAcceptingQueue();
      getAsyncQueue.mockReturnValue(queue);

      const error = await enqueueProbeJob({ probeId, triggeredBy: "script" }).catch(
        (caught: unknown) => caught,
      );

      expect(queue.add, "colon guard must prevent queue.add").not.toHaveBeenCalled();
      expect(queue.getJob).not.toHaveBeenCalled();
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain(ASYNC_JOB_NAMES.probePing);
      expect((error as Error).message).toContain(":");
    },
  );

  it("rejects a colon id on a direct central enqueue with the job name", async () => {
    const queue = createAcceptingQueue();
    getAsyncQueue.mockReturnValue(queue);

    await expect(
      enqueueAsyncJob({
        jobName: ASYNC_JOB_NAMES.competitionSearchSync,
        idempotencyKey: "competition:upsert",
        payload: { competitionId: "competition", action: "upsert" },
      }),
    ).rejects.toThrow(ASYNC_JOB_NAMES.competitionSearchSync);
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe("enqueueProbeJob", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses deterministic job ids and reports duplicate state", async () => {
    const queue = {
      getJob: vi.fn(async () => ({ id: "existing-job" })),
      add: vi.fn(async () => ({ id: "existing-job" })),
    };

    getAsyncQueue.mockReturnValue(queue);

    const result = await enqueueProbeJob({
      probeId: "probe-123",
      triggeredBy: "script",
    });

    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.infrastructure);
    expect(queue.getJob).toHaveBeenCalledWith("infrastructure.probe.ping__probe-123");
    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.probePing,
      expect.objectContaining({
        probeId: "probe-123",
        triggeredBy: "script",
      }),
      stampedOptions("infrastructure.probe.ping__probe-123"),
    );
    expect(result.duplicate).toBe(true);
    expect(result.jobId).toBe("existing-job");
  });
});

describe("the team close check's notices", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAsyncQueue.mockReturnValue(createAcceptingQueue());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keys a join reminder by its team and close, so a moved close is a new job", async () => {
    const queue = createAcceptingQueue();
    getAsyncQueue.mockReturnValue(queue);

    const first = await enqueueTeamJoinReminder({
      teamId: "team-1",
      competitionId: "comp-1",
      closesAt: new Date("2026-12-15T16:59:00.000Z"),
      markedClose: "2026-12-15T16:59:00.000000Z",
    });
    const second = await enqueueTeamJoinReminder({
      teamId: "team-1",
      competitionId: "comp-1",
      closesAt: new Date("2026-12-15T17:59:00.000Z"),
      markedClose: "2026-12-15T17:59:00.000000Z",
    });

    expect([first.jobId, second.jobId]).toEqual([
      "team.join.reminder__team-1__1797353940000",
      "team.join.reminder__team-1__1797357540000",
    ]);
    expect(() => validateBullmqJobId(first.jobId)).not.toThrow();
    expect(() => validateBullmqJobId(second.jobId)).not.toThrow();
    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.notifications);
    expect(queue.add).toHaveBeenCalledTimes(2);
    expect(queue.add).toHaveBeenNthCalledWith(
      1,
      ASYNC_JOB_NAMES.teamJoinReminder,
      { teamId: "team-1", competitionId: "comp-1", markedClose: "2026-12-15T16:59:00.000000Z" },
      stampedOptions(first.jobId),
    );
    expect(queue.add).toHaveBeenNthCalledWith(
      2,
      ASYNC_JOB_NAMES.teamJoinReminder,
      { teamId: "team-1", competitionId: "comp-1", markedClose: "2026-12-15T17:59:00.000000Z" },
      stampedOptions(second.jobId),
    );
  });

  it("keys a below-minimum notice by its registration", async () => {
    const queue = createAcceptingQueue();
    getAsyncQueue.mockReturnValue(queue);
    const notice = {
      registrationId: "reg-1",
      studentId: "user-1",
      competitionId: "comp-1",
      teamId: "team-1",
      memberCount: 2,
      minTeamSize: 3,
    };

    const result = await enqueueTeamCancelledBelowMinimum(notice);

    expect(result.jobId).toBe("team.cancelled.below_minimum__reg-1");
    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.notifications);
    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.teamCancelledBelowMinimum,
      notice,
      stampedOptions("team.cancelled.below_minimum__reg-1"),
    );
  });
});

describe("the cabang cancel notice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAsyncQueue.mockReturnValue(createAcceptingQueue());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keys a cabang notice by its cabang and its cancel time", async () => {
    const queue = createAcceptingQueue();
    getAsyncQueue.mockReturnValue(queue);

    const result = await enqueueCompetitionCategoryCancelled({
      competitionId: "comp-1",
      categoryId: "cat-1",
      epoch: 1767225600000,
    });

    expect(result.jobId).toBe("competition.category_cancelled__cat-1__1767225600000");
    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.notifications);
    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.competitionCategoryCancelled,
      { competitionId: "comp-1", categoryId: "cat-1", epoch: 1767225600000 },
      stampedOptions("competition.category_cancelled__cat-1__1767225600000"),
    );
  });
});
