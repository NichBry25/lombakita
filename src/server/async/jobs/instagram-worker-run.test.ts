// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const { mockGetDb, mockRunInstagramWorker } = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
  mockRunInstagramWorker: vi.fn(),
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));

const JOB_DB = { name: "job-db" };
const SERVICE_PATH = "@/server/instagram-worker/instagram-worker-run-service";
const job = {
  id: "job_1",
  data: { scheduledFor: "0 9,18 * * *" },
} as unknown as import("./instagram-worker-run").InstagramWorkerRunJob;

// The job loads the run service when it runs, so each case stages the service before a fresh import.
const importJobWithService = async (serviceFactory: () => Record<string, unknown>) => {
  vi.resetModules();
  vi.doMock(SERVICE_PATH, serviceFactory);
  return import("./instagram-worker-run");
};

afterEach(() => {
  vi.clearAllMocks();
  vi.doUnmock(SERVICE_PATH);
});

describe("processInstagramWorkerRunJob", () => {
  it("runs the worker on the job's database with the current time and logs the run's counts", async () => {
    mockGetDb.mockReturnValue(JOB_DB);
    mockRunInstagramWorker.mockResolvedValue({
      runId: "run_1",
      outcome: "completed",
      newPosts: 3,
      drafts: 2,
      outcomes: { draft_created: 1, below_bar_draft: 1, watermark: 1 },
    });
    const { processInstagramWorkerRunJob } = await importJobWithService(() => ({
      runInstagramWorker: mockRunInstagramWorker,
    }));
    const { logger } = await import("@/lib/logger");

    await processInstagramWorkerRunJob(job);

    expect(mockRunInstagramWorker).toHaveBeenCalledTimes(1);
    expect(mockRunInstagramWorker).toHaveBeenCalledWith(JOB_DB, expect.any(Date));
    expect(logger.info).toHaveBeenCalledWith("instagram.worker.run_completed", {
      jobId: "job_1",
      runId: "run_1",
      outcome: "completed",
      newPosts: 3,
      drafts: 2,
      outcomes: { draft_created: 1, below_bar_draft: 1, watermark: 1 },
    });
  });

  it("throws what the run throws, so the worker reports the job's failure", async () => {
    mockGetDb.mockReturnValue(JOB_DB);
    const failure = new Error("rusak");
    mockRunInstagramWorker.mockRejectedValue(failure);
    const { processInstagramWorkerRunJob } = await importJobWithService(() => ({
      runInstagramWorker: mockRunInstagramWorker,
    }));

    await expect(processInstagramWorkerRunJob(job)).rejects.toBe(failure);
  });

  it("a run service that fails to load fails the run and never the import of the job", async () => {
    mockGetDb.mockReturnValue(JOB_DB);

    const jobModule = await importJobWithService(() => {
      throw new Error("modul rusak");
    });

    expect(jobModule.processInstagramWorkerRunJob).toBeTypeOf("function");
    await expect(jobModule.processInstagramWorkerRunJob(job)).rejects.toThrow();
  });
});
