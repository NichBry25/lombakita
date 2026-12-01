// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionError } from "@/server/competitions/competition-core";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";

const { requireAuthenticatedSession, withdrawHostCheck, assertCompetitionInInstitution } =
  vi.hoisted(() => ({
    requireAuthenticatedSession: vi.fn(),
    withdrawHostCheck: vi.fn(),
    assertCompetitionInInstitution: vi.fn(),
  }));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/competitions/competition-service", () => ({ assertCompetitionInInstitution }));
vi.mock("@/server/host-trust/host-check-service", () => ({ withdrawHostCheck }));

import { DELETE } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/host-check/route";

const hostSession = {
  user: { id: "host_1", role: "recruiter", email: "host@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeRequest = (expectedUserId?: string) =>
  new Request("http://localhost", {
    method: "DELETE",
    headers:
      expectedUserId === undefined
        ? { "content-type": "application/json" }
        : { "content-type": "application/json", [SESSION_USER_HEADER]: expectedUserId },
  });

const makeParams = (institutionSlug: string, competitionId: string) => ({
  params: Promise.resolve({ institutionSlug, competitionId }),
});

describe("DELETE /api/v1/institutions/[institutionSlug]/competitions/[competitionId]/host-check", () => {
  afterEach(() => vi.clearAllMocks());

  it("withdraws the check of the calling account and answers 200", async () => {
    requireAuthenticatedSession.mockResolvedValue(hostSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    withdrawHostCheck.mockResolvedValue(undefined);

    const response = await DELETE(makeRequest(), makeParams("  LK-Univ  ", "comp_1"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ withdrawn: true });
    expect(assertCompetitionInInstitution).toHaveBeenCalledWith("lk-univ", "comp_1");
    expect(withdrawHostCheck).toHaveBeenCalledWith("host_1", "comp_1");
  });

  it("returns 409 when the check is not pending any more", async () => {
    requireAuthenticatedSession.mockResolvedValue(hostSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    withdrawHostCheck.mockRejectedValue(
      new CompetitionError("host_check_not_pending", 409, "Permintaan sudah ditutup."),
    );

    const response = await DELETE(makeRequest(), makeParams("lk-univ", "comp_1"));

    const body = (await response.json()) as { error: { code: string } };
    expect(response.status).toBe(409);
    expect(body.error.code).toBe("host_check_not_pending");
  });

  it("returns 404 when the competition does not belong to the institution slug", async () => {
    requireAuthenticatedSession.mockResolvedValue(hostSession);
    assertCompetitionInInstitution.mockRejectedValue(
      new CompetitionError("competition_not_found", 404, "Competition not found"),
    );

    const response = await DELETE(makeRequest(), makeParams("other-univ", "comp_1"));

    expect(response.status).toBe(404);
    expect(withdrawHostCheck).not.toHaveBeenCalled();
  });

  it("returns 403 for an account that does not run the institution", async () => {
    requireAuthenticatedSession.mockResolvedValue(hostSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    withdrawHostCheck.mockRejectedValue(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );

    const response = await DELETE(makeRequest(), makeParams("lk-univ", "comp_1"));

    expect(response.status).toBe(403);
  });

  it("returns 401 when unauthenticated", async () => {
    requireAuthenticatedSession.mockRejectedValue(
      new AccessError("unauthenticated", 401, "Authentication required"),
    );

    const response = await DELETE(makeRequest(), makeParams("lk-univ", "comp_1"));

    expect(response.status).toBe(401);
    expect(assertCompetitionInInstitution).not.toHaveBeenCalled();
    expect(withdrawHostCheck).not.toHaveBeenCalled();
  });

  it("returns 409 and never reaches the withdraw when the expected user is another account", async () => {
    requireAuthenticatedSession.mockResolvedValue(hostSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    withdrawHostCheck.mockResolvedValue(undefined);

    const response = await DELETE(makeRequest("someone_else"), makeParams("lk-univ", "comp_1"));

    const body = (await response.json()) as { error: { code: string } };
    expect(response.status).toBe(409);
    expect(body.error.code).toBe("session_user_mismatch");
    expect(withdrawHostCheck).not.toHaveBeenCalled();
  });
});
