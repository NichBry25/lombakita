// @vitest-environment node
//
// The checks the worker runs on itself at its start and what it does on a stop signal, reached
// through `runWorkerBootstrap`.
//
// The service probes are replaced. The database identity probe is the real one, over a replaced
// connection, so the mismatch text under test is the one the repository writes.

import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  serverEnv: {
    appEnv: "preview" as string,
    sentryDsn: undefined as string | undefined,
    runtimeName: "worker",
    redisUrl: undefined as string | undefined,
  },
  createRuntime: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  flush: vi.fn(),
  captureMessage: vi.fn(),
  probeDatabase: vi.fn(),
  probeRedis: vi.fn(),
  probeMeilisearch: vi.fn(),
  probeR2: vi.fn(),
  readIdentity: vi.fn(),
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/config/env.server", () => ({
  serverEnv: mocks.serverEnv,
  assertRuntimeEnv: vi.fn(),
}));
vi.mock("@/server/async/worker-runtime", () => ({
  createAsyncWorkerRuntime: mocks.createRuntime,
}));
vi.mock("@sentry/node", () => ({
  init: vi.fn(),
  flush: mocks.flush,
  captureException: vi.fn(),
  captureMessage: mocks.captureMessage,
  withScope: (run: (scope: { addEventProcessor: () => void }) => void) =>
    run({ addEventProcessor: () => undefined }),
}));
vi.mock("@/server/db/probe", () => ({
  isDatabaseConfigured: () => true,
  probeDatabase: mocks.probeDatabase,
}));
vi.mock("@/server/redis/client", () => ({ getRedisClient: () => ({ on: () => undefined }) }));
vi.mock("@/server/redis/probe", () => ({
  isRedisConfigured: () => true,
  probeRedis: mocks.probeRedis,
}));
vi.mock("@/server/search/probe", () => ({
  isMeilisearchConfigured: () => true,
  probeMeilisearch: mocks.probeMeilisearch,
}));
vi.mock("@/server/storage/probe", () => ({
  isR2Configured: () => true,
  probeR2Bucket: mocks.probeR2,
}));
vi.mock("@/server/db/client", () => ({
  createSqlClient: () => ({ unsafe: mocks.readIdentity, end: async () => undefined }),
}));

import { finishAfterResponse } from "@/server/async/finish-after-response";
import { runWorkerBootstrap } from "@/worker/bootstrap";

const serviceProbes = [
  mocks.probeDatabase,
  mocks.probeRedis,
  mocks.probeMeilisearch,
  mocks.probeR2,
];
const allProbes = [...serviceProbes, mocks.readIdentity];

let logged: string[] = [];

const answerAsPreviewRuntime = async () => [{ db: "lombakita_staging", usr: "lombakita_app" }];

