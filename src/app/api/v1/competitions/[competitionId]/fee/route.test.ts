// @vitest-environment node
//
// The PUT checks the session in the route and calls one service; every other gate of the PUT
// lives in that service and is proven against a real database. What is proven here for the PUT is
// the boundary, which is where this route already had a real defect. The GET tests pin its
// owner-or-staff check and its order.
//
// `setCompetitionFee` raises THREE error families across its six gates. A handler converting only
// CompetitionError sends the other two to `toAccessDeniedResponse`, which answers anything it does
// not recognise with HTTP 500 "Unexpected access-guard failure". The R12 refusal (an organiser who
// has not yet published bank details, the most likely legitimate refusal on this surface) arrived
// exactly that way until these tests were written.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionError } from "@/server/competitions/competition-core";
import { FeeRuleError } from "@/server/finance/fee-rule-service";
import { PaymentInstructionsError } from "@/server/institutions/payment-instructions-service";

const {
  requireAuthenticatedSession,
  assertSessionMatchesExpectedUser,
  setCompetitionFee,
  setCompetitionPaymentWindow,
  getDb,
  assertCompetitionAccess,
  loadCompetitionPricing,
  resolveFeeRule,
  listUpcomingFeeRules,
} = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  assertSessionMatchesExpectedUser: vi.fn(),
  setCompetitionFee: vi.fn(),
  setCompetitionPaymentWindow: vi.fn(),
  getDb: vi.fn(() => ({}) as never),
  assertCompetitionAccess: vi.fn(),
  loadCompetitionPricing: vi.fn(),
  resolveFeeRule: vi.fn(),
  listUpcomingFeeRules: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/db/client", () => ({ getDb }));
// The GET carries the time of the last edit of the payment window, read from the same database.
vi.mock("@/server/competitions/competition-part-edits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/competitions/competition-part-edits")>()),
  readPartEditedAt: vi.fn(async () => null),
}));

vi.mock("@/server/auth/access-core", async () => {
  const actual = await vi.importActual<typeof import("@/server/auth/access-core")>(
    "@/server/auth/access-core",
  );
  return { ...actual, assertSessionMatchesExpectedUser };
});

vi.mock("@/server/competitions/competition-fee-service", () => ({
  setCompetitionFee,
  setCompetitionPaymentWindow,
}));

vi.mock("@/server/competitions/competition-access", () => ({ assertCompetitionAccess }));

vi.mock("@/server/competitions/competition-service", async () => {
  const actual = await vi.importActual<typeof import("@/server/competitions/competition-service")>(
    "@/server/competitions/competition-service",
  );
  return { ...actual, loadCompetitionPricing };
});

vi.mock("@/server/finance/fee-rule-service", async () => {
  const actual = await vi.importActual<typeof import("@/server/finance/fee-rule-service")>(
    "@/server/finance/fee-rule-service",
  );
  return { ...actual, resolveFeeRule };
});

vi.mock("@/server/finance/organiser-fee-consent", () => ({ listUpcomingFeeRules }));

import { GET, PATCH, PUT } from "./route";

