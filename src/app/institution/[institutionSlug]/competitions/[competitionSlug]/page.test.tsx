// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const {
  mockRequireRolePage,
  mockIsInstitutionAdminBySlug,
  mockIsInstitutionOwnerBySlug,
  mockGetCompetitionIdByInstitutionAndSlug,
  mockResolveCompetitionPublishReadiness,
  mockGetOrganizerFreezeNotice,
} = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockIsInstitutionAdminBySlug: vi.fn(),
  mockIsInstitutionOwnerBySlug: vi.fn(),
  mockGetCompetitionIdByInstitutionAndSlug: vi.fn(),
  mockResolveCompetitionPublishReadiness: vi.fn(),
  mockGetOrganizerFreezeNotice: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/institution-members/member-service", () => ({
  isInstitutionAdminBySlug: mockIsInstitutionAdminBySlug,
  isInstitutionOwnerBySlug: mockIsInstitutionOwnerBySlug,
}));
vi.mock("@/server/competitions/competition-service", () => ({
  getCompetitionIdByInstitutionAndSlug: mockGetCompetitionIdByInstitutionAndSlug,
}));
vi.mock("@/server/competitions/competition-publish-readiness", () => ({
  resolveCompetitionPublishReadiness: mockResolveCompetitionPublishReadiness,
}));
vi.mock("@/server/competitions/competition-public-service", () => ({
  getPublicCompetitionDetail: vi.fn(async () => null),
}));
vi.mock("@/server/competitions/competition-report-service", () => ({
  getOrganizerFreezeNotice: mockGetOrganizerFreezeNotice,
}));
vi.mock("@/components/institution/institution-competition-detail-shell", () => ({
  InstitutionCompetitionDetailShell: ({ freezeNotice }: { freezeNotice: unknown }) => (
    <p>{`NOTICE:${JSON.stringify(freezeNotice)}`}</p>
  ),
}));

import InstitutionCompetitionDetailPage from "./page";

const renderPage = async (): Promise<string> => {
  const page = await InstitutionCompetitionDetailPage({
    params: Promise.resolve({ institutionSlug: "komunitas-pena", competitionSlug: "lomba-puisi" }),
  });
  return renderToStaticMarkup(page);
};

const escapedForMarkup = (text: string): string => text.replaceAll('"', "&quot;");

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireRolePage.mockResolvedValue({ user: { id: "user-7" } });
  mockIsInstitutionAdminBySlug.mockResolvedValue(true);
  mockIsInstitutionOwnerBySlug.mockResolvedValue(true);
  mockGetCompetitionIdByInstitutionAndSlug.mockResolvedValue("comp_1");
  mockResolveCompetitionPublishReadiness.mockResolvedValue({ canPublish: true, blockers: [] });
});

describe("the organizer competition page", () => {
  it("passes the freeze notice of a frozen competition to the shell", async () => {
    mockGetOrganizerFreezeNotice.mockResolvedValue({
      decisionDueAt: new Date("2027-01-12T03:00:00.000Z"),
      guidelineText: "Pedoman A",
      staffNote: "Catatan A",
    });

    const html = await renderPage();

    expect(mockGetOrganizerFreezeNotice).toHaveBeenCalledExactlyOnceWith("user-7", "comp_1");
    expect(html).toContain(
      escapedForMarkup(
        'NOTICE:{"decisionDueAt":"2027-01-12T03:00:00.000Z","guidelineText":"Pedoman A","staffNote":"Catatan A"}',
      ),
    );
  });

  it("passes no notice for a competition that is not frozen", async () => {
    mockGetOrganizerFreezeNotice.mockResolvedValue(null);

    const html = await renderPage();

    expect(html).toContain("NOTICE:null");
  });
});
