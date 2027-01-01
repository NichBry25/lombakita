// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { Job, RedisQueueBackend, type JobsOptions } from "bullmq";
import { unpack } from "msgpackr";

type Processor = (job: { name: string; opts: JobsOptions }) => Promise<void>;
type Listener = (payload: unknown) => void;

const mocks = vi.hoisted(() => ({
  serverEnv: { appEnv: "test" as string, workerConcurrency: 1 },
  processors: [] as unknown[],
  listeners: [] as { event: string; listener: unknown }[],
  handler: vi.fn(),
  add: vi.fn(),
  upsertJobScheduler: vi.fn(),
  close: vi.fn(),
  workerClose: vi.fn(),
  disconnect: vi.fn(),
  logInfo: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/config/env.server", () => ({ serverEnv: mocks.serverEnv }));
vi.mock("@/lib/logger", () => ({
  logger: { info: mocks.logInfo, warn: mocks.logWarn, error: mocks.logError },
}));
vi.mock("bullmq", async (importOriginal) => {
  class ReplacedQueueEvents {
    on(event: string, listener: unknown) {
      mocks.listeners.push({ event, listener });
    }
    waitUntilReady = async () => undefined;
    close = mocks.close;
  }

  class ReplacedWorker extends ReplacedQueueEvents {
    close = mocks.workerClose;

    constructor(_queueName: string, processor: unknown) {
      super();
      mocks.processors.push(processor);
    }
  }

  return {
    ...(await importOriginal<typeof import("bullmq")>()),
    Worker: ReplacedWorker,
    QueueEvents: ReplacedQueueEvents,
  };
});
vi.mock("@/server/redis/client", () => ({
  createBullmqRedisClient: () => ({ disconnect: mocks.disconnect }),
}));
vi.mock("@/server/async/queue", () => ({
  getAsyncQueue: () => ({
    getJob: async () => undefined,
    add: mocks.add,
    upsertJobScheduler: mocks.upsertJobScheduler,
  }),
}));
vi.mock("@/server/async/registry", () => ({
  getRegisteredQueueNames: () => ["notifications"],
  getQueueRegistrations: () => [{ jobName: "competition.search.sync", process: mocks.handler }],
}));

import { ASYNC_JOB_NAMES } from "@/server/async/contracts";
import { enqueueAsyncJob } from "@/server/async/enqueue";
import { createAsyncWorkerRuntime } from "@/server/async/worker-runtime";

// The options as the queue's own add packs them for Redis and reads them back.
const storedOptionsOf = async (options: JobsOptions): Promise<JobsOptions> => {
  let packedOptions: Buffer | undefined;
  const backend = {
    queue: { keys: {} },
    addStandardJob: (_client: unknown, _job: unknown, encodedOptions: Buffer) => {
      packedOptions = encodedOptions;
      return 1;
    },
  };
  await RedisQueueBackend.prototype.addJobToTransaction.call(
    backend as unknown as RedisQueueBackend,
    {} as never,
    { opts: options } as never,
    "job-1",
  );
  const storedOptions = unpack(packedOptions!);

  return Job.optsFromJSON(JSON.stringify(storedOptions));
};

// The options the real enqueue writes in `environment`, after the round trip the queue gives them.
const optionsQueuedIn = async (environment: string): Promise<JobsOptions> => {
  mocks.serverEnv.appEnv = environment;
  await enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.competitionSearchSync,
    idempotencyKey: "competition-1",
    payload: { competitionId: "competition-1", action: "upsert" },
  });
  const options = mocks.add.mock.calls.at(-1)![2] as JobsOptions;

  return storedOptionsOf(options);
};

const processOn = async (workerEnvironment: string, opts: JobsOptions): Promise<void> => {
  mocks.serverEnv.appEnv = workerEnvironment;
  createAsyncWorkerRuntime();
  const processor = mocks.processors.at(-1) as Processor;

  await processor({ name: ASYNC_JOB_NAMES.competitionSearchSync, opts });
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.processors.length = 0;
  mocks.listeners.length = 0;
  mocks.add.mockResolvedValue({ id: "job-1" });
});

