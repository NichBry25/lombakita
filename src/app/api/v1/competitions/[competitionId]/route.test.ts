// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionError } from "@/server/competitions/competition-core";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";

const {
  requireAuthenticatedSession,
  getCompetitionForReader,
  updateCompetitionDraft,
  softDeleteCompetitionDraft,
  hasActiveRegistrationsForCompetition,
  getCompetitionParticipationSummary,
  resolveCompetitionPublishReadiness,
  selectTopicsByCompetition,
  earliestHostedCabangClose,
  listCabangDashboardCards,
  loadHostedCategories,
  readCompetitionLastEditedAt,
} = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  getCompetitionForReader: vi.fn(),
  updateCompetitionDraft: vi.fn(),
  softDeleteCompetitionDraft: vi.fn(),
  hasActiveRegistrationsForCompetition: vi.fn(),
  getCompetitionParticipationSummary: vi.fn(),
  resolveCompetitionPublishReadiness: vi.fn(),
  selectTopicsByCompetition: vi.fn(async () => []),
  earliestHostedCabangClose: vi.fn((): Date | null => null),
  listCabangDashboardCards: vi.fn(async () => []),
  loadHostedCategories: vi.fn(async () => []),
  readCompetitionLastEditedAt: vi.fn(async (): Promise<string | null> => null),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/competitions/competition-service", () => ({
  getCompetitionForReader,
  updateCompetitionDraft,
  softDeleteCompetitionDraft,
  earliestHostedCabangClose,
}));
// The GET carries the cabang cards and the earliest cabang close, both read from the database.
vi.mock("@/server/competitions/cabang-dashboard-service", () => ({ listCabangDashboardCards }));
vi.mock("@/server/competitions/hosted-cabang-store", () => ({ loadHostedCategories }));
vi.mock("@/server/competitions/competition-access", () => ({
  hasActiveRegistrationsForCompetition,
}));
vi.mock("@/server/competitions/competition-participation-service", () => ({
  getCompetitionParticipationSummary,
}));
// The GET carries publish readiness alongside the competition, so the route imports this module and
// an unmocked import would reach the real database from a unit test.
vi.mock("@/server/competitions/competition-publish-readiness", () => ({
  resolveCompetitionPublishReadiness,
}));
// The GET carries the stored topics too, read from the database the route opens.
vi.mock("@/server/competitions/competition-topics-service", () => ({ selectTopicsByCompetition }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
// The GET carries the times of the last edit, of the main fields and of the whole competition, read
// from the same database.
vi.mock("@/server/competitions/competition-part-edits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/competitions/competition-part-edits")>()),
  readPartEditedAt: vi.fn(async () => null),
  readCompetitionLastEditedAt,
}));

import { DELETE, GET, PATCH } from "@/app/api/v1/competitions/[competitionId]/route";

