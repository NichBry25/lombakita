// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SELF_SERVICE_ROLES } from "@/lib/access/roles";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import { TeamError } from "@/server/teams/team-core";

const { requireSessionRole, requireAuthenticatedSession, acceptTeamInvitationForUser } = vi.hoisted(
  () => ({
    requireSessionRole: vi.fn(),
    requireAuthenticatedSession: vi.fn(),
    acceptTeamInvitationForUser: vi.fn(),
  }),
);

vi.mock("@/server/auth/session", () => ({ requireSessionRole, requireAuthenticatedSession }));
vi.mock("@/server/teams/team-service", () => ({ acceptTeamInvitationForUser }));

import { POST } from "./route";

const makeSession = (role: string, verifiedRoles: string[]): AuthenticatedSession =>
  ({
    user: { id: `${role}_1`, role, verifiedRoles, email: `${role}@example.com` },
  }) as unknown as AuthenticatedSession;

// The guards are mocked, but the role decision is not: requireSessionRole runs the production
// assertSessionRole against the session under test, so a route that asks for the wrong roles gets
// the real refusal. requireAuthenticatedSession admits any signed-in account, as the real one does.
const signInAs = (session: AuthenticatedSession) => {
  requireAuthenticatedSession.mockResolvedValue(session);
  requireSessionRole.mockImplementation(async (roles: Parameters<typeof assertSessionRole>[1]) =>
    assertSessionRole(session, roles),
  );
};

const makeContext = () => ({ params: Promise.resolve({ invitationId: "inv_1" }) });
const makeRequest = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/v1/me/invitations/team/inv_1/accept", {
    method: "POST",
    headers,
  });

beforeEach(() => {
  acceptTeamInvitationForUser.mockResolvedValue({ teamId: "team_1", isRegistered: false });
});
afterEach(() => vi.clearAllMocks());

describe("POST /api/v1/me/invitations/team/[invitationId]/accept", () => {
  it("gates on the self-service roles", async () => {
    signInAs(makeSession("candidate", ["candidate"]));
    await POST(makeRequest(), makeContext());
    expect(requireSessionRole).toHaveBeenCalledWith(SELF_SERVICE_ROLES);
  });

  // An operator account may also hold a verified self-service role; the route gates on the account's
  // own role, so none of these shapes may open the accept path.
  it.each(
    ["platform_ops", "finance_ops"].flatMap((role) =>
      [[], ["candidate"], ["candidate", "recruiter"]].map((verifiedRoles) => ({
        role,
        verifiedRoles,
      })),
    ),
  )(
    "returns 403 for a $role session with verifiedRoles $verifiedRoles and never calls the accept service",
    async (account) => {
      signInAs(makeSession(account.role, account.verifiedRoles));
      const res = await POST(makeRequest(), makeContext());
      expect(res.status).toBe(403);
      expect(acceptTeamInvitationForUser).not.toHaveBeenCalled();
    },
  );

  it.each([
    { role: "candidate", verifiedRoles: ["candidate"] },
    { role: "recruiter", verifiedRoles: ["recruiter"] },
  ])("lets a $role session reach the accept service", async (account) => {
    signInAs(makeSession(account.role, account.verifiedRoles));
    const res = await POST(makeRequest(), makeContext());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: true, teamId: "team_1", isRegistered: false });
    expect(acceptTeamInvitationForUser).toHaveBeenCalledWith("inv_1", `${account.role}_1`);
  });

  it.each([true, false])("hands over isRegistered %s from the accept service", async (value) => {
    signInAs(makeSession("candidate", ["candidate"]));
    acceptTeamInvitationForUser.mockResolvedValue({ teamId: "team_1", isRegistered: value });

    const res = await POST(makeRequest(), makeContext());

    expect(await res.json()).toEqual({ accepted: true, teamId: "team_1", isRegistered: value });
  });

  it("returns 409 and never calls the service when the session changed since render", async () => {
    signInAs(makeSession("candidate", ["candidate"]));
    const res = await POST(makeRequest({ "x-expected-user-id": "someone-else" }), makeContext());
    expect(res.status).toBe(409);
    expect(acceptTeamInvitationForUser).not.toHaveBeenCalled();
  });

  it("maps the service's team error to its status", async () => {
    signInAs(makeSession("candidate", ["candidate"]));
    acceptTeamInvitationForUser.mockRejectedValue(new TeamError("team_at_capacity", "full"));
    const res = await POST(makeRequest(), makeContext());
    expect(res.status).toBe(422);
  });

  it("answers 403 institution_suspended with the copy when the workspace is suspended", async () => {
    signInAs(makeSession("candidate", ["candidate"]));
    acceptTeamInvitationForUser.mockRejectedValue(
      new TeamError(
        "institution_suspended",
        "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
      ),
    );
    const res = await POST(makeRequest(), makeContext());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: {
        code: "institution_suspended",
        message:
          "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
        details: {},
      },
    });
  });
});
