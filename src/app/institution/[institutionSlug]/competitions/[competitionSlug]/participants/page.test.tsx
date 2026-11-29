// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SUSPENDED_WORKSPACE_EXPORTS_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { CompetitionError } from "@/server/competitions/competition-core";

const DB = { name: "the-database" };

const {
  mockRequireRolePage,
  mockRequireAdminInstitutionBySlug,
  mockGetCompetitionIdentity,
  mockLoadCompetitionPricing,
  mockListCompetitionParticipants,
  mockAssertInstitutionNotSuspended,
} = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockRequireAdminInstitutionBySlug: vi.fn(),
  mockGetCompetitionIdentity: vi.fn(),
  mockLoadCompetitionPricing: vi.fn(),
  mockListCompetitionParticipants: vi.fn(),
  mockAssertInstitutionNotSuspended: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/db/client", () => ({ getDb: () => DB }));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: mockRequireAdminInstitutionBySlug,
}));
vi.mock("@/server/competitions/competition-service", () => ({
  getCompetitionIdentityByInstitutionAndSlug: mockGetCompetitionIdentity,
  loadCompetitionPricing: mockLoadCompetitionPricing,
}));
vi.mock("@/server/participants/participant-service", () => ({
  listCompetitionParticipants: mockListCompetitionParticipants,
}));
vi.mock("@/server/registration-documents/registration-document-service", () => ({
  listDocumentRequestsForCompetition: vi.fn().mockResolvedValue([]),
  listRegistrationIdsEligibleForDocumentRequest: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/server/competitions/competition-access", () => ({
  assertInstitutionNotSuspended: mockAssertInstitutionNotSuspended,
}));
vi.mock("./filter-form", () => ({ ParticipantsFilterForm: () => null }));
vi.mock("./batch-document-request-form", () => ({ BatchDocumentRequestForm: () => null }));
vi.mock("./participant-team-members", () => ({ ParticipantTeamMembers: () => null }));
vi.mock("@/components/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui")>()),
  PageHeader: () => null,
  Pagination: () => null,
}));

import ParticipantsPage from "./page";

const EXPORT_BASE = "/api/v1/institutions/komunitas-pena/competitions/comp-1/export";
const EXPORT_PATHS = [
  `${EXPORT_BASE}/registrants`,
  `${EXPORT_BASE}/submissions`,
  `${EXPORT_BASE}/results`,
];

const renderPage = async (): Promise<string> => {
  const page = await ParticipantsPage({
    params: Promise.resolve({
      institutionSlug: "komunitas-pena",
      competitionSlug: "lomba-puisi-2027",
    }),
    searchParams: Promise.resolve({}),
  });
  return renderToStaticMarkup(page);
};

const exportHrefsIn = (html: string): string[] =>
  Array.from(html.matchAll(/href="([^"]*\/export\/[^"]*)"/g), (match) => match[1] ?? "");

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireRolePage.mockResolvedValue({ user: { id: "user-7" } });
  mockRequireAdminInstitutionBySlug.mockResolvedValue({
    institutionId: "inst-1",
    actorMembershipId: "m-1",
  });
  mockGetCompetitionIdentity.mockResolvedValue({ id: "comp-1", title: "Lomba Puisi 2027" });
  mockLoadCompetitionPricing.mockResolvedValue({
    feeAmount: null,
    feeCurrency: null,
    paymentWindowDays: 3,
  });
  mockListCompetitionParticipants.mockResolvedValue({
    participants: [],
    counts: {
      total: 0,
      confirmed: 0,
      cancelled: 0,
      withSubmissions: 0,
      withFinalizedSubmissions: 0,
    },
    pagination: { page: 1, totalPages: 1, totalCount: 0 },
  });
});

describe("the organizer participants page exports", () => {
  it("hides the three exports and says why while the workspace is suspended", async () => {
    mockAssertInstitutionNotSuspended.mockRejectedValue(
      new CompetitionError("institution_suspended", 403, "x"),
    );

    const html = await renderPage();

    const noticeStart = html.indexOf('data-tone="info"');
    expect(noticeStart).toBeGreaterThan(-1);
    const noticeEnd = html.indexOf("</div></div>", noticeStart);
    expect(html.slice(noticeStart, noticeEnd)).toContain(SUSPENDED_WORKSPACE_EXPORTS_MESSAGE);
    for (const exportPath of EXPORT_PATHS) {
      expect(html).not.toContain(exportPath);
    }
    expect(mockAssertInstitutionNotSuspended).toHaveBeenCalledExactlyOnceWith("inst-1", DB);
  });

  it("keeps the three exports while the workspace is not suspended", async () => {
    mockAssertInstitutionNotSuspended.mockResolvedValue(undefined);

    const html = await renderPage();

    expect(exportHrefsIn(html)).toEqual(EXPORT_PATHS);
    expect(html).not.toContain(SUSPENDED_WORKSPACE_EXPORTS_MESSAGE);
  });

  it("lets an unexpected failure of the suspension read through", async () => {
    const failure = new Error("boom");
    mockAssertInstitutionNotSuspended.mockRejectedValue(failure);

    await expect(renderPage()).rejects.toBe(failure);
  });
});
