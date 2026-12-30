// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const services = vi.hoisted(() => ({
  cancelTeamInvitation: vi.fn(async () => undefined),
}));

vi.mock("@/server/teams/team-service", () => services);

vi.mock("@/server/auth/session", () => ({
  requireSessionRole: async () => ({ user: { id: "user-captain", role: "candidate" } }),
}));

import { DELETE } from "./route";

const INVITATION_ID = "3f2b8c1a-5d4e-4f6a-9b7c-1e2d3c4b5a69";
const TOKEN_HASH = "a1".repeat(32);

const cancel = async (reference: string): Promise<Response> => {
  const request = new Request(
    `https://lombakita.test/api/v1/teams/team-1/invitations/${reference}`,
    { method: "DELETE", headers: { "X-Expected-User-Id": "user-captain" } },
  );
  return DELETE(request, { params: Promise.resolve({ teamId: "team-1", token: reference }) });
};

beforeEach(() => {
  services.cancelTeamInvitation.mockClear();
});

describe("what the cancel address of an invitation takes", () => {
  it("cancels by the id when the address holds a uuid", async () => {
    const response = await cancel(INVITATION_ID);

    expect(response.status).toBe(200);
    expect(services.cancelTeamInvitation).toHaveBeenCalledWith(
      "user-captain",
      "team-1",
      INVITATION_ID,
    );
  });

  it.each([
    ["a token hash", TOKEN_HASH],
    ["any other address", "seed-teaminv-1"],
  ])("refuses %s before a service is asked", async (_name, reference) => {
    const response = await cancel(reference);

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: "team_invite_not_found" } });
    expect(services.cancelTeamInvitation).not.toHaveBeenCalled();
  });
});
