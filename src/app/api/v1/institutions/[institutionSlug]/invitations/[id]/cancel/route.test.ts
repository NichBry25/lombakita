// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const { requireAuthenticatedSession, cancelInvitation } = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  cancelInvitation: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/institution-invitations/invitation-service", () => ({ cancelInvitation }));

import { PATCH } from "@/app/api/v1/institutions/[institutionSlug]/invitations/[id]/cancel/route";

const ownerSession = {
  user: { id: "actor_1", role: "recruiter", email: "owner@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const cancelFor = (expectedUserId: string) =>
  PATCH(
    new Request("http://localhost", {
      method: "PATCH",
      headers: { "x-expected-user-id": expectedUserId },
    }),
    { params: Promise.resolve({ institutionSlug: "test-org", id: "inv_1" }) },
  );

describe("PATCH /api/v1/institutions/[institutionSlug]/invitations/[id]/cancel", () => {
  afterEach(() => vi.clearAllMocks());

  it("refuses a request sent for another account", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);

    const response = await cancelFor("actor_2");
    expect(cancelInvitation).not.toHaveBeenCalled();
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body.error.code).toBe("session_user_mismatch");
  });

  it("accepts a request sent for the signed-in account", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);
    cancelInvitation.mockResolvedValue(undefined);

    await cancelFor("actor_1");

    expect(cancelInvitation).toHaveBeenCalledOnce();
  });
});
