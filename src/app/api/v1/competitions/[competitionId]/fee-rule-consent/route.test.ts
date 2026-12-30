// @vitest-environment node
//
// The route checks the session before it records anything, reads the id of the rule the banner
// showed, and passes it on. Whether that rule is still the one that waits is proven against a real
// database in organiser-fee-consent-db.integration.test.ts.

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { FeeRuleError } from "@/server/finance/fee-rule-service";

const { requireAuthenticatedSession, recordFeeRuleConsent } = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  recordFeeRuleConsent: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/finance/organiser-fee-consent", () => ({ recordFeeRuleConsent }));

import { POST } from "./route";

const SESSION = {
  user: { id: "user-7", role: "recruiter", email: "o@example.test" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const STALE_MESSAGE = "Biaya layanan baru saja berubah. Muat ulang halaman lalu periksa lagi.";

const context = { params: Promise.resolve({ competitionId: "comp_1" }) };

const consentRequest = (expectedUserId: string, body: Record<string, unknown>): Request =>
  new Request("http://localhost/api/v1/competitions/comp_1/fee-rule-consent", {
    method: "POST",
    headers: { "content-type": "application/json", "x-expected-user-id": expectedUserId },
    body: JSON.stringify(body),
  });

describe("POST …/competitions/[competitionId]/fee-rule-consent", () => {
  afterEach(() => vi.resetAllMocks());

  it("refuses a press from another account than the one the page was rendered for, before recording", async () => {
    requireAuthenticatedSession.mockResolvedValue(SESSION);

    const response = await POST(consentRequest("user-other", { feeRuleId: "rule_g" }), context);
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("session_user_mismatch");
    expect(recordFeeRuleConsent).not.toHaveBeenCalled();
  });

  it("records the consent to the rule the banner showed", async () => {
    requireAuthenticatedSession.mockResolvedValue(SESSION);
    recordFeeRuleConsent.mockResolvedValueOnce("consented");

    const created = await POST(consentRequest("user-7", { feeRuleId: "rule_g" }), context);

    expect(recordFeeRuleConsent).toHaveBeenCalledWith("user-7", "comp_1", "rule_g", null);
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ status: "consented" });

    recordFeeRuleConsent.mockResolvedValueOnce("already_consented");

    const repeated = await POST(consentRequest("user-7", { feeRuleId: "rule_g" }), context);

    expect(repeated.status).toBe(200);
    expect(await repeated.json()).toEqual({ status: "already_consented" });
  });

  it("reads a missing rule id as an empty one", async () => {
    requireAuthenticatedSession.mockResolvedValue(SESSION);
    recordFeeRuleConsent.mockResolvedValue("consented");

    await POST(consentRequest("user-7", {}), context);

    expect(recordFeeRuleConsent).toHaveBeenCalledWith("user-7", "comp_1", "", null);
  });

  it("passes on the language the banner was read in", async () => {
    requireAuthenticatedSession.mockResolvedValue(SESSION);
    recordFeeRuleConsent.mockResolvedValue("consented");

    await POST(consentRequest("user-7", { feeRuleId: "rule_g", shownLanguage: "en" }), context);

    expect(recordFeeRuleConsent).toHaveBeenCalledWith("user-7", "comp_1", "rule_g", "en");
  });

  it("records a consent whose language is no language as one without a language", async () => {
    requireAuthenticatedSession.mockResolvedValue(SESSION);
    recordFeeRuleConsent.mockResolvedValue("consented");

    const response = await POST(
      consentRequest("user-7", { feeRuleId: "rule_g", shownLanguage: "EN" }),
      context,
    );

    expect(recordFeeRuleConsent).toHaveBeenCalledWith("user-7", "comp_1", "rule_g", null);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ status: "consented" });
  });

  it("answers a stale press with 409 and its words", async () => {
    requireAuthenticatedSession.mockResolvedValue(SESSION);
    recordFeeRuleConsent.mockRejectedValue(
      new FeeRuleError("fee_rule_consent_stale", STALE_MESSAGE, 409),
    );

    const response = await POST(consentRequest("user-7", { feeRuleId: "rule_old" }), context);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: "fee_rule_consent_stale", message: STALE_MESSAGE },
    });
  });

  it("answers 403 for an account outside the institution", async () => {
    requireAuthenticatedSession.mockResolvedValue(SESSION);
    recordFeeRuleConsent.mockRejectedValue(new AccessError("forbidden", 403, "no"));

    const response = await POST(consentRequest("user-7", { feeRuleId: "rule_g" }), context);

    expect(response.status).toBe(403);
  });
});
