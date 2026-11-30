// @vitest-environment node
//
// The topics endpoint checks the session in the route and hands the body to one service. What is
// proven here is the boundary: the session guard runs before the write, the body goes through
// untouched, and each family of refusal arrives as its own answer instead of a 500. The write of
// the list, its order and the removed-host guard are proven against a real database in
// host-trust-removal-db.integration.test.ts.

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionError } from "@/server/competitions/competition-core";
import { CompetitionTopicsInputError } from "@/server/competitions/competition-topics-core";

const {
  requireAuthenticatedSession,
  assertSessionMatchesExpectedUser,
  getCompetitionTopicsForEditor,
  setCompetitionTopicsForEditor,
} = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  assertSessionMatchesExpectedUser: vi.fn(),
  getCompetitionTopicsForEditor: vi.fn(),
  setCompetitionTopicsForEditor: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));

vi.mock("@/server/auth/access-core", async () => {
  const actual = await vi.importActual<typeof import("@/server/auth/access-core")>(
    "@/server/auth/access-core",
  );
  return { ...actual, assertSessionMatchesExpectedUser };
});

vi.mock("@/server/competitions/competition-topics-service", () => ({
  getCompetitionTopicsForEditor,
  setCompetitionTopicsForEditor,
}));

import { GET, PUT } from "./route";

const ORGANISER = {
  user: { id: "org_1", role: "recruiter", email: "o@example.test" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const context = { params: Promise.resolve({ competitionId: "comp_1" }) };

const putRequest = (body: unknown): Request =>
  new Request("http://localhost/api/v1/competitions/comp_1/topics", {
    method: "PUT",
    headers: { "content-type": "application/json", "x-expected-user-id": "org_1" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("GET …/competitions/[competitionId]/topics", () => {
  afterEach(() => vi.resetAllMocks());

  it("answers with the topics in the order the service returns them", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    getCompetitionTopicsForEditor.mockResolvedValue(["law", "essay"]);

    const response = await GET(
      new Request("http://localhost/api/v1/competitions/comp_1/topics"),
      context,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ topics: ["law", "essay"] });
    expect(getCompetitionTopicsForEditor).toHaveBeenCalledWith("org_1", "comp_1");
  });
});

describe("PUT …/competitions/[competitionId]/topics", () => {
  afterEach(() => vi.resetAllMocks());

  it("replaces the list and answers with the order the service stored", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionTopicsForEditor.mockResolvedValue(["law", "essay"]);

    const response = await PUT(putRequest({ topics: ["law", "essay"] }), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ topics: ["law", "essay"] });
    expect(setCompetitionTopicsForEditor).toHaveBeenCalledWith("org_1", "comp_1", {
      topics: ["law", "essay"],
    });
  });

  it("runs the session guard before it writes", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    assertSessionMatchesExpectedUser.mockImplementation(() => {
      throw new AccessError("session_user_mismatch", 409, "The session changed");
    });

    const response = await PUT(putRequest({ topics: ["law"] }), context);

    expect(response.status).toBe(409);
    expect(setCompetitionTopicsForEditor).not.toHaveBeenCalled();
  });

  it("keeps refusing a host whose trust staff removed, with the held-fields answer", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionTopicsForEditor.mockRejectedValue(
      new CompetitionError(
        "competition_public_edit_blocked_trust_removed",
        403,
        "A host whose trust staff removed cannot change what the public reads",
        { fields: ["topics"] },
      ),
    );

    const response = await PUT(putRequest({ topics: ["essay"] }), context);

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: "competition_public_edit_blocked_trust_removed",
        details: { fields: ["topics"] },
      },
    });
  });

  it.each([
    ["competition_topics_invalid"],
    ["competition_topics_invalid_value"],
    ["competition_topics_duplicate"],
    ["competition_topics_too_many"],
    ["competition_topics_required"],
  ] as const)("answers 400 with %s when the list is refused", async (code) => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);
    setCompetitionTopicsForEditor.mockRejectedValue(
      new CompetitionTopicsInputError(code, "refused", 400, { fields: ["topics"] }),
    );

    const response = await PUT(putRequest({ topics: ["law"] }), context);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code } });
  });

  it("answers 400 competition_topics_invalid for a body that is not JSON", async () => {
    requireAuthenticatedSession.mockResolvedValue(ORGANISER);

    const response = await PUT(putRequest("not json"), context);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "competition_topics_invalid" },
    });
    expect(setCompetitionTopicsForEditor).not.toHaveBeenCalled();
  });
});