const ORGANISER = {
  user: { id: "org_1", role: "recruiter", email: "o@example.test" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const context = { params: Promise.resolve({ competitionId: "comp_1" }) };

const feeRequest = (body: Record<string, unknown>): Request =>
  new Request("http://localhost/api/v1/competitions/comp_1/fee", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const windowRequest = (body: Record<string, unknown>): Request =>
  new Request("http://localhost/api/v1/competitions/comp_1/fee", {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-expected-user-id": "org_1" },
    body: JSON.stringify(body),
  });

const PRICED = { feeAmount: 150_000, feeCurrency: "IDR", feeDisclosureAcknowledged: true };

const PRICING = { feeAmount: 150_000, feeCurrency: "IDR", paymentWindowDays: 3 };

const feeReadRequest = (): Request =>
  new Request("http://localhost/api/v1/competitions/comp_1/fee", { method: "GET" });

describe("GET …/competitions/[competitionId]/fee", () => {
  beforeEach(() => listUpcomingFeeRules.mockResolvedValue([]));
  afterEach(() => vi.resetAllMocks());

  it("answers institution staff with the pricing", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    assertCompetitionAccess.mockResolvedValue({ competition: { institutionId: "inst_1" } });
    loadCompetitionPricing.mockResolvedValue(PRICING);
    resolveFeeRule.mockResolvedValue(null);

    const response = await GET(feeReadRequest(), context);
    const body = (await response.json()) as { pricing: unknown };

    expect(response.status).toBe(200);
    expect(body.pricing).toEqual(PRICING);
    expect(assertCompetitionAccess).toHaveBeenCalledWith(
      ORGANISER.user.id,
      "comp_1",
      "member",
      expect.anything(),
    );
  });

  it("refuses a caller outside the institution before loading any pricing", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    assertCompetitionAccess.mockRejectedValue(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );

    const response = await GET(feeReadRequest(), context);
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(403);
    expect(body.error.code).toBe("forbidden");
    expect(assertCompetitionAccess).toHaveBeenCalledWith(
      ORGANISER.user.id,
      "comp_1",
      "member",
      expect.anything(),
    );
    expect(loadCompetitionPricing).not.toHaveBeenCalled();
    expect(resolveFeeRule).not.toHaveBeenCalled();
  });

  it("answers the owner with the pricing", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    assertCompetitionAccess.mockResolvedValue({ competition: { institutionId: "inst_1" } });
    loadCompetitionPricing.mockResolvedValue(PRICING);
    resolveFeeRule.mockResolvedValue(null);

    const response = await GET(feeReadRequest(), context);
    const body = (await response.json()) as { pricing: unknown; feeRule: unknown };

    expect(response.status).toBe(200);
    expect(body.pricing).toEqual(PRICING);
    expect(body.feeRule).toBeNull();
  });

  it("carries the id of the fee rule in force with its terms", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    assertCompetitionAccess.mockResolvedValue({ competition: { institutionId: "inst_1" } });
    loadCompetitionPricing.mockResolvedValue(PRICING);
    resolveFeeRule.mockResolvedValue({
      id: "rule_7",
      basisPoints: 250,
      flatAmount: 0,
      currency: "IDR",
      minimumFeeAmount: null,
      maximumFeeAmount: null,
    });

    const response = await GET(feeReadRequest(), context);
    const body = (await response.json()) as { feeRule: unknown };

    expect(body.feeRule).toEqual({
      id: "rule_7",
      basisPoints: 250,
      flatAmount: 0,
      currency: "IDR",
      minimumFeeAmount: null,
      maximumFeeAmount: null,
    });
  });

  it("carries the next fee rule that will apply, as information", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    assertCompetitionAccess.mockResolvedValue({ competition: { institutionId: "inst_1" } });
    loadCompetitionPricing.mockResolvedValue(PRICING);
    resolveFeeRule.mockResolvedValue(null);
    listUpcomingFeeRules.mockResolvedValue([
      {
        id: "rule_next",
        basisPoints: 250,
        flatAmount: 0,
        currency: "IDR",
        minimumFeeAmount: null,
        maximumFeeAmount: null,
        effectiveFrom: new Date("2027-01-02T17:00:00.000Z"),
      },
    ]);

    const withScheduledRule = await GET(feeReadRequest(), context);
    const bodyWithRule = (await withScheduledRule.json()) as { scheduledFeeRule: unknown };

    expect(bodyWithRule.scheduledFeeRule).toEqual({
      id: "rule_next",
      basisPoints: 250,
      flatAmount: 0,
      currency: "IDR",
      minimumFeeAmount: null,
      maximumFeeAmount: null,
      effectiveFrom: "2027-01-02T17:00:00.000Z",
    });

    listUpcomingFeeRules.mockResolvedValue([]);

    const withoutScheduledRule = await GET(feeReadRequest(), context);
    const bodyWithoutRule = (await withoutScheduledRule.json()) as { scheduledFeeRule: unknown };

    expect(bodyWithoutRule.scheduledFeeRule).toBeNull();
  });

  it("tells the form that a published competition's price is locked", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    assertCompetitionAccess.mockResolvedValue({
      competition: { institutionId: "inst_1", status: "published" },
    });
    loadCompetitionPricing.mockResolvedValue(PRICING);
    resolveFeeRule.mockResolvedValue(null);

    const response = await GET(feeReadRequest(), context);
    const body = (await response.json()) as { priceLocked: unknown };

    expect({ status: response.status, priceLocked: body.priceLocked }).toEqual({
      status: 200,
      priceLocked: true,
    });
  });

  it("tells the form that a draft's price is open", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    assertCompetitionAccess.mockResolvedValue({
      competition: { institutionId: "inst_1", status: "draft" },
    });
    loadCompetitionPricing.mockResolvedValue(PRICING);
    resolveFeeRule.mockResolvedValue(null);

    const response = await GET(feeReadRequest(), context);
    const body = (await response.json()) as { priceLocked: unknown };

    expect({ status: response.status, priceLocked: body.priceLocked }).toEqual({
      status: 200,
      priceLocked: false,
    });
  });
});

