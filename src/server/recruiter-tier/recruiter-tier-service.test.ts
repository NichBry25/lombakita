// @vitest-environment node

import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

const {
  mockGetDb,
  getRecruiterTierForAccount,
  mockSweepForAccount,
  mockEnqueueApproved,
  mockCloseOpenHostCheck,
  mockLiftRecord,
} = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
  getRecruiterTierForAccount: vi.fn(),
  mockSweepForAccount: vi.fn().mockResolvedValue(undefined),
  mockEnqueueApproved: vi.fn().mockResolvedValue(undefined),
  mockCloseOpenHostCheck: vi.fn().mockResolvedValue("check_9"),
  mockLiftRecord: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/auth/recruiter-tier", async () => {
  const actual = await vi.importActual<typeof import("@/server/auth/recruiter-tier")>(
    "@/server/auth/recruiter-tier",
  );
  return { ...actual, getRecruiterTierForAccount };
});
// Isolate the tier service from the verification module; assert the orphan sweep wiring directly.
vi.mock("@/server/recruiter-verification/recruiter-verification-service", () => ({
  sweepOrphanedObjectsForAccount: mockSweepForAccount,
}));
vi.mock("@/server/async/enqueue", () => ({
  enqueueRecruiterVerificationApproved: mockEnqueueApproved,
}));
vi.mock("@/server/host-trust/host-check-decision-service", () => ({
  closeOpenHostCheckAsApproved: mockCloseOpenHostCheck,
}));
vi.mock("@/server/host-trust/removed-host-identity", () => ({
  liftRemovedHostRecord: mockLiftRecord,
}));

import {
  elevateRecruiterTier,
  ELEVATION_TARGET_TIER,
  parseElevationInput,
  RECRUITER_TIER_ELEVATED_EVENT,
  RecruiterTierElevationError,
} from "./recruiter-tier-service";

/** What the actor resolution reads back. `id` is the DATABASE's answer, not the caller's claim. */
type ActorRow = { id: string; role: string; suspendedAt: Date | null };

const RESOLVED_ACTOR: ActorRow = { id: "ops_1", role: "platform_ops", suspendedAt: null };

// `flippedRows` models what the conditional UPDATE matched: one row when this caller won the CAS,
// none when a concurrent request already moved the tier out from under it.
//
// `actorRows` models the row `resolvePlatformOpsActor` reads inside the transaction. It defaults to
// a live `platform_ops` account so a test that is not about the actor is not silently also a test of
// the actor guard; the guards themselves are asserted against real rows in
// `operator-actor-db.integration.test.ts`, which is where a hand-built object would prove nothing.
const buildUpdateDb = ({
  flippedRows = [{ id: "u1" }],
  actorRows = [RESOLVED_ACTOR],
  hostTrustRemovedAt = null,
}: {
  flippedRows?: { id: string }[];
  actorRows?: ActorRow[];
  hostTrustRemovedAt?: Date | null;
} = {}) => {
  // Every read inside the transaction comes through this chain: the actor resolution and the
  // address check, which are awaited, and the de-identified-account guard, which takes its row with
  // `.for("update")`. What `limit` returns is therefore both a promise and carries one.
  const selectChain = {
    from: vi.fn(),
    where: vi.fn(),
    limit: vi.fn().mockReturnValue({
      for: vi.fn().mockResolvedValue([{ status: "active" }]),
      then: (onFulfilled: (rows: ActorRow[]) => unknown) =>
        Promise.resolve(
          actorRows.map((row) => ({
            ...row,
            emailVerified: new Date("2026-01-01T00:00:00Z"),
            hostTrustRemovedAt,
          })),
        ).then(onFulfilled),
    }),
  };
  selectChain.from.mockReturnValue(selectChain);
  selectChain.where.mockReturnValue(selectChain);

  const updateChain = {
    set: vi.fn(),
    where: vi.fn(),
    returning: vi.fn().mockResolvedValue(flippedRows),
  };
  updateChain.set.mockReturnValue(updateChain);
  updateChain.where.mockReturnValue(updateChain);

  const insertChain = { values: vi.fn().mockResolvedValue(undefined) };
  const tx = {
    select: vi.fn().mockReturnValue(selectChain),
    update: vi.fn().mockReturnValue(updateChain),
    insert: vi.fn().mockReturnValue(insertChain),
  };

  const db = {
    transaction: vi.fn(async (run: (tx: unknown) => Promise<unknown>) => run(tx)),
    select: tx.select,
    update: tx.update,
    insert: tx.insert,
  };

  return { db, selectChain, updateChain, insertChain };
};

