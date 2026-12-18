// @vitest-environment node
//
// The owner's link to the saved QRIS. Class C: the gate precedes a service that opens no
// transaction, so "no link was signed" is a sufficient detector for both removal and move.
//
// The request names no key. The image is the one saved on the institution resolved from the slug.

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { PaymentInstructionsError } from "@/server/institutions/payment-instructions-service";

const {
  requireAuthenticatedSession,
  requireOwnerInstitutionBySlug,
  generateSavedQrisViewUrl,
  getDb,
} = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  requireOwnerInstitutionBySlug: vi.fn(),
  generateSavedQrisViewUrl: vi.fn(),
  getDb: vi.fn(() => ({}) as never),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/db/client", () => ({ getDb }));
vi.mock("@/server/institution-members/member-service", () => ({ requireOwnerInstitutionBySlug }));

vi.mock("@/server/institutions/payment-instructions-service", async () => {
  const actual = await vi.importActual<
    typeof import("@/server/institutions/payment-instructions-service")
  >("@/server/institutions/payment-instructions-service");
  return { ...actual, generateSavedQrisViewUrl };
});

import { GET } from "./route";

const OWNER = {
  user: { id: "owner_1", role: "recruiter", email: "o@example.test" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const context = { params: Promise.resolve({ institutionSlug: "seed-academy" }) };

const viewRequest = (query = ""): Request =>
  new Request(
    `http://localhost/api/v1/institutions/seed-academy/payment-instructions/qris-view-url${query}`,
  );

describe("GET …/payment-instructions/qris-view-url", () => {
  afterEach(() => vi.resetAllMocks());

  it("signs a link for the institution resolved from the slug, ignoring any key the caller sends", async () => {
    requireAuthenticatedSession.mockResolvedValue(OWNER);
    requireOwnerInstitutionBySlug.mockResolvedValue({ institutionId: "inst_a" });
    generateSavedQrisViewUrl.mockResolvedValue("https://r2.example/get");

    const response = await GET(
      viewRequest("?r2Key=payment-instructions/inst_b/steal&institutionId=inst_b"),
      context,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: "https://r2.example/get" });
    expect(requireOwnerInstitutionBySlug).toHaveBeenCalledWith(
      "owner_1",
      "seed-academy",
      expect.anything(),
    );
    expect(generateSavedQrisViewUrl.mock.calls[0]?.[0]).toBe("inst_a");
  });

  it("SIGNS NOTHING for a caller who does not own the institution", async () => {
    requireAuthenticatedSession.mockResolvedValue(OWNER);
    requireOwnerInstitutionBySlug.mockRejectedValue(
      new AccessError("forbidden", 403, "institution_owner access required"),
    );

    expect((await GET(viewRequest(), context)).status).toBe(403);
    expect(generateSavedQrisViewUrl).not.toHaveBeenCalled();
  });

  it("SIGNS NOTHING for an unauthenticated caller", async () => {
    requireAuthenticatedSession.mockRejectedValue(new AccessError("unauthenticated", 401, "no"));

    expect((await GET(viewRequest(), context)).status).toBe(401);
    expect(requireOwnerInstitutionBySlug).not.toHaveBeenCalled();
    expect(generateSavedQrisViewUrl).not.toHaveBeenCalled();
  });

  it("answers 404 when the institution has saved no QRIS", async () => {
    requireAuthenticatedSession.mockResolvedValue(OWNER);
    requireOwnerInstitutionBySlug.mockResolvedValue({ institutionId: "inst_a" });
    generateSavedQrisViewUrl.mockRejectedValue(
      new PaymentInstructionsError(
        "payment_instructions_qris_missing",
        "Institusi ini belum menyimpan QRIS",
        404,
      ),
    );

    const response = await GET(viewRequest(), context);
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(404);
    expect(body.error.code).toBe("payment_instructions_qris_missing");
  });
});
