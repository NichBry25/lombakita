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
  mockLoadFeeConsentBanner,
} = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockIsInstitutionAdminBySlug: vi.fn(),
  mockIsInstitutionOwnerBySlug: vi.fn(),
  mockGetCompetitionIdByInstitutionAndSlug: vi.fn(),
  mockResolveCompetitionPublishReadiness: vi.fn(),
  mockGetOrganizerFreezeNotice: vi.fn(),
  mockLoadFeeConsentBanner: vi.fn(),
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
vi.mock("@/server/finance/organiser-fee-consent", () => ({
  loadFeeConsentBanner: mockLoadFeeConsentBanner,
}));
vi.mock("@/components/institution/institution-competition-detail-shell", () => ({
  InstitutionCompetitionDetailShell: ({
    freezeNotice,
    feeConsentBanner,
  }: {
    freezeNotice: unknown;
    feeConsentBanner: unknown;
  }) => (
    <>
      <p>{`NOTICE:${JSON.stringify(freezeNotice)}`}</p>
      <p>{`FEE:${JSON.stringify(feeConsentBanner)}`}</p>
    </>
  ),
}));

vi.mock("@/app/competitions/[institutionSlug]/[slug]/detail-hosted-parts", () => ({
  detailLinimasaNodes: vi.fn(() => []),
}));

import { detailLinimasaNodes } from "@/app/competitions/[institutionSlug]/[slug]/detail-hosted-parts";
import { getPublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import { readRequestLanguage } from "@/server/language/request-language";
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
  mockLoadFeeConsentBanner.mockResolvedValue(null);
});

describe("the organizer competition page", () => {
  it("passes the freeze notice of a frozen competition to the shell", async () => {
    mockGetOrganizerFreezeNotice.mockResolvedValue({
      decisionDueAt: new Date("2027-01-12T03:00:00.000Z"),
      guidelineItem: "tanpa-kata-sandi",
      staffNote: "Catatan A",
    });

    const html = await renderPage();

    expect(mockGetOrganizerFreezeNotice).toHaveBeenCalledExactlyOnceWith("user-7", "comp_1");
    expect(html).toContain(
      escapedForMarkup(
        'NOTICE:{"decisionDueAt":"2027-01-12T03:00:00.000Z","guidelineItem":"tanpa-kata-sandi","staffNote":"Catatan A"}',
      ),
    );
  });

  it("passes no notice for a competition that is not frozen", async () => {
    mockGetOrganizerFreezeNotice.mockResolvedValue(null);

    const html = await renderPage();

    expect(html).toContain("NOTICE:null");
  });

  it("passes the fee consent banner to the shell", async () => {
    mockGetOrganizerFreezeNotice.mockResolvedValue(null);
    const view = {
      feeRuleId: "rule_g",
      phase: "scheduled",
      startDateText: "3 Januari 2027",
      currentTermsText: "0%",
      newTermsText: "2,5%",
      institutionName: "Komunitas Pena",
    };
    mockLoadFeeConsentBanner.mockResolvedValue(view);

    const html = await renderPage();

    expect(mockLoadFeeConsentBanner).toHaveBeenCalledWith("comp_1", expect.any(Date));
    expect(html).toContain(escapedForMarkup(`FEE:${JSON.stringify(view)}`));
  });

  it("builds the public timeline in the language of the request", async () => {
    mockGetOrganizerFreezeNotice.mockResolvedValue(null);
    const publicDetail = { topics: [] } as unknown as Awaited<
      ReturnType<typeof getPublicCompetitionDetail>
    >;
    vi.mocked(getPublicCompetitionDetail).mockResolvedValueOnce(publicDetail);
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    await renderPage();

    expect(detailLinimasaNodes).toHaveBeenCalledExactlyOnceWith(
      publicDetail,
      expect.any(Date),
      "en",
    );
  });
});
