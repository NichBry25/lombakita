// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({
  sweepExpiredPayments: vi.fn(),
  reopenExpiredTeams: vi.fn(),
  logInfo: vi.fn(),
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/finance/payment-expiry-service", () => ({
  sweepExpiredPayments: spies.sweepExpiredPayments,
}));
vi.mock("@/server/finance/expired-team-reopen-service", () => ({
  reopenExpiredTeams: spies.reopenExpiredTeams,
}));
vi.mock("@/lib/logger", () => ({ logger: { info: spies.logInfo } }));

import { processPaymentExpirySweepJob, type PaymentExpirySweepJob } from "./payment-expiry-sweep";

const job = { id: "job_sweep" } as unknown as PaymentExpirySweepJob;

beforeEach(() => {
  vi.resetAllMocks();
});

describe("the job of the expiry sweep", () => {
  it("reopens teams after the payments, also when a payment failed, and logs the count", async () => {
    spies.sweepExpiredPayments.mockResolvedValue({ examined: 2, expired: [], skipped: 1 });
    spies.reopenExpiredTeams.mockResolvedValue(3);

    await processPaymentExpirySweepJob(job);

    expect(spies.sweepExpiredPayments.mock.invocationCallOrder[0]!).toBeLessThan(
      spies.reopenExpiredTeams.mock.invocationCallOrder[0]!,
    );
    expect(spies.logInfo).toHaveBeenCalledWith(
      "payment.expiry.job_completed",
      expect.objectContaining({ skipped: 1, teamsReopened: 3 }),
    );
  });
});