const reportedMessages = (): string[] => {
  return mocks.captureMessage.mock.calls.map(([message]) => message as string);
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.serverEnv.appEnv = "preview";
  mocks.serverEnv.sentryDsn = "https://key@o1.ingest.sentry.io/2";
  mocks.serverEnv.redisUrl = undefined;
  mocks.createRuntime.mockReturnValue({ start: mocks.start, stop: mocks.stop });
  mocks.start.mockResolvedValue(undefined);
  mocks.stop.mockResolvedValue(undefined);
  mocks.flush.mockResolvedValue(true);
  mocks.readIdentity.mockImplementation(answerAsPreviewRuntime);
  for (const probe of serviceProbes) {
    probe.mockResolvedValue(undefined);
  }

  vi.stubEnv("DATABASE_URL", "postgres://127.0.0.1:5432/claim_db");
  vi.spyOn(process, "once").mockImplementation(() => process);

  logged = [];
  for (const method of ["log", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(inspect(args, { depth: 6 }));
    });
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("runWorkerBootstrap self check", () => {
  it("asks every check once and reports nothing when all of them pass", async () => {
    await runWorkerBootstrap();

    for (const probe of allProbes) {
      expect(probe).toHaveBeenCalledTimes(1);
    }
    expect(mocks.captureMessage).not.toHaveBeenCalled();
    const output = logged.join("\n");
    expect(output).not.toContain("self_check.failed");
    expect(output.match(/worker\.self_check\.completed/g)).toHaveLength(1);
    expect(output).toContain("failedChecks: []");
  });

  it.each([
    ["postgres", mocks.probeDatabase, "Error (after 2 attempts)"],
    ["redis", mocks.probeRedis, "Error"],
    ["meilisearch", mocks.probeMeilisearch, "Error"],
    ["r2", mocks.probeR2, "Error"],
    ["database_identity", mocks.readIdentity, "Error"],
  ])("reports a failing %s check once and still starts", async (check, probe, failure) => {
    probe.mockRejectedValue(new Error("service is down"));

    await expect(runWorkerBootstrap()).resolves.toBeUndefined();

    expect(mocks.start).toHaveBeenCalledTimes(1);
    expect(mocks.captureMessage).toHaveBeenCalledTimes(1);
    expect(mocks.captureMessage).toHaveBeenCalledWith(`worker_self_check_${check}`, {
      level: "error",
      tags: { workerSelfCheck: check },
      extra: { failure },
    });
  });

  it("reports the database and role names when the worker is connected as another role", async () => {
    mocks.readIdentity.mockResolvedValue([{ db: "lombakita_staging", usr: "lombakita_migrate" }]);

    await runWorkerBootstrap();

    expect(reportedMessages()).toEqual(["worker_self_check_database_identity"]);
    expect(mocks.captureMessage.mock.calls[0]![1]).toMatchObject({
      extra: { failure: 'role: observed "lombakita_migrate", expected "lombakita_app"' },
    });
    expect(logged.join("\n")).toContain('expected "lombakita_app"');
  });

  it("expects the database of the environment APP_ENV names", async () => {
    mocks.serverEnv.appEnv = "production";

    await runWorkerBootstrap();

    expect(reportedMessages()).toEqual(["worker_self_check_database_identity"]);
    expect(mocks.captureMessage.mock.calls[0]![1]).toMatchObject({
      extra: {
        failure: 'database: observed "lombakita_staging", expected "lombakita_production"',
      },
    });
  });

  it.each(["local", "test"])("runs no check in %s", async (appEnv) => {
    mocks.serverEnv.appEnv = appEnv;

    await runWorkerBootstrap();

    expect(mocks.start).toHaveBeenCalledTimes(1);
    for (const probe of allProbes) {
      expect(probe).not.toHaveBeenCalled();
    }
    expect(mocks.captureMessage).not.toHaveBeenCalled();
  });

  it("starts the checks only after the runtime has started", async () => {
    let finishStart = (): void => undefined;
    mocks.start.mockReturnValue(
      new Promise<void>((resolve) => {
        finishStart = resolve;
      }),
    );

    const bootstrap = runWorkerBootstrap();
    await new Promise((resolve) => setImmediate(resolve));

    for (const probe of allProbes) {
      expect(probe).not.toHaveBeenCalled();
    }

    finishStart();
    await bootstrap;

    expect(mocks.probeRedis).toHaveBeenCalledTimes(1);
  });

  it("keeps an address inside a driver error out of the log and out of Sentry", async () => {
    class PostgresError extends Error {}
    mocks.probeDatabase.mockRejectedValue(
      new PostgresError("connect ECONNREFUSED 10.20.30.41:5432"),
    );
    mocks.probeRedis.mockRejectedValue(new Error("connect ECONNREFUSED 10.20.30.42:6379"));
    mocks.probeMeilisearch.mockRejectedValue(
      new TypeError("request to http://search.internal.invalid:7700 failed"),
    );
    mocks.probeR2.mockRejectedValue("https://account-id.r2.invalid refused");

    await runWorkerBootstrap();

    const output = [...logged, inspect(mocks.captureMessage.mock.calls, { depth: 6 })].join("\n");
    expect(output).not.toMatch(/10\.20\.30|internal\.invalid|r2\.invalid/);
    expect(mocks.captureMessage).toHaveBeenCalledTimes(4);
    expect(output).toContain("PostgresError");
    expect(output).toContain("TypeError");
  });

  it("keeps an address inside a database identity error out of the log and out of Sentry", async () => {
    mocks.readIdentity.mockRejectedValue(new Error("getaddrinfo ENOTFOUND db.internal.invalid"));

    await runWorkerBootstrap();

    const output = [...logged, inspect(mocks.captureMessage.mock.calls, { depth: 6 })].join("\n");
    expect(output).not.toContain("internal.invalid");
    expect(reportedMessages()).toEqual(["worker_self_check_database_identity"]);
  });

  it("carries a failing check in the log as an error when Sentry is not set up", async () => {
    mocks.serverEnv.sentryDsn = undefined;
    mocks.probeR2.mockRejectedValue(new Error("service is down"));

    await runWorkerBootstrap();

    expect(mocks.captureMessage).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "worker.self_check.failed",
        meta: { check: "r2", failure: "Error" },
      }),
    );
  });
});

