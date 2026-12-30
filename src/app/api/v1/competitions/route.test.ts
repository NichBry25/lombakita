// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionError } from "@/server/competitions/competition-core";

const {
  requireAuthenticatedSession,
  createCompetitionDraft,
  listPublicCompetitions,
  assertRecruiterTier,
  RecruiterTierError,
} = vi.hoisted(() => {
  class RecruiterTierError extends Error {
    constructor(
      public readonly code: "recruiter_role_not_verified" | "recruiter_tier_insufficient",
      public readonly status: 403,
      message: string,
      public readonly details?: Record<string, unknown>,
    ) {
      super(message);
    }
  }
  return {
    requireAuthenticatedSession: vi.fn(),
    createCompetitionDraft: vi.fn(),
    listPublicCompetitions: vi.fn(),
    assertRecruiterTier: vi.fn(),
    RecruiterTierError,
  };
});

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/competitions/competition-service", () => ({ createCompetitionDraft }));
vi.mock("@/server/competitions/competition-public-service", () => ({ listPublicCompetitions }));
vi.mock("@/server/auth/recruiter-tier", () => ({
  assertRecruiterTier,
  OPPORTUNITY_CREATION_MIN_TIER: "minimal",
  RecruiterTierError,
}));

beforeEach(() => {
  assertRecruiterTier.mockResolvedValue(undefined);
});

import { GET, POST } from "@/app/api/v1/competitions/route";