describe("ELEVATION_TARGET_TIER", () => {
  it("is 'elevated'", () => {
    expect(ELEVATION_TARGET_TIER).toBe("elevated");
  });
});

describe("parseElevationInput", () => {
  it("accepts { tier: 'elevated' }", () => {
    expect(parseElevationInput({ tier: "elevated" })).toEqual({ tier: "elevated" });
  });

  it("rejects { tier: 'minimal' } with tier_invalid_target", () => {
    expect(() => parseElevationInput({ tier: "minimal" })).toThrowError(
      RecruiterTierElevationError,
    );
    try {
      parseElevationInput({ tier: "minimal" });
    } catch (error) {
      expect((error as RecruiterTierElevationError).code).toBe("tier_invalid_target");
      expect((error as RecruiterTierElevationError).status).toBe(400);
    }
  });

  it("rejects unknown tier values", () => {
    expect(() => parseElevationInput({ tier: "verified" })).toThrowError(
      RecruiterTierElevationError,
    );
  });

  it("rejects { tier: 'unverified' }", () => {
    expect(() => parseElevationInput({ tier: "unverified" })).toThrowError(
      RecruiterTierElevationError,
    );
  });

  it("rejects non-object payload", () => {
    expect(() => parseElevationInput(null)).toThrowError(RecruiterTierElevationError);
    expect(() => parseElevationInput([])).toThrowError(RecruiterTierElevationError);
    expect(() => parseElevationInput("elevated")).toThrowError(RecruiterTierElevationError);
  });
});