describe("runWorkerBootstrap and the queue address", () => {
  const REMOTE_QUEUE = "rediss://default:placeholder-queue-password@queue.example.invalid:6379";

  it.each(["local", "test"])(
    "refuses to start a local or test worker on a queue of another machine: %s",
    async (appEnv) => {
      mocks.serverEnv.appEnv = appEnv;
      mocks.serverEnv.redisUrl = REMOTE_QUEUE;

      const refusal = await runWorkerBootstrap().catch((error: unknown) => error);

      expect(mocks.createRuntime).not.toHaveBeenCalled();
      expect(refusal).toBeInstanceOf(Error);
      const output = [...logged, inspect(refusal, { depth: 6 })].join("\n");
      expect(output).not.toContain("example.invalid");
      expect(output).not.toContain("placeholder-queue-password");
    },
  );

  it.each(["redis://127.0.0.1:6379", "redis://localhost:6379"])(
    "starts a local worker on this machine: %s",
    async (redisUrl) => {
      mocks.serverEnv.appEnv = "local";
      mocks.serverEnv.redisUrl = redisUrl;

      await runWorkerBootstrap();

      expect(mocks.createRuntime).toHaveBeenCalledTimes(1);
      expect(mocks.start).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["preview", "production"])(
    "starts a preview and a production worker on a remote queue: %s",
    async (appEnv) => {
      mocks.serverEnv.appEnv = appEnv;
      mocks.serverEnv.redisUrl = REMOTE_QUEUE;

      await runWorkerBootstrap();

      expect(mocks.createRuntime).toHaveBeenCalledTimes(1);
      expect(mocks.start).toHaveBeenCalledTimes(1);
    },
  );

  it("leaves an absent address to the later checks", async () => {
    mocks.serverEnv.appEnv = "local";

    await runWorkerBootstrap();

    expect(mocks.createRuntime).toHaveBeenCalledTimes(1);
  });
});

describe("runWorkerBootstrap and the stop signal", () => {
  type Held = { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void };

  const holdPromise = (): Held => {
    let resolve = (): void => undefined;
    let reject: Held["reject"] = () => undefined;
    const promise = new Promise<void>((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });

    return { promise, resolve, reject };
  };

  const letTheShutdownRun = () => new Promise((resolve) => setImmediate(resolve));

  const startWorker = async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    await runWorkerBootstrap();

    const sendSignal = (signal: NodeJS.Signals): void => {
      const binding = vi.mocked(process.once).mock.calls.find(([event]) => event === signal);
      const handler = binding![1] as () => void;
      handler();
    };

    return { exit, sendSignal };
  };

  it("ends the process with 0 on SIGTERM, and only after the runtime has stopped", async () => {
    const stop = holdPromise();
    mocks.stop.mockReturnValue(stop.promise);
    const { exit, sendSignal } = await startWorker();

    sendSignal("SIGTERM");
    await letTheShutdownRun();

    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();

    stop.resolve();
    await letTheShutdownRun();

    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it("asks for the reports to be sent only after the runtime has stopped", async () => {
    const stop = holdPromise();
    mocks.stop.mockReturnValue(stop.promise);
    const { sendSignal } = await startWorker();

    sendSignal("SIGTERM");
    await letTheShutdownRun();

    expect(mocks.flush).not.toHaveBeenCalled();

    stop.resolve();
    await letTheShutdownRun();

    expect(mocks.flush).toHaveBeenCalledTimes(1);
  });

  it("ends the process with 1 when the runtime fails to stop", async () => {
    mocks.stop.mockRejectedValue(new Error("queue is gone"));
    const { exit, sendSignal } = await startWorker();

    sendSignal("SIGTERM");
    await letTheShutdownRun();

    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it.each([
    [0, "stops", async () => undefined],
    [1, "fails to stop", async () => Promise.reject(new Error("queue is gone"))],
  ])(
    "waits for the error service to send and still ends with %i when sending fails and the runtime %s",
    async (exitCode, _outcome, stopRuntime) => {
      mocks.stop.mockImplementation(stopRuntime);
      const send = holdPromise();
      mocks.flush.mockReturnValue(send.promise);
      const { exit, sendSignal } = await startWorker();

      sendSignal("SIGTERM");
      await letTheShutdownRun();

      expect(mocks.flush).toHaveBeenCalledTimes(1);
      expect(exit).not.toHaveBeenCalled();

      send.reject(new Error("error service is down"));
      await letTheShutdownRun();

      expect(exit).toHaveBeenCalledExactlyOnceWith(exitCode);
    },
  );

  describe("and work that a job started without waiting for it", () => {
    let finishStartedWork = (): void => undefined;

    const startWorkOutsideRequest = (): void => {
      const work = new Promise<void>((resolve) => {
        finishStartedWork = resolve;
      });
      finishAfterResponse(work);
    };

    afterEach(async () => {
      vi.useRealTimers();
      finishStartedWork();
      await letTheShutdownRun();
    });

    it.each([
      [0, "stops", async () => undefined],
      [1, "fails to stop", async () => Promise.reject(new Error("queue is gone"))],
    ])(
      "sends the reports and ends with %i only after that work settles, when the runtime %s",
      async (exitCode, _outcome, stopRuntime) => {
        mocks.stop.mockImplementation(stopRuntime);
        const { exit, sendSignal } = await startWorker();
        startWorkOutsideRequest();

        sendSignal("SIGTERM");
        await letTheShutdownRun();

        expect(mocks.flush).not.toHaveBeenCalled();
        expect(exit).not.toHaveBeenCalled();

        finishStartedWork();
        await letTheShutdownRun();

        expect(mocks.flush).toHaveBeenCalledTimes(1);
        expect(exit).toHaveBeenCalledExactlyOnceWith(exitCode);
        const [flushOrder] = mocks.flush.mock.invocationCallOrder;
        const [exitOrder] = exit.mock.invocationCallOrder;
        expect(flushOrder).toBeLessThan(exitOrder!);
      },
    );

    it("waits also for work that is started while the runtime is still stopping", async () => {
      const stop = holdPromise();
      mocks.stop.mockReturnValue(stop.promise);
      const { exit, sendSignal } = await startWorker();

      sendSignal("SIGTERM");
      await letTheShutdownRun();
      startWorkOutsideRequest();
      stop.resolve();
      await letTheShutdownRun();

      expect(mocks.flush).not.toHaveBeenCalled();
      expect(exit).not.toHaveBeenCalled();

      finishStartedWork();
      await letTheShutdownRun();

      expect(mocks.flush).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledExactlyOnceWith(0);
    });

    it("ends with 0 after 5000 milliseconds and warns once when that work never settles", async () => {
      const { exit, sendSignal } = await startWorker();
      startWorkOutsideRequest();
      vi.useFakeTimers();

      sendSignal("SIGTERM");
      await vi.advanceTimersByTimeAsync(4999);

      expect(exit).not.toHaveBeenCalled();
      expect(console.warn).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);

      expect(exit).toHaveBeenCalledExactlyOnceWith(0);
      expect(console.warn).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message: "Worker ended before its started work was finished",
        }),
      );
    });
  });

  it("stops and ends once when a second signal arrives during the stop", async () => {
    const stop = holdPromise();
    mocks.stop.mockReturnValue(stop.promise);
    const { exit, sendSignal } = await startWorker();

    sendSignal("SIGTERM");
    sendSignal("SIGINT");
    stop.resolve();
    await letTheShutdownRun();

    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });
});