const adminSession = {
  user: { id: "admin_1", role: "recruiter", email: "admin@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const studentSession = {
  user: { id: "stud_1", role: "candidate", email: "stud@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeParams = (competitionId: string) => ({
  params: Promise.resolve({ competitionId }),
});

const makeRequest = (method: "GET" | "PATCH" | "DELETE", body?: unknown, expectedUserId?: string) =>
  new Request("http://localhost/api/v1/competitions/comp_1", {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(expectedUserId !== undefined ? { [SESSION_USER_HEADER]: expectedUserId } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

describe("GET /api/v1/competitions/[competitionId]", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 200 with competition for member", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    getCompetitionForReader.mockResolvedValue({ id: "comp_1", status: "draft" });
    hasActiveRegistrationsForCompetition.mockResolvedValue(false);
    getCompetitionParticipationSummary.mockResolvedValue({ state: "not_configured" });
    resolveCompetitionPublishReadiness.mockResolvedValue({ canPublish: false, blockers: [] });
    const response = await GET(makeRequest("GET"), makeParams("comp_1"));
    expect(response.status).toBe(200);
    expect(getCompetitionForReader).toHaveBeenCalledWith("admin_1", "recruiter", "comp_1");
    // Readiness is answered for the CALLER, on the competition in the path.
    expect(resolveCompetitionPublishReadiness).toHaveBeenCalledWith("admin_1", "comp_1");
  });

  it("reports whether registrations exist so the console can gate withdrawal", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    getCompetitionForReader.mockResolvedValue({ id: "comp_1", status: "published" });
    hasActiveRegistrationsForCompetition.mockResolvedValue(true);
    getCompetitionParticipationSummary.mockResolvedValue({ state: "collecting_entries" });
    resolveCompetitionPublishReadiness.mockResolvedValue({
      canPublish: true,
      blockers: [],
    });
    const response = await GET(makeRequest("GET"), makeParams("comp_1"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      hasActiveRegistrations: true,
      publishReadiness: { canPublish: true, blockers: [] },
    });
    expect(getCompetitionParticipationSummary).toHaveBeenCalledWith(
      expect.objectContaining({ id: "comp_1" }),
    );
  });

  it("carries the stored topics in position order beside the competition", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    getCompetitionForReader.mockResolvedValue({ id: "comp_1", status: "draft" });
    hasActiveRegistrationsForCompetition.mockResolvedValue(false);
    getCompetitionParticipationSummary.mockResolvedValue({ state: "not_configured" });
    resolveCompetitionPublishReadiness.mockResolvedValue({ canPublish: false, blockers: [] });
    selectTopicsByCompetition.mockResolvedValueOnce(["law", "essay"] as never[]);

    const response = await GET(makeRequest("GET"), makeParams("comp_1"));

    await expect(response.json()).resolves.toMatchObject({ topics: ["law", "essay"] });
    expect(selectTopicsByCompetition).toHaveBeenCalledWith("comp_1", expect.anything());
  });

  it("answers when the competition was last changed, read before any of its content", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    getCompetitionForReader.mockResolvedValue({ id: "comp_1", status: "draft" });
    hasActiveRegistrationsForCompetition.mockResolvedValue(false);
    getCompetitionParticipationSummary.mockResolvedValue({ state: "not_configured" });
    resolveCompetitionPublishReadiness.mockResolvedValue({ canPublish: false, blockers: [] });
    readCompetitionLastEditedAt.mockResolvedValueOnce("2027-01-02T03:04:05.678Z");

    const response = await GET(makeRequest("GET"), makeParams("comp_1"));

    await expect(response.json()).resolves.toMatchObject({
      lastEditedAt: "2027-01-02T03:04:05.678Z",
    });
    expect(readCompetitionLastEditedAt).toHaveBeenCalledWith(expect.anything(), "comp_1");
    const [timeReadOrder] = readCompetitionLastEditedAt.mock.invocationCallOrder;
    const contentReads = [
      getCompetitionForReader,
      hasActiveRegistrationsForCompetition,
      getCompetitionParticipationSummary,
      resolveCompetitionPublishReadiness,
      selectTopicsByCompetition,
      listCabangDashboardCards,
      loadHostedCategories,
    ];
    for (const contentRead of contentReads) {
      expect(timeReadOrder).toBeLessThan(contentRead.mock.invocationCallOrder[0]!);
    }
  });

  it("answers null for a competition nobody has edited", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    getCompetitionForReader.mockResolvedValue({ id: "comp_1", status: "draft" });
    hasActiveRegistrationsForCompetition.mockResolvedValue(false);
    getCompetitionParticipationSummary.mockResolvedValue({ state: "not_configured" });
    resolveCompetitionPublishReadiness.mockResolvedValue({ canPublish: false, blockers: [] });

    const response = await GET(makeRequest("GET"), makeParams("comp_1"));

    await expect(response.json()).resolves.toMatchObject({ lastEditedAt: null });
  });

  it("returns 404 when competition is missing or soft-deleted", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    getCompetitionForReader.mockRejectedValue(
      new CompetitionError("competition_not_found", 404, "Competition not found"),
    );
    const response = await GET(makeRequest("GET"), makeParams("comp_1"));
    expect(response.status).toBe(404);
  });

  it("returns 403 for non-member", async () => {
    requireAuthenticatedSession.mockResolvedValue(studentSession);
    getCompetitionForReader.mockRejectedValue(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );
    const response = await GET(makeRequest("GET"), makeParams("comp_1"));
    expect(response.status).toBe(403);
  });

  it("reads no cabang before the reader check passes", async () => {
    requireAuthenticatedSession.mockResolvedValue(studentSession);
    getCompetitionForReader.mockRejectedValue(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );

    const response = await GET(makeRequest("GET"), makeParams("comp_1"));

    expect(response.status).toBe(403);
    expect(listCabangDashboardCards).not.toHaveBeenCalled();
    expect(loadHostedCategories).not.toHaveBeenCalled();
  });

  it("answers the cabang cards and the earliest cabang close", async () => {
    const card = { id: "cat_1", title: "Biologi", entrantCount: 2 };
    const storedCabang = { id: "cat_1", title: "Biologi", position: 0 };
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    getCompetitionForReader.mockResolvedValue({
      id: "comp_1",
      status: "published",
      registrationEndAt: "2027-03-12T16:59:00.000Z",
    });
    hasActiveRegistrationsForCompetition.mockResolvedValue(true);
    getCompetitionParticipationSummary.mockResolvedValue({ state: "collecting_entries" });
    resolveCompetitionPublishReadiness.mockResolvedValue({ canPublish: true, blockers: [] });
    listCabangDashboardCards.mockResolvedValueOnce([card] as never[]);
    loadHostedCategories.mockResolvedValueOnce([storedCabang] as never[]);
    earliestHostedCabangClose.mockReturnValueOnce(new Date("2027-03-10T16:59:00.000Z"));

    const response = await GET(makeRequest("GET"), makeParams("comp_1"));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { cabang: unknown; withdrawalClosesAt: unknown };
    expect(body.cabang).toEqual([card]);
    expect(body.withdrawalClosesAt).toBe("2027-03-10T16:59:00.000Z");
    expect(listCabangDashboardCards).toHaveBeenCalledWith("comp_1");
    expect(loadHostedCategories).toHaveBeenCalledWith(expect.anything(), "comp_1");
    expect(earliestHostedCabangClose).toHaveBeenCalledWith([storedCabang]);

    getCompetitionForReader.mockResolvedValue({
      id: "comp_1",
      status: "published",
      registrationEndAt: "2027-03-12T16:59:00.000Z",
    });
    earliestHostedCabangClose.mockReturnValueOnce(null);
    const withoutCabangClose = await GET(makeRequest("GET"), makeParams("comp_1"));
    const fallbackBody = (await withoutCabangClose.json()) as { withdrawalClosesAt: unknown };
    expect(fallbackBody.withdrawalClosesAt).toBe("2027-03-12T16:59:00.000Z");
  });
});