describe("elevateRecruiterTier", () => {
  afterEach(() => vi.clearAllMocks());

  it("throws tier_account_not_found (404) when target account is missing", async () => {
    getRecruiterTierForAccount.mockResolvedValue(null);
    const { db } = buildUpdateDb();

    await expect(elevateRecruiterTier("ops_1", "ghost", db as never)).rejects.toMatchObject({
      code: "tier_account_not_found",
      status: 404,
    });
  });

  it("throws tier_target_not_recruiter_verified (422) for candidate-only target", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: false,
      recruiterVerificationTier: "unverified",
    });
    const { db } = buildUpdateDb();

    await expect(elevateRecruiterTier("ops_1", "u1", db as never)).rejects.toMatchObject({
      code: "tier_target_not_recruiter_verified",
      status: 422,
    });
  });

  it("returns changed=true and writes UPDATE on minimal → elevated", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: true,
      recruiterVerificationTier: "minimal",
    });
    const { db, selectChain, updateChain, insertChain } = buildUpdateDb();

    const result = await elevateRecruiterTier("ops_1", "u1", db as never);

    expect(result).toEqual({ accountId: "u1", tier: "elevated", changed: true });
    // The actor is read from the database inside the transaction, not taken from the argument.
    expect(selectChain.limit).toHaveBeenCalled();
    expect(updateChain.set).toHaveBeenCalled();
    // The manual elevation path runs the orphan sweep it would otherwise bypass.
    expect(mockSweepForAccount).toHaveBeenCalledWith("u1", db);
    expect(updateChain.set).toHaveBeenCalledWith({
      recruiterVerificationTier: "elevated",
      hostTrustRemovedAt: null,
      updatedAt: expect.anything(),
    });
    expect(mockCloseOpenHostCheck).toHaveBeenCalledWith(expect.anything(), "u1", "ops_1");
    // This path reaches the same end state as a review-queue approval, so it owes the same audit
    // row — otherwise a self-elevation via the API leaves no trace an operator would ever see.
    expect(insertChain.values).toHaveBeenCalledWith({
      actorUserId: "ops_1",
      targetUserId: "u1",
      createdAt: sql`clock_timestamp()`,
      eventType: RECRUITER_TIER_ELEVATED_EVENT,
      metadata: {
        from: "minimal",
        to: "elevated",
        clearedTrustRemoval: false,
        closedHostCheckId: "check_9",
      },
    });
    // Flip and audit row must land together or not at all.
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });

  it("records a cleared trust removal in the audit row of the raise", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: true,
      recruiterVerificationTier: "minimal",
    });
    const { db, insertChain } = buildUpdateDb({
      hostTrustRemovedAt: new Date("2026-11-01T00:00:00Z"),
    });

    await elevateRecruiterTier("ops_1", "u1", db as never);

    expect(insertChain.values).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: {
          from: "minimal",
          to: "elevated",
          clearedTrustRemoval: true,
          closedHostCheckId: "check_9",
        },
      }),
    );
  });

  it("sends nothing when the audit write fails after the tier changed", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: true,
      recruiterVerificationTier: "minimal",
    });
    const { db, insertChain } = buildUpdateDb();
    insertChain.values.mockRejectedValueOnce(new Error("audit down"));

    await expect(elevateRecruiterTier("ops_1", "u1", db as never)).rejects.toThrow("audit down");
    expect(mockEnqueueApproved).not.toHaveBeenCalled();
  });

  // LAUNCH-D72. The audit row must name the account the DATABASE answered with, not the string the
  // caller passed. The two differ here on purpose: a row that echoed the claim would be the exact
  // defect this change exists to close, and it would be indistinguishable from a correct row in
  // every test where the claim happens to be true.
  it("records the resolved actor's id, not the caller's claim", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: true,
      recruiterVerificationTier: "minimal",
    });
    const { db, insertChain } = buildUpdateDb({
      actorRows: [{ id: "ops_from_database", role: "platform_ops", suspendedAt: null }],
    });

    await elevateRecruiterTier("ops_claimed_by_caller", "u1", db as never);

    expect(insertChain.values).toHaveBeenCalledWith(
      expect.objectContaining({ actorUserId: "ops_from_database" }),
    );
  });

  it("writes no audit row and reports changed=false when the CAS loses a race", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: true,
      recruiterVerificationTier: "minimal",
    });
    // A concurrent request already moved the tier, so the conditional UPDATE matches nothing.
    const { db, insertChain } = buildUpdateDb({ flippedRows: [] });

    const result = await elevateRecruiterTier("ops_1", "u1", db as never);

    expect(result).toEqual({ accountId: "u1", tier: "elevated", changed: false });
    expect(insertChain.values).not.toHaveBeenCalled();
    expect(mockSweepForAccount).not.toHaveBeenCalled();
    expect(mockEnqueueApproved).not.toHaveBeenCalled();
  });

  it("returns changed=false and skips UPDATE when already elevated (idempotent)", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: true,
      recruiterVerificationTier: "elevated",
    });
    const { db, updateChain } = buildUpdateDb();

    const result = await elevateRecruiterTier("ops_1", "u1", db as never);

    expect(result).toEqual({ accountId: "u1", tier: "elevated", changed: false });
    expect(updateChain.set).not.toHaveBeenCalled();
    // No elevation happened, so no sweep runs on the idempotent fast-path.
    expect(mockSweepForAccount).not.toHaveBeenCalled();
    expect(mockCloseOpenHostCheck).not.toHaveBeenCalled();
  });

  it("notifies the host when the tier really changes", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: true,
      recruiterVerificationTier: "minimal",
    });
    const { db } = buildUpdateDb();

    await elevateRecruiterTier("ops_1", "u1", db as never);

    expect(mockEnqueueApproved).toHaveBeenCalledOnce();
    expect(mockEnqueueApproved).toHaveBeenCalledWith({ userId: "u1", epoch: expect.any(Number) });
  });

  it("sends nothing when the tier was already elevated", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: true,
      recruiterVerificationTier: "elevated",
    });
    const { db } = buildUpdateDb();

    await elevateRecruiterTier("ops_1", "u1", db as never);

    expect(mockEnqueueApproved).not.toHaveBeenCalled();
  });

  // Step 4.0c (4.0c-T1) — Concurrent platform-ops elevation requests on the same account.
  // The CAS WHERE clause in elevateRecruiterTier prevents both UPDATEs from landing — only one
  // matches the snapshot tier. The second call's snapshot read sees `elevated` and returns the
  // idempotent { changed: false } path. End state is always `elevated`; the second call is
  // never an error.
  it("handles concurrent elevation requests idempotently — end state always 'elevated' (4.0c-T1)", async () => {
    // Simulate the second call's snapshot read landing AFTER the first has committed: it
    // observes `elevated` instead of `minimal`, so it takes the idempotent fast-path.
    getRecruiterTierForAccount
      .mockResolvedValueOnce({
        recruiterVerified: true,
        recruiterVerificationTier: "minimal",
      })
      .mockResolvedValueOnce({
        recruiterVerified: true,
        recruiterVerificationTier: "elevated",
      });
    const { db, updateChain } = buildUpdateDb();

    const first = await elevateRecruiterTier("ops_1", "u1", db as never);
    const second = await elevateRecruiterTier("ops_2", "u1", db as never);

    expect(first).toEqual({ accountId: "u1", tier: "elevated", changed: true });
    expect(second).toEqual({ accountId: "u1", tier: "elevated", changed: false });
    // Only one UPDATE statement reached the DB layer across the two requests.
    expect(updateChain.set).toHaveBeenCalledTimes(1);
    expect(mockEnqueueApproved).toHaveBeenCalledTimes(1);
  });

  it("lifts the account's trust removal record after the raise moves the tier", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: true,
      recruiterVerificationTier: "minimal",
    });
    const { db, updateChain } = buildUpdateDb();

    const result = await elevateRecruiterTier("ops_1", "u1", db as never);

    expect(result).toEqual({ accountId: "u1", tier: "elevated", changed: true });
    expect(mockLiftRecord).toHaveBeenCalledExactlyOnceWith(expect.anything(), "u1");
    const liftOrder = mockLiftRecord.mock.invocationCallOrder[0] ?? 0;
    const updateOrder = updateChain.returning.mock.invocationCallOrder[0] ?? Infinity;
    expect(liftOrder).toBeGreaterThan(updateOrder);
  });

  it("lifts no record when the raise loses the race for the tier", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: true,
      recruiterVerificationTier: "minimal",
    });
    const { db } = buildUpdateDb({ flippedRows: [] });

    const result = await elevateRecruiterTier("ops_1", "u1", db as never);

    expect(result).toEqual({ accountId: "u1", tier: "elevated", changed: false });
    expect(mockLiftRecord).not.toHaveBeenCalled();
  });

  it("lifts no record when the account is already trusted", async () => {
    getRecruiterTierForAccount.mockResolvedValue({
      recruiterVerified: true,
      recruiterVerificationTier: "elevated",
    });
    const { db } = buildUpdateDb();

    const result = await elevateRecruiterTier("ops_1", "u1", db as never);

    expect(result).toEqual({ accountId: "u1", tier: "elevated", changed: false });
    expect(mockLiftRecord).not.toHaveBeenCalled();
  });
});