const adminSession = {
  user: { id: "admin_1", role: "recruiter", email: "admin@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makePost = (body: unknown) =>
  new Request("http://localhost/api/v1/competitions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const makeGet = (qs: string) => new Request(`http://localhost/api/v1/competitions${qs}`);

describe("POST /api/v1/competitions", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 201 on create draft", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    createCompetitionDraft.mockResolvedValue({
      id: "comp_1",
      institutionId: "inst_1",
      slug: "lomba-x",
      title: "Lomba Coding 2026",
      status: "draft",
    });
    const response = await POST(
      makePost({ institutionSlug: "lk", title: "Lomba Coding 2026", topics: ["law", "essay"] }),
    );
    expect(response.status).toBe(201);
    expect(createCompetitionDraft).toHaveBeenCalledWith(
      "admin_1",
      expect.objectContaining({
        institutionSlug: "lk",
        title: "Lomba Coding 2026",
        topics: ["law", "essay"],
      }),
    );
  });

  it.each([
    ["no topics", undefined, "competition_topics_invalid"],
    ["an empty list", [], "competition_topics_invalid"],
    [
      "6 topics",
      ["law", "essay", "debate", "film", "quiz", "other"],
      "competition_topics_too_many",
    ],
  ])("returns 400 with the topic code for %s and creates nothing", async (_name, topics, code) => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    const response = await POST(
      makePost({ institutionSlug: "lk", title: "Lomba Coding 2026", topics }),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code } });
    expect(createCompetitionDraft).not.toHaveBeenCalled();
  });

  it("silently strips status and institutionId from body on create", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    createCompetitionDraft.mockResolvedValue({
      id: "comp_1",
      institutionId: "inst_1",
      slug: "lomba-x",
      title: "Lomba Coding 2026",
      status: "draft",
    });
    const response = await POST(
      makePost({
        institutionSlug: "lk",
        title: "Lomba Coding 2026",
        topics: ["hackathon"],
        status: "published",
        institutionId: "evil-inst",
        feeAmount: 100,
      }),
    );
    expect(response.status).toBe(201);
    const arg = createCompetitionDraft.mock.calls[0]?.[1] as Record<string, unknown>;
    expect("status" in arg).toBe(false);
    expect("institutionId" in arg).toBe(false);
    expect("feeAmount" in arg).toBe(false);
  });

  it("returns 401 when unauthenticated", async () => {
    requireAuthenticatedSession.mockRejectedValue(
      new AccessError("unauthenticated", 401, "Authentication required"),
    );
    const response = await POST(makePost({ institutionSlug: "lk", title: "Lomba Coding 2026" }));
    expect(response.status).toBe(401);
  });

  it("returns 403 when student attempts to create", async () => {
    const studentSession = {
      user: { id: "stud_1", role: "candidate", email: "stud@example.com" },
      expires: new Date(Date.now() + 60_000).toISOString(),
    };
    requireAuthenticatedSession.mockResolvedValue(studentSession);
    createCompetitionDraft.mockRejectedValue(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );
    const response = await POST(
      makePost({ institutionSlug: "lk", title: "Lomba Coding 2026", topics: ["hackathon"] }),
    );
    expect(response.status).toBe(403);
  });

  it("returns 400 when institutionSlug is missing", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    const response = await POST(makePost({ title: "Lomba Coding 2026" }));
    expect(response.status).toBe(400);
    expect(createCompetitionDraft).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid JSON", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    const response = await POST(
      new Request("http://localhost/api/v1/competitions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "not-json",
      }),
    );
    expect(response.status).toBe(400);
  });

  it("returns 409 when slug is taken", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    createCompetitionDraft.mockRejectedValue(
      new CompetitionError("competition_slug_taken", 409, "slug taken"),
    );
    const response = await POST(
      makePost({
        institutionSlug: "lk",
        title: "Lomba Coding 2026",
        slug: "lomba-x",
        topics: ["hackathon"],
      }),
    );
    expect(response.status).toBe(409);
  });

  it("returns 400 when slug has uppercase or spaces (Step 3.2 strict format)", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    const response = await POST(
      makePost({ institutionSlug: "lk", title: "Lomba Coding 2026", slug: "Lomba Coding" }),
    );
    expect(response.status).toBe(400);
    expect(createCompetitionDraft).not.toHaveBeenCalled();
  });

  it("returns 403 when recruiter tier is unverified (Step 4.0c gate)", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertRecruiterTier.mockRejectedValue(
      new RecruiterTierError(
        "recruiter_role_not_verified",
        403,
        "Recruiter role verification is required",
        { requiredTier: "minimal" },
      ),
    );
    const response = await POST(makePost({ institutionSlug: "lk", title: "Lomba Coding 2026" }));
    const body = await response.json();
    expect(response.status).toBe(403);
    expect(body.error.code).toBe("recruiter_role_not_verified");
    expect(createCompetitionDraft).not.toHaveBeenCalled();
  });

  it("returns 403 when recruiter tier is below threshold", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertRecruiterTier.mockRejectedValue(
      new RecruiterTierError(
        "recruiter_tier_insufficient",
        403,
        "Recruiter tier 'minimal' is required",
        { requiredTier: "minimal", currentTier: "unverified" },
      ),
    );
    const response = await POST(makePost({ institutionSlug: "lk", title: "Lomba Coding 2026" }));
    const body = await response.json();
    expect(response.status).toBe(403);
    expect(body.error.code).toBe("recruiter_tier_insufficient");
    expect(body.error.details.currentTier).toBe("unverified");
    expect(createCompetitionDraft).not.toHaveBeenCalled();
  });

  it("calls assertRecruiterTier with OPPORTUNITY_CREATION_MIN_TIER (minimal)", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    createCompetitionDraft.mockResolvedValue({
      id: "comp_1",
      institutionId: "inst_1",
      slug: "lomba-x",
      title: "Lomba Coding 2026",
      status: "draft",
    });
    await POST(makePost({ institutionSlug: "lk", title: "Lomba Coding 2026" }));
    expect(assertRecruiterTier).toHaveBeenCalledWith(adminSession, "minimal");
  });
});