describe("PUT …/competitions/[competitionId]/fee", () => {
  afterEach(() => vi.resetAllMocks());

  it("passes the price and the acknowledgement through to the service", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionFee.mockResolvedValue(undefined);

    const response = await PUT(feeRequest({ ...PRICED, paymentWindowDays: 3 }), context);

    expect(response.status).toBe(200);
    expect(setCompetitionFee).toHaveBeenCalledWith(
      "org_1",
      "comp_1",
      {
        feeAmount: 150_000,
        feeCurrency: "IDR",
        paymentWindowDays: 3,
        feeDisclosureAcknowledged: true,
      },
      {},
    );
  });

  it("treats a TRUTHY non-boolean acknowledgement as absent", async () => {
    // This field is the platform's evidence of consent to a bill. A `1` or a "yes" from a
    // hand-rolled client must not become a recorded acknowledgement, so the check is `=== true`.
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionFee.mockResolvedValue(undefined);

    await PUT(feeRequest({ ...PRICED, feeDisclosureAcknowledged: "yes" }), context);

    expect(setCompetitionFee).toHaveBeenCalledWith(
      "org_1",
      "comp_1",
      expect.objectContaining({ feeDisclosureAcknowledged: false }),
      {},
    );
  });

  it("omits paymentWindowDays entirely when the client does not send one", async () => {
    // The service leaves the window unchanged when the key is absent. Sending a coerced 0 or NaN
    // instead would silently rewrite a deadline nobody edited.
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionFee.mockResolvedValue(undefined);

    await PUT(feeRequest(PRICED), context);

    const input = setCompetitionFee.mock.calls[0]![2] as Record<string, unknown>;
    expect("paymentWindowDays" in input).toBe(false);
  });

  it("surfaces the R12 precondition as a 422 in Indonesian, NOT a 500", async () => {
    // The defect these tests found. PaymentInstructionsError is not a CompetitionError, so before
    // the route converted it this refusal reached the organiser as
    // HTTP 500 "Unexpected access-guard failure": an English internal error for an ordinary,
    // recoverable, self-service state.
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionFee.mockRejectedValue(
      new PaymentInstructionsError(
        "payment_instructions_missing",
        "Institution has published no payment instructions",
      ),
    );

    const response = await PUT(feeRequest(PRICED), context);
    const body = (await response.json()) as { error: { code: string; message: string } };

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("payment_instructions_missing");
    expect(body.error.message).toContain("Pemilik institusi mengisinya di Pengaturan");
    expect(body.error.message).not.toContain("access-guard");
  });

  it("surfaces a missing fee rule as a 422 in Indonesian, NOT a 500", async () => {
    // Same family of defect. The service's own message is English because until this surface it
    // had no organiser-facing caller; it is translated at the boundary rather than in a service
    // shared with platform_ops tooling.
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionFee.mockRejectedValue(
      new FeeRuleError("fee_rule_not_in_force", "No platform fee rule is in force"),
    );

    const response = await PUT(feeRequest(PRICED), context);
    const body = (await response.json()) as { error: { message: string } };

    expect(response.status).toBe(422);
    expect(body.error.message).toContain("Tarif layanan Lombakita belum dikonfigurasi");
    expect(body.error.message).not.toMatch(/[Ff]ee rule/);
  });

  it("surfaces a blocked edit as the service's own competition error", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionFee.mockRejectedValue(
      new CompetitionError(
        "competition_fee_locked_after_publish",
        409,
        "Biaya pendaftaran tidak dapat diubah setelah lomba terbit.",
      ),
    );

    const response = await PUT(feeRequest(PRICED), context);

    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 409,
      body: {
        error: {
          code: "competition_fee_locked_after_publish",
          message: "Biaya pendaftaran tidak dapat diubah setelah lomba terbit.",
        },
      },
    });
  });

  it.each([
    ["no feeAmount", {}],
    ["a null feeAmount", { feeAmount: null, feeCurrency: null }],
    ["a feeAmount that is text", { feeAmount: "150000", feeCurrency: "IDR" }],
  ])("refuses %s and does not call the service", async (_, body) => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);

    const response = await PUT(feeRequest(body), context);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        code: "competition_invalid_value",
        message: "feeAmount must be a number",
        details: { fields: ["feeAmount"] },
      },
    });
    expect(setCompetitionFee).not.toHaveBeenCalled();
  });

  it("passes a feeAmount of 0, which means free", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionFee.mockResolvedValue(undefined);

    const response = await PUT(feeRequest({ feeAmount: 0, feeCurrency: null }), context);

    expect(response.status).toBe(200);
    expect(setCompetitionFee).toHaveBeenCalledWith(
      "org_1",
      "comp_1",
      expect.objectContaining({ feeAmount: 0 }),
      {},
    );
  });

  it("WRITES NOTHING for an unauthenticated caller", async () => {
    requireAuthenticatedSession.mockRejectedValue(new AccessError("unauthenticated", 401, "no"));

    expect((await PUT(feeRequest(PRICED), context)).status).toBe(401);
    expect(setCompetitionFee).not.toHaveBeenCalled();
  });

  it("WRITES NOTHING when the browser session flipped under the form", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    assertSessionMatchesExpectedUser.mockImplementation(() => {
      throw new AccessError("session_user_mismatch", 409, "session changed");
    });

    expect((await PUT(feeRequest(PRICED), context)).status).toBe(409);
    expect(setCompetitionFee).not.toHaveBeenCalled();
  });
});

