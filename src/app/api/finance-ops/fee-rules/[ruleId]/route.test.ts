// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireSessionRole, cancelFeeRule, enqueueFeeRuleChangeNotice, FeeRuleError } = vi.hoisted(
  () => {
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
      cancelFeeRule: vi.fn(),
      enqueueFeeRuleChangeNotice: vi.fn(),
      FeeRuleError,
    };
  },
);

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/finance/fee-rule-cancel", () => ({ cancelFeeRule }));
vi.mock("@/server/finance/fee-rule-service", () => ({ FeeRuleError }));
vi.mock("@/server/async/enqueue", () => ({ enqueueFeeRuleChangeNotice }));

import { DELETE } from "./route";

const OPERATOR = { user: { id: "ops-1", role: "finance_ops" } };

const callDelete = (ruleId: string): Promise<Response> =>
  DELETE(
    new Request(`http://localhost/api/finance-ops/fee-rules/${ruleId}`, { method: "DELETE" }),
    {
      params: Promise.resolve({ ruleId }),
    },
  );

beforeEach(() => {
  vi.clearAllMocks();
  requireSessionRole.mockResolvedValue(OPERATOR);
  enqueueFeeRuleChangeNotice.mockResolvedValue({});
});

describe("DELETE /api/finance-ops/fee-rules/[ruleId]", () => {
  it("refuses every role but finance_ops before cancelling", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("forbidden", 403, "no"));

    const response = await callDelete("rule_1");

    expect(requireSessionRole).toHaveBeenCalledWith(["finance_ops"]);
    expect(response.status).toBe(403);
    expect(cancelFeeRule).not.toHaveBeenCalled();
  });

  it("cancels and queues the notices it is given", async () => {
    cancelFeeRule.mockResolvedValue({
      rule: { id: "rule_1" },
      toldInstitutionIds: ["inst_a", "inst_b"],
      takeovers: [{ feeRuleId: "rule_s", institutionId: "inst_x" }],
    });

    const response = await callDelete("rule_1");

    expect(response.status).toBe(200);
    expect(cancelFeeRule).toHaveBeenCalledWith("ops-1", "rule_1");
    expect(enqueueFeeRuleChangeNotice).toHaveBeenCalledTimes(3);
    expect(enqueueFeeRuleChangeNotice).toHaveBeenCalledWith({
      feeRuleId: "rule_1",
      institutionId: "inst_a",
      kind: "cancelled",
    });
    expect(enqueueFeeRuleChangeNotice).toHaveBeenCalledWith({
      feeRuleId: "rule_1",
      institutionId: "inst_b",
      kind: "cancelled",
    });
    expect(enqueueFeeRuleChangeNotice).toHaveBeenCalledWith({
      feeRuleId: "rule_s",
      institutionId: "inst_x",
      kind: "scheduled",
    });
  });

  it("passes a refusal through with its code", async () => {
    cancelFeeRule.mockRejectedValue(
      new FeeRuleError(
        "fee_rule_cancel_too_late",
        "Aturan ini mulai berlaku kurang dari 1 jam lagi dan tidak bisa dibatalkan.",
        409,
      ),
    );

    const response = await callDelete("rule_1");
    const data = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(409);
    expect(data.error.code).toBe("fee_rule_cancel_too_late");
  });

  it("sends the named rule of a refusal beside its code and sentence", async () => {
    const details = {
      exposedRule: {
        scope: "global",
        terms: { basisPoints: 250 },
        effectiveFrom: "2027-03-26T03:00:00.000Z",
      },
    };
    const refusal = new FeeRuleError("fee_rule_cancel_exposes_rule", "Kalimat.", 409);
    cancelFeeRule.mockRejectedValue(Object.assign(refusal, { details }));

    const response = await callDelete("rule_1");

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: "fee_rule_cancel_exposes_rule", message: "Kalimat.", details },
    });
  });
});
