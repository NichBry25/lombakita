// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { MemberError } from "@/server/institution-members/member-core";

const { requireAuthenticatedSession, removeMember } = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  removeMember: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/institution-members/member-service", () => ({ removeMember }));

import { DELETE } from "@/app/api/v1/institutions/[institutionSlug]/members/[membershipId]/route";

const ownerSession = {
  user: { id: "actor_1", role: "recruiter", email: "owner@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeParams = (institutionSlug: string, membershipId: string) => ({
  params: Promise.resolve({ institutionSlug, membershipId }),
});

describe("DELETE /api/v1/institutions/[institutionSlug]/members/[membershipId]", () => {
  afterEach(() => vi.clearAllMocks());

  it("removes member and returns 204", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);
    removeMember.mockResolvedValue(undefined);

    const response = await DELETE(
      new Request("http://localhost") as never,
      makeParams("test-org", "m2"),
    );

    expect(response.status).toBe(204);
    expect(removeMember).toHaveBeenCalledWith("actor_1", "test-org", "m2");
  });

  const removeFor = (expectedUserId: string) =>
    DELETE(
      new Request("http://localhost", {
        method: "DELETE",
        headers: { "x-expected-user-id": expectedUserId },
      }),
      makeParams("test-org", "m2"),
    );

  it("refuses a request sent for another account", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);

    const response = await removeFor("actor_2");
    expect(removeMember).not.toHaveBeenCalled();
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body.error.code).toBe("session_user_mismatch");
  });

  it("accepts a request sent for the signed-in account", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);
    removeMember.mockResolvedValue(undefined);

    await removeFor("actor_1");

    expect(removeMember).toHaveBeenCalledOnce();
  });

  it("returns 401 when unauthenticated", async () => {
    requireAuthenticatedSession.mockRejectedValue(
      new AccessError("unauthenticated", 401, "Authentication required"),
    );

    const response = await DELETE(
      new Request("http://localhost") as never,
      makeParams("test-org", "m2"),
    );
    expect(response.status).toBe(401);
  });

  it("returns 403 when caller is not institution owner or staff", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);
    removeMember.mockRejectedValue(
      new AccessError("forbidden", 403, "institution_owner or institution_staff access required"),
    );

    const response = await DELETE(
      new Request("http://localhost") as never,
      makeParams("other-org", "m2"),
    );
    expect(response.status).toBe(403);
  });

  it("returns 403 on self-removal attempt", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);
    removeMember.mockRejectedValue(
      new MemberError("member_self_action", 403, "Cannot remove yourself from the institution"),
    );

    const response = await DELETE(
      new Request("http://localhost") as never,
      makeParams("test-org", "m_self"),
    );
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body.error.code).toBe("member_self_action");
  });

  it("returns 403 when removing another owner", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);
    removeMember.mockRejectedValue(
      new MemberError("member_owner_protected", 403, "An owner is not removed by another"),
    );

    const response = await DELETE(
      new Request("http://localhost") as never,
      makeParams("test-org", "m1"),
    );
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body.error.code).toBe("member_owner_protected");
  });

  it("returns 404 when member not found", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);
    removeMember.mockRejectedValue(new MemberError("member_not_found", 404, "Member not found"));

    const response = await DELETE(
      new Request("http://localhost") as never,
      makeParams("test-org", "m_unknown"),
    );
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body.error.code).toBe("member_not_found");
  });
});
