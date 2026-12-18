// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const {
  requireAuthenticatedSession,
  requireAdminInstitutionBySlug,
  publishCabangResults,
  enqueueResultPublished,
} = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  requireAdminInstitutionBySlug: vi.fn(),
  publishCabangResults: vi.fn(),
  enqueueResultPublished: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/institution-members/member-service", () => ({ requireAdminInstitutionBySlug }));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/async/enqueue", () => ({ enqueueResultPublished }));
vi.mock("@/server/participants/result-service", async (importActual) => {
  const actual = await importActual<typeof import("@/server/participants/result-service")>();
  return { ...actual, publishCabangResults };
});

import { POST } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/results/publish/route";
import { AccessError } from "@/server/auth/access-core";
import { ResultError } from "@/server/participants/result-service";

const staffSession = {
  user: { id: "user_1", role: "recruiter", email: "staff@example.com" },
  expires: "2099-01-01T00:00:00.000Z",
};

const P = new Date("2027-03-01T03:00:00.000Z");

const makeParams = () => ({
  params: Promise.resolve({ institutionSlug: "lk-univ", competitionId: "comp_1" }),
});

const requestWithBody = (body: string) =>
  new Request("http://localhost", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });

const stageAdminWorkspace = (): void => {
  requireAuthenticatedSession.mockResolvedValue(staffSession);
  requireAdminInstitutionBySlug.mockResolvedValue({
    institutionId: "inst_1",
    actorMembershipId: "membership_1",
  });
  enqueueResultPublished.mockResolvedValue({});
};

describe("POST .../results/publish", () => {
  afterEach(() => vi.clearAllMocks());

  it("BR1 publishes the cabang of the body and enqueues one notice per entry", async () => {
    stageAdminWorkspace();
    publishCabangResults.mockResolvedValue({
      entries: [
        { registrationId: "reg_1", teamId: null },
        { registrationId: "reg_2", teamId: "team_1" },
      ],
      skippedWithoutLabelCount: 1,
      publishedAt: P,
    });

    const res = await POST(requestWithBody('{"categoryId":"cat_1"}'), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ publishedCount: 2, skippedWithoutLabelCount: 1 });
    expect(publishCabangResults).toHaveBeenCalledWith(
      "inst_1",
      "comp_1",
      "cat_1",
      "user_1",
      "membership_1",
      expect.anything(),
    );
    expect(enqueueResultPublished).toHaveBeenCalledTimes(2);
    expect(enqueueResultPublished).toHaveBeenCalledWith({
      registrationId: "reg_1",
      competitionId: "comp_1",
      teamId: undefined,
      publishedAt: P,
    });
    expect(enqueueResultPublished).toHaveBeenCalledWith({
      registrationId: "reg_2",
      competitionId: "comp_1",
      teamId: "team_1",
      publishedAt: P,
    });
  });

  it.each(["{}", '{"categoryId":""}', "[]", "not json"])(
    "BR2 refuses a body with no cabang: %s",
    async (body) => {
      stageAdminWorkspace();

      const res = await POST(requestWithBody(body), makeParams());

      expect(res.status).toBe(400);
      const answer = await res.json();
      expect(answer.error.code).toBe("result_invalid_payload");
      expect(answer.error.message).toBe("categoryId must be a non-empty string");
      expect(publishCabangResults).not.toHaveBeenCalled();
    },
  );

  it("BR3 answers a refusal of the service with its status", async () => {
    stageAdminWorkspace();
    publishCabangResults.mockRejectedValue(
      new ResultError("result_category_not_found", 404, "Cabang tidak ditemukan di lomba ini."),
    );

    const res = await POST(requestWithBody('{"categoryId":"cat_1"}'), makeParams());

    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("result_category_not_found");
    expect(enqueueResultPublished).not.toHaveBeenCalled();
  });

  it("BR5 answers the refusal before the event end with its code and enqueues nothing", async () => {
    stageAdminWorkspace();
    publishCabangResults.mockRejectedValue(
      new ResultError("result_publish_before_event_end", 409, "x"),
    );

    const res = await POST(requestWithBody('{"categoryId":"cat_1"}'), makeParams());

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("result_publish_before_event_end");
    expect(enqueueResultPublished).not.toHaveBeenCalled();
  });

  it("BR4 refuses a caller who administers no workspace of the slug", async () => {
    requireAuthenticatedSession.mockResolvedValue(staffSession);
    requireAdminInstitutionBySlug.mockRejectedValue(
      new AccessError("forbidden", 403, "institution_owner or institution_staff access required"),
    );

    const res = await POST(requestWithBody('{"categoryId":"cat_1"}'), makeParams());

    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("forbidden");
    expect(publishCabangResults).not.toHaveBeenCalled();
  });
});