describe("PATCH …/competitions/[competitionId]/fee", () => {
  afterEach(() => vi.resetAllMocks());

  it("passes only the payment window to the service", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionPaymentWindow.mockResolvedValue(undefined);

    const response = await PATCH(
      windowRequest({
        paymentWindowDays: 5,
        feeAmount: 1,
        feeCurrency: "USD",
        feeDisclosureAcknowledged: true,
      }),
      context,
    );

    expect(response.status).toBe(200);
    expect(setCompetitionPaymentWindow).toHaveBeenCalledTimes(1);
    expect(setCompetitionPaymentWindow).toHaveBeenCalledWith(
      "org_1",
      "comp_1",
      5,
      expect.anything(),
      undefined,
    );
    expect(setCompetitionFee).not.toHaveBeenCalled();
  });

  it("sends a window that is not a number to the service as NaN", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionPaymentWindow.mockResolvedValue(undefined);

    await PATCH(windowRequest({ paymentWindowDays: "5" }), context);

    expect(setCompetitionPaymentWindow).toHaveBeenCalledWith(
      "org_1",
      "comp_1",
      Number.NaN,
      expect.anything(),
      undefined,
    );
  });

  it("surfaces a fee that is not on as the service's own 409", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionPaymentWindow.mockRejectedValue(
      new CompetitionError(
        "competition_fee_not_enabled",
        409,
        "Biaya pendaftaran belum aktif. Aktifkan dulu biayanya di bagian biaya pendaftaran.",
      ),
    );

    const response = await PATCH(windowRequest({ paymentWindowDays: 5 }), context);
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("competition_fee_not_enabled");
  });

  it("WRITES NOTHING for an unauthenticated caller", async () => {
    requireAuthenticatedSession.mockRejectedValue(new AccessError("unauthenticated", 401, "no"));

    expect((await PATCH(windowRequest({ paymentWindowDays: 5 }), context)).status).toBe(401);
    expect(setCompetitionPaymentWindow).not.toHaveBeenCalled();
  });

  it("WRITES NOTHING when the browser session flipped under the form", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    assertSessionMatchesExpectedUser.mockImplementation(() => {
      throw new AccessError("session_user_mismatch", 409, "session changed");
    });

    expect((await PATCH(windowRequest({ paymentWindowDays: 5 }), context)).status).toBe(409);
    expect(setCompetitionPaymentWindow).not.toHaveBeenCalled();
  });
});
