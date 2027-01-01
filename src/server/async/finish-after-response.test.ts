// @vitest-environment node

// The handover to after(), inside and outside a request, the wait for work handed in outside one,
// and two real services that use it: one that asks for a search update and one that sends a notice.

import { eq, TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const mocks = vi.hoisted(() => ({
  after: vi.fn<(task: () => unknown) => void>(),
  realAfter: null as unknown as (task: () => unknown) => void,
  enqueueCompetitionSearchSync: vi.fn(),
  enqueueRegistrationConfirmed: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  mocks.realAfter = actual.after as (task: () => unknown) => void;
  return { ...actual, after: mocks.after };
});

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueCompetitionSearchSync: mocks.enqueueCompetitionSearchSync,
  enqueueRegistrationConfirmed: mocks.enqueueRegistrationConfirmed,
}));

import {
  finishAfterResponse,
  waitForWorkStartedOutsideRequest,
} from "@/server/async/finish-after-response";
import { enqueueSearchSyncForCompetitions } from "@/server/search/institution-search-resync";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";
import { seedPerson, seedTeam, seedTeamCompetition } from "@/server/testing/team-seed";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      await test(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const handedOverWork = (): unknown[] => mocks.after.mock.calls.map(([task]) => task());

beforeEach(() => {
  mocks.after.mockReset();
  mocks.enqueueCompetitionSearchSync.mockReset();
  mocks.enqueueRegistrationConfirmed.mockReset();
});

describe("finishAfterResponse", () => {
  it("hands the work it was given to after()", () => {
    const work = Promise.resolve();

    finishAfterResponse(work);

    expect(handedOverWork()).toHaveLength(1);
    expect(handedOverWork()[0]).toBe(work);
  });

  it("lets the work run and throws nothing outside a request", async () => {
    mocks.after.mockImplementation(mocks.realAfter);
    let finished = false;
    const work = Promise.resolve().then(() => {
      finished = true;
    });

    expect(() => finishAfterResponse(work)).not.toThrow();
    await work;

    expect(finished).toBe(true);
  });

  it("logs any other error of after() and throws nothing", () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    mocks.after.mockImplementation(() => {
      throw new Error("after_is_broken");
    });

    expect(() => finishAfterResponse(Promise.resolve())).not.toThrow();

    expect(logged.mock.calls).toEqual([
      ["async.finish_after_response.failed", { error: "after_is_broken" }],
    ]);
    logged.mockRestore();
  });
});

describe("waitForWorkStartedOutsideRequest", () => {
  const LIMIT_MS = 60_000;
  const openWorks: Array<() => void> = [];

  const openWork = () => {
    let resolve = (): void => undefined;
    let reject: (error: Error) => void = () => undefined;
    const promise = new Promise<void>((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    openWorks.push(resolve);

    return { promise, resolve, reject };
  };

  const watchTheWait = (limitMs: number) => {
    const ended = vi.fn<(allSettled: boolean) => void>();
    void waitForWorkStartedOutsideRequest(limitMs).then(ended);

    return ended;
  };

  const letTheWaitRun = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    mocks.after.mockImplementation(mocks.realAfter);
  });

  afterEach(async () => {
    vi.useRealTimers();
    for (const settle of openWorks.splice(0)) {
      settle();
    }
    await letTheWaitRun();
  });

  it.each([
    ["succeeds", (work: ReturnType<typeof openWork>) => work.resolve()],
    ["fails", (work: ReturnType<typeof openWork>) => work.reject(new Error("work_failed"))],
  ])("does not end while a work is open, and gives true after it %s", async (_outcome, settle) => {
    const logged = vi.spyOn(logger, "error");
    const work = openWork();
    finishAfterResponse(work.promise);
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();

    const ended = watchTheWait(LIMIT_MS);
    await letTheWaitRun();
    expect(ended).not.toHaveBeenCalled();

    settle(work);
    await letTheWaitRun();

    expect(ended).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("waits also for a work that is handed in during the wait", async () => {
    const first = openWork();
    const second = openWork();
    finishAfterResponse(first.promise);
    const ended = watchTheWait(LIMIT_MS);

    finishAfterResponse(second.promise);
    first.resolve();
    await letTheWaitRun();
    expect(ended).not.toHaveBeenCalled();

    second.resolve();
    await letTheWaitRun();

    expect(ended).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("gives false after its limit when a work never settles, and leaves no timer", async () => {
    vi.useFakeTimers();
    finishAfterResponse(openWork().promise);
    const ended = watchTheWait(LIMIT_MS);

    await vi.advanceTimersByTimeAsync(LIMIT_MS - 1);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(ended).toHaveBeenCalledExactlyOnceWith(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives true at once when nothing was handed in, and leaves no timer", async () => {
    vi.useFakeTimers();

    await expect(waitForWorkStartedOutsideRequest(LIMIT_MS)).resolves.toBe(true);

    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not wait for work that after() took inside a request", async () => {
    mocks.after.mockReset();
    finishAfterResponse(openWork().promise);
    vi.useFakeTimers();

    await expect(waitForWorkStartedOutsideRequest(LIMIT_MS)).resolves.toBe(true);
  });

  it("does not wait for work after another error of after()", async () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    mocks.after.mockImplementation(() => {
      throw new Error("after_is_broken");
    });
    finishAfterResponse(openWork().promise);
    vi.useFakeTimers();

    await expect(waitForWorkStartedOutsideRequest(LIMIT_MS)).resolves.toBe(true);
    logged.mockRestore();
  });
});

describe("a service that asks for a search update", () => {
  it("hands each update to after()", async () => {
    mocks.enqueueCompetitionSearchSync.mockImplementation(
      async ({ competitionId }) => competitionId,
    );

    enqueueSearchSyncForCompetitions(["competition-a", "competition-b"]);

    await expect(Promise.all(handedOverWork())).resolves.toEqual([
      "competition-a",
      "competition-b",
    ]);
  });

  it("goes on to the next update after an error of after()", () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    mocks.enqueueCompetitionSearchSync.mockResolvedValue(undefined);
    mocks.after.mockImplementation(() => {
      throw new Error("after_is_broken");
    });

    enqueueSearchSyncForCompetitions(["competition-a", "competition-b"]);

    expect(
      mocks.enqueueCompetitionSearchSync.mock.calls.map(([input]) => input.competitionId),
    ).toEqual(["competition-a", "competition-b"]);
    logged.mockRestore();
  });
});

describe.skipIf(skipWithoutDatabase)("a service that sends a notice", () => {
  it("hands the notice of each member of a submitted team to after()", async () =>
    inRollback(async (tx) => {
      mocks.enqueueRegistrationConfirmed.mockImplementation(async ({ studentId }) => studentId);
      const competition = await seedTeamCompetition(tx, "handover", {
        minTeamSize: 2,
        maxTeamSize: 2,
      });
      const captain = await seedPerson(tx, "handover");
      const member = await seedPerson(tx, "handover");
      const teamId = await seedTeam(tx, competition, captain, [member]);

      await submitTeamRegistration(captain.id, competition.competitionId, teamId, tx);

      const sentTo = await Promise.all(handedOverWork());
      expect(sentTo.sort()).toEqual([captain.id, member.id].sort());
      const [team] = await tx
        .select({ status: schema.teams.status })
        .from(schema.teams)
        .where(eq(schema.teams.id, teamId));
      expect(team?.status).toBe("submitted");
    }));
});
