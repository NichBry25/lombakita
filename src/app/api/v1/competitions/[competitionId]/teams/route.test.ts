// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { TeamError } from "@/server/teams/team-core";

const { requireSessionRole, createTeam, getTeamForCompetitionAndCandidate, resolveTeamCategoryId } =
  vi.hoisted(() => ({
    requireSessionRole: vi.fn(),
    createTeam: vi.fn(),
    getTeamForCompetitionAndCandidate: vi.fn(),
    resolveTeamCategoryId: vi.fn(async () => "category_1"),
  }));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/teams/team-service", () => ({
  createTeam,
  getTeamForCompetitionAndCandidate,
  resolveTeamCategoryId,
}));

import { GET, POST } from "./route";

const candidateSession = {
  user: { id: "cand_1", role: "candidate", email: "c@example.com" },
};

const makeContext = () => ({ params: Promise.resolve({ competitionId: "comp_1" }) });

const makeJsonRequest = (body: unknown) =>
  new Request("http://localhost/api/v1/competitions/comp_1/teams", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("POST /api/v1/competitions/[competitionId]/teams", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 201 with the created team", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    createTeam.mockResolvedValue({ id: "team_1", name: "Tim Alfa" });
    const res = await POST(makeJsonRequest({ name: "Tim Alfa" }), makeContext());
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.team.id).toBe("team_1");
  });

  it("returns 401 when unauthenticated", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("unauthenticated", 401, ""));
    const res = await POST(makeJsonRequest({ name: "x" }), makeContext());
    expect(res.status).toBe(401);
    expect(createTeam).not.toHaveBeenCalled();
  });

  it("returns 403 when role is recruiter", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("forbidden", 403, ""));
    const res = await POST(makeJsonRequest({ name: "x" }), makeContext());
    expect(res.status).toBe(403);
  });

  it("forwards TeamError with the correct status", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    createTeam.mockRejectedValue(new TeamError("team_competition_mode_not_allowed", "Wrong mode"));
    const res = await POST(makeJsonRequest({ name: "x" }), makeContext());
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("team_competition_mode_not_allowed");
  });

  it("answers 403 institution_suspended with the copy when the workspace is suspended", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    createTeam.mockRejectedValue(
      new TeamError(
        "institution_suspended",
        "Penyelenggara kompetisi ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
      ),
    );
    const res = await POST(makeJsonRequest({ name: "Tim Uji" }), makeContext());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: {
        code: "institution_suspended",
        message:
          "Penyelenggara kompetisi ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
        details: {},
      },
    });
  });

  it("rejects non-JSON body with team_invalid_payload", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const req = new Request("http://localhost/api/v1/competitions/comp_1/teams", {
      method: "POST",
      body: "not-json",
    });
    const res = await POST(req, makeContext());
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("team_invalid_payload");
  });
});

describe("GET /api/v1/competitions/[competitionId]/teams", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns the candidate's current team snapshot or null", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    getTeamForCompetitionAndCandidate.mockResolvedValue(null);
    const res = await GET(
      new Request("http://localhost/api/v1/competitions/comp_1/teams"),
      makeContext(),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.team).toBeNull();
  });

  it("passes the cabang of the address to the resolver and the resolved cabang to the read", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    getTeamForCompetitionAndCandidate.mockResolvedValue(null);
    resolveTeamCategoryId.mockResolvedValueOnce("cat_2" as never);

    await GET(
      new Request("http://localhost/api/v1/competitions/comp_1/teams?categoryId=cat_2"),
      makeContext(),
    );

    expect(resolveTeamCategoryId).toHaveBeenCalledWith({}, "comp_1", "cat_2");
    expect(getTeamForCompetitionAndCandidate).toHaveBeenCalledWith("cand_1", "comp_1", {}, "cat_2");

    await GET(new Request("http://localhost/api/v1/competitions/comp_1/teams"), makeContext());

    expect(resolveTeamCategoryId).toHaveBeenLastCalledWith({}, "comp_1", undefined);
  });
});