describe("a job queued by a local machine", () => {
  it.each([
    ["local", "production"],
    ["local", "preview"],
    ["local", "staging"],
    ["test", "production"],
    ["test", "preview"],
  ])("queued in %s is refused by a worker in %s", async (enqueuedIn, workerEnvironment) => {
    const options = await optionsQueuedIn(enqueuedIn);

    const failure = await processOn(workerEnvironment, options).catch((error: unknown) => error);

    expect(mocks.handler).not.toHaveBeenCalled();
    expect(failure).toEqual(
      new Error(
        `Refused a job queued in the "${enqueuedIn}" environment: this worker runs in ` +
          `"${workerEnvironment}"`,
      ),
    );
  });

  it.each(["local", "test"])("runs on a worker in %s", async (workerEnvironment) => {
    const options = await optionsQueuedIn("local");

    await processOn(workerEnvironment, options);

    expect(mocks.handler).toHaveBeenCalledTimes(1);
  });
});

describe("a job that a deployed worker runs", () => {
  it("has no stamp", async () => {
    await processOn("production", { jobId: "unstamped" });

    expect(mocks.handler).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["preview", "production"],
    ["production", "preview"],
    ["production", "production"],
  ])("was queued in %s, on a worker in %s", async (enqueuedIn, workerEnvironment) => {
    const options = await optionsQueuedIn(enqueuedIn);

    await processOn(workerEnvironment, options);

    expect(mocks.handler).toHaveBeenCalledTimes(1);
  });
});

describe("what the worker runtime logs about a failure", () => {
  const addressedFailure = () =>
    Object.assign(new Error("connect ECONNREFUSED 10.20.30.41:6379"), { code: "ECONNREFUSED" });

  const emit = (event: string, payload: unknown) => {
    for (const entry of mocks.listeners) {
      if (entry.event === event) {
        (entry.listener as Listener)(payload);
      }
    }
  };

  it("leaves the address out of the two error handlers", () => {
    createAsyncWorkerRuntime();

    emit("error", addressedFailure());

    expect(mocks.logError.mock.calls).toEqual([
      ["Async worker error", { queueName: "notifications", detail: "Error ECONNREFUSED" }],
      ["Async queue events error", { queueName: "notifications", detail: "Error ECONNREFUSED" }],
    ]);
  });

  it("leaves the address out of the nine registration catches", async () => {
    mocks.upsertJobScheduler.mockRejectedValue(addressedFailure());

    await createAsyncWorkerRuntime().start();

    expect(mocks.logError).toHaveBeenCalledTimes(9);
    for (const [, meta] of mocks.logError.mock.calls) {
      expect(meta).toEqual({ detail: "Error ECONNREFUSED" });
    }
  });

  it("leaves the address out of the stop warning", async () => {
    mocks.close.mockRejectedValue(addressedFailure());

    await createAsyncWorkerRuntime().stop();

    expect(mocks.logWarn).toHaveBeenCalledWith("Async worker runtime close warning", {
      detail: "Error ECONNREFUSED",
    });
  });
});

describe("what the worker runtime closes at stop", () => {
  it("closes the worker of a queue whose queue events fail to close, and disconnects after it", async () => {
    let finishWorkerClose = (): void => undefined;
    mocks.close.mockRejectedValue(new Error("queue events are gone"));
    mocks.workerClose.mockReturnValue(
      new Promise<void>((resolve) => {
        finishWorkerClose = resolve;
      }),
    );

    const stopped = createAsyncWorkerRuntime().stop();
    await new Promise((resolve) => setImmediate(resolve));

    expect(mocks.workerClose).toHaveBeenCalledTimes(1);
    expect(mocks.disconnect).not.toHaveBeenCalled();

    finishWorkerClose();
    await stopped;

    expect(mocks.disconnect).toHaveBeenCalled();
  });
});

describe("what the worker runtime logs at start", () => {
  it("names the Node version it runs on", async () => {
    await createAsyncWorkerRuntime().start();

    expect(mocks.logInfo).toHaveBeenCalledWith(
      "Async worker runtime started",
      expect.objectContaining({ nodeVersion: process.version }),
    );
  });
});
