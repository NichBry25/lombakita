// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.TZ = "America/New_York";
});

import { AccessError } from "@/server/auth/access-core";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";

const {
  requireSessionRole,
  createFeeRule,
  listFeeRules,
  enqueueFeeRuleChangeFanout,
  FeeRuleError,
} = vi.hoisted(() => {
  class FeeRuleError extends Error {
    constructor(
      public readonly code: string,
      message: string,
      public readonly status: number = 422,
    ) {
      super(message);
    }
  }
  return {
    requireSessionRole: vi.fn(),
    createFeeRule: vi.fn(),
    listFeeRules: vi.fn(),
    enqueueFeeRuleChangeFanout: vi.fn(),
    FeeRuleError,
  };
});

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/finance/fee-rule-service", () => ({ createFeeRule, listFeeRules, FeeRuleError }));
vi.mock("@/server/async/enqueue", () => ({ enqueueFeeRuleChangeFanout }));

import { GET, POST } from "./route";

const OPERATOR = { user: { id: "ops-1", role: "finance_ops" } };

const postBody = (body: Record<string, unknown>): Request =>
  new Request("http://localhost/api/finance-ops/fee-rules", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const validBody = {
  institutionId: null,
  currency: "IDR",
  basisPoints: 250,
  flatAmount: 0,
  minimumFeeAmount: null,
  maximumFeeAmount: null,
  effectiveFrom: "2026-09-01T00:00",
  effectiveTo: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  requireSessionRole.mockResolvedValue(OPERATOR);
  enqueueFeeRuleChangeFanout.mockResolvedValue({});
});

describe("GET /api/finance-ops/fee-rules", () => {
  it("gates on the finance_ops role, which is where the MFA challenge is applied", async () => {
    listFeeRules.mockResolvedValue([]);

    await GET();

    expect(requireSessionRole).toHaveBeenCalledWith(["finance_ops"]);
  });

  it("refuses a caller the role gate rejects", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("forbidden", 403, "nope"));

    expect((await GET()).status).toBe(403);
    expect(listFeeRules).not.toHaveBeenCalled();
  });

  it("surfaces the MFA challenge rather than listing rules", async () => {
    // The gate is shared, so this asserts the surface does not swallow the 403 into a generic error
    // and leave an unchallenged operator looking at platform pricing.
    requireSessionRole.mockRejectedValue(
      new AccessError("mfa_challenge_required", 403, "challenge required"),
    );

    const response = await GET();

    expect(response.status).toBe(403);
    expect(listFeeRules).not.toHaveBeenCalled();
  });
});

