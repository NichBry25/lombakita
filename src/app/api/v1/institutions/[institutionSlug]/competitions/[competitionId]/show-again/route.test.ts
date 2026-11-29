// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionError } from "@/server/competitions/competition-core";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";

const { requireAuthenticatedSession, showCompetitionAgain, assertCompetitionInInstitution } =
  vi.hoisted(() => ({
    requireAuthenticatedSession: vi.fn(),
    showCompetitionAgain: vi.fn(),
    assertCompetitionInInstitution: vi.fn(),
  }));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/competitions/competition-service", () => ({ assertCompetitionInInstitution }));
vi.mock("@/server/competitions/competition-freeze-service", () => ({ showCompetitionAgain }));

import { POST } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/show-again/route";

const ownerSession = {
  user: { id: "owner_1", role: "recruiter", email: "owner@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeRequestWithExpectedUser = (expectedUserId: string) =>
  new Request("http://localhost", {
    method: "POST",
    headers: { [SESSION_USER_HEADER]: expectedUserId },
  });

const makeParams = (institutionSlug: string, competitionId: string) => ({
  params: Promise.resolve({ institutionSlug, competitionId }),
});

describe("POST /api/v1/institutions/[institutionSlug]/competitions/[competitionId]/show-again", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 200 and the service result when the header matches", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    showCompetitionAgain.mockResolvedValue({ competitionId: "comp_1" });

    const res = await POST(
      makeRequestWithExpectedUser("owner_1"),
      makeParams("  LK-Univ  ", "comp_1"),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ competitionId: "comp_1" });
    expect(assertCompetitionInInstitution).toHaveBeenCalledWith("lk-univ", "comp_1");
    expect(showCompetitionAgain).toHaveBeenCalledWith("owner_1", "comp_1");
  });

  it("refuses a press rendered for another account", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);

    const res = await POST(
      makeRequestWithExpectedUser("someone_else"),
      makeParams("lk-univ", "comp_1"),
    );

    expect(showCompetitionAgain).not.toHaveBeenCalled();
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("session_user_mismatch");
  });

  it("returns 404 for a competition of another workspace", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);
    assertCompetitionInInstitution.mockRejectedValue(
      new CompetitionError("competition_not_found", 404, "Competition not found"),
    );

    const res = await POST(makeRequestWithExpectedUser("owner_1"), makeParams("lk-univ", "comp_9"));

    expect(showCompetitionAgain).not.toHaveBeenCalled();
    expect(res.status).toBe(404);
  });

  it("passes the service's refusal through", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    showCompetitionAgain.mockRejectedValue(
      new CompetitionError(
        "competition_dates_still_passed",
        422,
        "The registration close has passed. Move it later before showing the competition again",
      ),
    );

    const res = await POST(makeRequestWithExpectedUser("owner_1"), makeParams("lk-univ", "comp_1"));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("competition_dates_still_passed");
  });

  it("returns 403 for an account without owner or staff access", async () => {
    requireAuthenticatedSession.mockResolvedValue(ownerSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    showCompetitionAgain.mockRejectedValue(new AccessError("forbidden", 403, "Access denied"));

    const res = await POST(makeRequestWithExpectedUser("owner_1"), makeParams("lk-univ", "comp_1"));

    expect(res.status).toBe(403);
  });

  it("returns 401 when signed out", async () => {
    requireAuthenticatedSession.mockRejectedValue(
      new AccessError("unauthenticated", 401, "Authentication required"),
    );

    const res = await POST(makeRequestWithExpectedUser("owner_1"), makeParams("lk-univ", "comp_1"));

    expect(showCompetitionAgain).not.toHaveBeenCalled();
    expect(res.status).toBe(401);
  });
});