describe("PATCH /api/v1/competitions/[competitionId]", () => {
  afterEach(() => vi.clearAllMocks());

  it("passes a past deadline to the service for stored-row validation", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    updateCompetitionDraft.mockResolvedValue({ id: "comp_1", status: "published" });
    const registrationEndAt = "2020-01-01T00:00:00.000Z";
    const response = await PATCH(
      makeRequest("PATCH", { description: "Deskripsi baru", registrationEndAt }),
      makeParams("comp_1"),
    );
    expect(response.status).toBe(200);
    expect(updateCompetitionDraft).toHaveBeenCalledWith("admin_1", "comp_1", {
      description: "Deskripsi baru",
      registrationEndAt: new Date(registrationEndAt),
    });
  });

  it("returns the access error before validating a past registration deadline", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    updateCompetitionDraft.mockRejectedValue(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );
    const registrationEndAt = "2020-01-01T00:00:00.000Z";
    const response = await PATCH(
      makeRequest("PATCH", { registrationEndAt }, adminSession.user.id),
      makeParams("comp_1"),
    );
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "forbidden" } });
    expect(updateCompetitionDraft).toHaveBeenCalledWith("admin_1", "comp_1", {
      registrationEndAt: new Date(registrationEndAt),
    });
  });

  it("returns 200 on successful field update", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    updateCompetitionDraft.mockResolvedValue({ id: "comp_1", title: "Updated", status: "draft" });
    const response = await PATCH(makeRequest("PATCH", { title: "Updated" }), makeParams("comp_1"));
    expect(response.status).toBe(200);
    expect(updateCompetitionDraft).toHaveBeenCalledWith(
      "admin_1",
      "comp_1",
      expect.objectContaining({ title: "Updated" }),
    );
  });

  // Step 3.2: PATCH on a non-draft competition returns 409 competition_not_draft.
  it.each(["published", "archived"] as const)(
    "returns 409 competition_not_draft when target is %s",
    async (status) => {
      requireAuthenticatedSession.mockResolvedValue(adminSession);
      updateCompetitionDraft.mockRejectedValue(
        new CompetitionError(
          "competition_not_draft",
          409,
          `Cannot edit fields on a ${status} competition. Transition to draft first via POST /unpublish.`,
          { fields: ["title"] },
        ),
      );
      const response = await PATCH(
        makeRequest("PATCH", { title: "Tampered Title 2026" }),
        makeParams("comp_1"),
      );
      const body = (await response.json()) as { error: { code: string } };
      expect(response.status).toBe(409);
      expect(body.error.code).toBe("competition_not_draft");
    },
  );

  it("silently strips status from patch and rejects when nothing else remains (400)", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    const response = await PATCH(
      makeRequest("PATCH", { status: "published" }),
      makeParams("comp_1"),
    );
    expect(response.status).toBe(400);
    expect(updateCompetitionDraft).not.toHaveBeenCalled();
  });

  it("silently strips API-blocked fields when valid editable fields are present", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    updateCompetitionDraft.mockResolvedValue({
      id: "comp_1",
      title: "Lomba Coding 2026",
      status: "draft",
    });
    const response = await PATCH(
      makeRequest("PATCH", { title: "Lomba Coding 2026", feeAmount: 999, isFeatured: true }),
      makeParams("comp_1"),
    );
    expect(response.status).toBe(200);
    expect(updateCompetitionDraft).toHaveBeenCalledWith(
      "admin_1",
      "comp_1",
      expect.objectContaining({ title: "Lomba Coding 2026" }),
    );
    const callPatch = updateCompetitionDraft.mock.calls[0]?.[2] as Record<string, unknown>;
    expect("feeAmount" in callPatch).toBe(false);
    expect("isFeatured" in callPatch).toBe(false);
  });

  it("returns 400 for invalid JSON", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    const response = await PATCH(
      new Request("http://localhost/api/v1/competitions/comp_1", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: "not-json",
      }),
      makeParams("comp_1"),
    );
    expect(response.status).toBe(400);
  });

  it("returns 401 when unauthenticated", async () => {
    requireAuthenticatedSession.mockRejectedValue(
      new AccessError("unauthenticated", 401, "Authentication required"),
    );
    const response = await PATCH(makeRequest("PATCH", { title: "X" }), makeParams("comp_1"));
    expect(response.status).toBe(401);
  });

  it("returns 409 on slug conflict", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    updateCompetitionDraft.mockRejectedValue(
      new CompetitionError("competition_slug_taken", 409, "slug taken"),
    );
    const response = await PATCH(
      makeRequest("PATCH", { slug: "taken-slug" }),
      makeParams("comp_1"),
    );
    expect(response.status).toBe(409);
  });

  it("returns 409 and never reaches the draft update when the expected user is another account", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    updateCompetitionDraft.mockResolvedValue({ id: "comp_1", title: "Updated", status: "draft" });

    const response = await PATCH(
      makeRequest("PATCH", { title: "Updated" }, "someone_else"),
      makeParams("comp_1"),
    );

    const body = (await response.json()) as { error: { code: string } };
    expect(response.status).toBe(409);
    expect(body.error.code).toBe("session_user_mismatch");
    // A guard below this line would still answer 409, with Account B's draft already saved.
    expect(updateCompetitionDraft).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/v1/competitions/[competitionId]", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 204 on successful soft-delete of draft", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    softDeleteCompetitionDraft.mockResolvedValue(undefined);
    const response = await DELETE(makeRequest("DELETE"), makeParams("comp_1"));
    expect(response.status).toBe(204);
    expect(softDeleteCompetitionDraft).toHaveBeenCalledWith("admin_1", "comp_1");
  });

  // C1 — carry-forward coverage: DELETE on non-draft returns 409.
  it.each(["published", "archived"] as const)(
    "returns 409 competition_delete_not_allowed when target is %s",
    async (status) => {
      requireAuthenticatedSession.mockResolvedValue(adminSession);
      softDeleteCompetitionDraft.mockRejectedValue(
        new CompetitionError(
          "competition_delete_not_allowed",
          409,
          `Only draft competitions can be deleted. Current status: ${status}.`,
        ),
      );
      const response = await DELETE(makeRequest("DELETE"), makeParams("comp_1"));
      const body = (await response.json()) as { error: { code: string } };
      expect(response.status).toBe(409);
      expect(body.error.code).toBe("competition_delete_not_allowed");
    },
  );

  it("returns 403 for non-member", async () => {
    requireAuthenticatedSession.mockResolvedValue(studentSession);
    softDeleteCompetitionDraft.mockRejectedValue(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );
    const response = await DELETE(makeRequest("DELETE"), makeParams("comp_1"));
    expect(response.status).toBe(403);
  });

  it("returns 409 and never reaches the soft-delete when the expected user is another account", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    softDeleteCompetitionDraft.mockResolvedValue(undefined);

    const response = await DELETE(
      makeRequest("DELETE", undefined, "someone_else"),
      makeParams("comp_1"),
    );

    const body = (await response.json()) as { error: { code: string } };
    expect(response.status).toBe(409);
    expect(body.error.code).toBe("session_user_mismatch");
    // A guard below this line would still answer 409, with Account B's draft already deleted.
    expect(softDeleteCompetitionDraft).not.toHaveBeenCalled();
  });
});