describe("POST /api/finance-ops/fee-rules", () => {
  it("gates the write on the finance_ops role", async () => {
    createFeeRule.mockResolvedValue({ id: "rule-1" });

    const response = await POST(postBody(validBody));

    expect(response.status).toBe(201);
    expect(requireSessionRole).toHaveBeenCalledWith(["finance_ops"]);
  });

  it("records a rule and attributes it to the calling operator", async () => {
    createFeeRule.mockResolvedValue({ id: "rule-1" });

    const response = await POST(postBody(validBody));

    expect(response.status).toBe(201);
    expect(createFeeRule).toHaveBeenCalledWith(
      "ops-1",
      expect.objectContaining({ basisPoints: 250 }),
    );
  });

  it("does not write when the role gate rejects", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("forbidden", 403, "nope"));

    expect((await POST(postBody(validBody))).status).toBe(403);
    expect(createFeeRule).not.toHaveBeenCalled();
  });

  it("sends the earliest start of a refusal beside its code and sentence", async () => {
    const details = { earliestStart: "2027-01-03T08:00:00.000Z" };
    const refusal = new FeeRuleError("fee_rule_start_too_early", "Kalimat.");
    createFeeRule.mockRejectedValue(Object.assign(refusal, { details }));

    const response = await POST(postBody(validBody));

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: { code: "fee_rule_start_too_early", message: "Kalimat.", details },
    });
  });

  it("passes a full-gross clamp refusal through with its code", async () => {
    createFeeRule.mockRejectedValue(
      new FeeRuleError("fee_rule_takes_entire_payment", "takes everything"),
    );

    const response = await POST(postBody({ ...validBody, basisPoints: 10_000 }));
    const data = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(422);
    expect(data.error.code).toBe("fee_rule_takes_entire_payment");
  });

  it("refuses a negative or fractional rate before reaching the service", async () => {
    for (const basisPoints of [-1, 12.5]) {
      const response = await POST(postBody({ ...validBody, basisPoints }));

      expect(response.status).toBe(422);
    }

    expect(createFeeRule).not.toHaveBeenCalled();
  });

  it("refuses a missing or unparseable effective date", async () => {
    expect((await POST(postBody({ ...validBody, effectiveFrom: "" }))).status).toBe(422);
    expect((await POST(postBody({ ...validBody, effectiveFrom: "not a date" }))).status).toBe(422);
    expect(createFeeRule).not.toHaveBeenCalled();
  });

  it("runs in a zone that is not WIB", () => {
    expect(new Date("2027-01-03T15:00").toISOString()).toBe("2027-01-03T20:00:00.000Z");
  });

  it("reads the start as a WIB wall clock whatever the server's zone", async () => {
    createFeeRule.mockResolvedValue({ id: "rule-1" });

    await POST(postBody({ ...validBody, effectiveFrom: "2027-01-03T15:00" }));

    expect(createFeeRule).toHaveBeenCalledWith(
      "ops-1",
      expect.objectContaining({ effectiveFrom: new Date("2027-01-03T08:00:00.000Z") }),
    );
  });

  it("refuses a start that is not a WIB date and time to the minute, before reaching the service", async () => {
    const refusedStarts = [
      "2027-01-03",
      "2027-01-03T00:00:00.000Z",
      "2027-01-03T15:00:00",
      "2027-01-03T15:00Z",
      "2027-01-03T15:00+07:00",
      "2027-02-30T15:00",
      "2027-01-03T24:00",
      "2027-01-03 15:00",
      1798959600000,
    ];

    for (const effectiveFrom of refusedStarts) {
      const response = await POST(postBody({ ...validBody, effectiveFrom }));
      const data = (await response.json()) as { error: { code: string } };

      expect(response.status).toBe(422);
      expect(data.error.code).toBe("fee_rule_effective_window_invalid");
    }

    expect(createFeeRule).not.toHaveBeenCalled();
  });

  it("queues the change notice after the rule is recorded", async () => {
    createFeeRule.mockResolvedValue({ id: "rule-1" });

    await POST(postBody(validBody));

    expect(enqueueFeeRuleChangeFanout).toHaveBeenCalledTimes(1);
    expect(enqueueFeeRuleChangeFanout).toHaveBeenCalledWith({ feeRuleId: "rule-1" });
  });

  it("answers 201 when the notice cannot be queued", async () => {
    createFeeRule.mockResolvedValue({ id: "rule-1" });
    enqueueFeeRuleChangeFanout.mockRejectedValue(new Error("redis is down"));

    const response = await POST(postBody(validBody));

    expect(response.status).toBe(201);
  });

  it("treats a blank optional bound as absent rather than as zero", async () => {
    // "No maximum" and "a maximum of nothing" are different rules; coercing the first into the
    // second would cap every fee at zero and silently make the platform's rate irrelevant.
    createFeeRule.mockResolvedValue({ id: "rule-1" });

    await POST(postBody({ ...validBody, maximumFeeAmount: "", minimumFeeAmount: null }));

    expect(createFeeRule).toHaveBeenCalledWith(
      "ops-1",
      expect.objectContaining({ maximumFeeAmount: null, minimumFeeAmount: null }),
    );
  });

  it("normalises a lowercase currency rather than rejecting it", async () => {
    createFeeRule.mockResolvedValue({ id: "rule-1" });

    await POST(postBody({ ...validBody, currency: "idr" }));

    expect(createFeeRule).toHaveBeenCalledWith(
      "ops-1",
      expect.objectContaining({ currency: "IDR" }),
    );
  });
});

describe("database actor refusals", () => {
  it.each([
    "operator_actor_not_found",
    "operator_actor_not_platform_ops",
    "operator_actor_suspended",
    "operator_actor_is_target",
    "operator_actor_conflicted",
  ] as const)("returns 403 JSON for %s", async (code) => {
    createFeeRule.mockRejectedValueOnce(new OperatorActorError(code, 403, "actor refused"));
    const response = await POST(postBody(validBody));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: { code, message: "actor refused" } });
  });
});
