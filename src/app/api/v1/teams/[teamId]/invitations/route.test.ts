// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { TeamError } from "@/server/teams/team-core";

const { requireSessionRole, inviteTeamMember, checkFixedWindowLimit } = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  inviteTeamMember: vi.fn(),
  checkFixedWindowLimit: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/teams/team-service", () => ({ inviteTeamMember }));
// The real counter, which opens when Redis is unset, unless a test stages a spent budget.
vi.mock("@/server/redis/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/redis/rate-limit")>();
  checkFixedWindowLimit.mockImplementation(actual.checkFixedWindowLimit);
  return { ...actual, checkFixedWindowLimit };
});

import { POST } from "./route";

const candidateSession = {
  user: { id: "cand_captain", role: "candidate", email: "c@example.com" },
};
const makeContext = () => ({ params: Promise.resolve({ teamId: "team_1" }) });
const makeJsonRequest = (body: unknown) =>
  new Request("http://localhost/api/v1/teams/team_1/invitations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("POST /api/v1/teams/[teamId]/invitations", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 201 with the invitation on success", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    inviteTeamMember.mockResolvedValue({
      id: "inv_1",
      invitedEmail: "i@example.com",
      expiresAt: new Date(),
    });
    const res = await POST(makeJsonRequest({ invitedIdentifier: "i@example.com" }), makeContext());
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.invitation.id).toBe("inv_1");
  });

  it("returns 422 with team_at_capacity when full", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    inviteTeamMember.mockRejectedValue(new TeamError("team_at_capacity", "full"));
    const res = await POST(makeJsonRequest({ invitedIdentifier: "i@example.com" }), makeContext());
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("team_at_capacity");
  });

  it("returns 403 with team_not_captain when caller is not captain", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    inviteTeamMember.mockRejectedValue(new TeamError("team_not_captain", "not captain"));
    const res = await POST(makeJsonRequest({ invitedIdentifier: "i@example.com" }), makeContext());
    expect(res.status).toBe(403);
  });
});

describe("the budget of POST /api/v1/teams/[teamId]/invitations", () => {
  afterEach(() => vi.clearAllMocks());

  const invite = () => POST(makeJsonRequest({ invitedIdentifier: "i@example.com" }), makeContext());

  it("refuses a spent budget with 429 and calls no service", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    checkFixedWindowLimit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 120 });

    const res = await invite();

    expect(inviteTeamMember).not.toHaveBeenCalled();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("120");
    const body = await res.json();
    expect(body.error).toEqual({
      code: "rate_limited",
      message: "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
    });
  });

  it("counts 30 requests in 10 minutes per account, in a budget of its own", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    inviteTeamMember.mockResolvedValue({ id: "inv_1", expiresAt: new Date() });

    await invite();

    expect(checkFixedWindowLimit.mock.calls).toEqual([
      [{ key: "rl:team-invitation:cand_captain", limit: 30, windowSeconds: 600 }],
    ]);
  });

  it("counts nothing for a request of another account than the signed-in one", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const request = makeJsonRequest({ invitedIdentifier: "i@example.com" });
    request.headers.set("x-expected-user-id", "another_account");

    const res = await POST(request, makeContext());

    expect(res.status).toBe(409);
    expect(checkFixedWindowLimit).not.toHaveBeenCalled();
  });
});