describe("GET /api/v1/competitions — public listing", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 200 with data+meta without auth", async () => {
    listPublicCompetitions.mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 20, totalPages: 0, searchEngine: "db" },
    });
    const response = await GET(makeGet(""));
    expect(response.status).toBe(200);
    expect(requireAuthenticatedSession).not.toHaveBeenCalled();
    const body = (await response.json()) as { data: unknown[]; meta: unknown };
    expect(body).toHaveProperty("data");
    expect(body).toHaveProperty("meta");
  });

  it("passes q, every topic, sort, page to listPublicCompetitions", async () => {
    listPublicCompetitions.mockResolvedValue({
      data: [],
      meta: { total: 0, page: 2, limit: 20, totalPages: 0, searchEngine: "meilisearch" },
    });
    await GET(makeGet("?q=lomba&topic=hackathon&topic=essay&sort=deadline_asc&page=2"));
    expect(listPublicCompetitions).toHaveBeenCalledWith(
      expect.objectContaining({
        q: "lomba",
        topics: ["hackathon", "essay"],
        sort: "deadline_asc",
        page: 2,
      }),
    );
  });

  it("passes status and teamSize to listPublicCompetitions", async () => {
    listPublicCompetitions.mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 20, totalPages: 0, searchEngine: "db" },
    });
    await GET(makeGet("?status=closed&teamSize=small"));
    expect(listPublicCompetitions).toHaveBeenCalledWith(
      expect.objectContaining({ status: "closed", teamSize: "small" }),
    );
  });

  it("passes teamMin, teamMax and limit to listPublicCompetitions, for the filter sheet's count", async () => {
    listPublicCompetitions.mockResolvedValue({
      data: [],
      meta: { total: 7, page: 1, limit: 1, totalPages: 7, searchEngine: "db" },
    });
    const response = await GET(makeGet("?teamMin=2&teamMax=4&limit=1"));
    expect(listPublicCompetitions).toHaveBeenCalledWith(
      expect.objectContaining({ teamMin: "2", teamMax: "4", limit: 1 }),
    );
    const body = (await response.json()) as { meta: { total: number } };
    expect(body.meta.total).toBe(7);
  });

  it("leaves teamMin and teamMax undefined when the address has none", async () => {
    listPublicCompetitions.mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 20, totalPages: 0, searchEngine: "db" },
    });
    await GET(makeGet("?q=lomba"));
    expect(listPublicCompetitions).toHaveBeenCalledWith(
      expect.objectContaining({ teamMin: undefined, teamMax: undefined }),
    );
  });

  it("passes feeMin and feeMax to listPublicCompetitions, for the filter sheet's count", async () => {
    listPublicCompetitions.mockResolvedValue({
      data: [],
      meta: { total: 3, page: 1, limit: 1, totalPages: 3, searchEngine: "db" },
    });
    await GET(makeGet("?feeMin=25000&feeMax=100000&limit=1"));
    expect(listPublicCompetitions).toHaveBeenCalledWith(
      expect.objectContaining({ feeMin: "25000", feeMax: "100000", limit: 1 }),
    );
  });

  it("leaves feeMin and feeMax undefined when the address has none", async () => {
    listPublicCompetitions.mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 20, totalPages: 0, searchEngine: "db" },
    });
    await GET(makeGet("?q=lomba"));
    expect(listPublicCompetitions).toHaveBeenCalledWith(
      expect.objectContaining({ feeMin: undefined, feeMax: undefined }),
    );
  });

  it("does not pass a fee parameter on", async () => {
    listPublicCompetitions.mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 20, totalPages: 0, searchEngine: "db" },
    });
    await GET(makeGet("?fee=free"));
    const filters = listPublicCompetitions.mock.calls[0]![0] as object;
    expect(filters).not.toHaveProperty("fee");
  });
});

describe("GET /api/v1/competitions — the two refusals of the filters", () => {
  afterEach(() => vi.clearAllMocks());

  const emptyPage = {
    data: [],
    meta: { total: 0, page: 1, limit: 20, totalPages: 0, searchEngine: "db" },
  };

  it("answers 400 for an institutionSlug that is no slug and does not call the service", async () => {
    const response = await GET(makeGet("?institutionSlug=a%22b"));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "institution_slug_invalid",
        message:
          "Parameter institutionSlug hanya boleh berisi huruf kecil, angka, dan tanda hubung.",
      },
    });
    expect(listPublicCompetitions).not.toHaveBeenCalled();
  });

  it("answers 400 for a q of 101 characters and does not call the service", async () => {
    const response = await GET(makeGet(`?q=${"a".repeat(101)}`));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: { code: "search_text_too_long", message: "Parameter q maksimal 100 karakter." },
    });
    expect(listPublicCompetitions).not.toHaveBeenCalled();
  });

  it("hands a q of 100 characters to the service", async () => {
    listPublicCompetitions.mockResolvedValue(emptyPage);

    const response = await GET(makeGet(`?q=${"a".repeat(100)}`));

    expect(response.status).toBe(200);
    expect(listPublicCompetitions).toHaveBeenCalledWith(
      expect.objectContaining({ q: "a".repeat(100) }),
    );
  });
});
