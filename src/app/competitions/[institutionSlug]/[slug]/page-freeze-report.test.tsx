// @vitest-environment node

// The competition page of a competition under staff review, and its report control. The page is
// rendered for real; only the services it reads and the two client controls it mounts are doubles.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import {
  COMPETITION_UNDER_REVIEW_BODY,
  COMPETITION_UNDER_REVIEW_TITLE,
  REGISTRATION_PAUSED_NOTE,
} from "@/lib/competitions/competition-freeze-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  competition: vi.fn(),
  listCompetitions: vi.fn(),
  reviewSummary: vi.fn(),
  reviews: vi.fn(),
  verificationSummary: vi.fn(),
  isHost: vi.fn(),
  hasReported: vi.fn(),
  reportButton: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ getCurrentSession: mocks.session }));
vi.mock("@/server/competitions/competition-public-service", () => ({
  getPublicCompetitionDetail: mocks.competition,
  listPublicCompetitions: mocks.listCompetitions,
}));
vi.mock("@/server/competitions/competition-reviews-service", () => ({
  getMyReview: vi.fn(),
  getReviewSummary: mocks.reviewSummary,
  resolveReviewEligibility: vi.fn(),
  listPublicReviews: mocks.reviews,
}));
vi.mock("@/server/saved-competitions/saved-competition-service", () => ({
  isSavedCompetition: vi.fn(),
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: mocks.verificationSummary,
}));
vi.mock("@/server/competitions/competition-access", () => ({
  isCompetitionHost: mocks.isHost,
}));
vi.mock("@/server/competitions/competition-report-service", () => ({
  hasViewerReportedCompetition: mocks.hasReported,
}));
vi.mock("@/components/competitions/report-competition-dialog", () => ({
  ReportCompetitionButton: (props: { initialReported: boolean }) => {
    mocks.reportButton(props);
    return <span>{`REPORT:${props.initialReported}`}</span>;
  },
}));
// DetailActions reads the toast context, which this server render has no provider for.
vi.mock("./detail-actions", () => ({ DetailActions: () => null }));
vi.mock("./save-button", () => ({ SaveButton: () => null }));

import CompetitionDetailPage from "./page";

const COMPETITION: PublicCompetitionDetail = {
  id: "competition-1",
  slug: "lomba-1",
  title: "Lomba Desain Poster",
  description: "Lomba desain poster untuk pelajar dan mahasiswa.",
  channel: "hosted",
  topics: [],
  mode: null,
  location: null,
  locationCity: null,
  guidebookUrl: null,
  audience: null,
  minTeamSize: null,
  maxTeamSize: null,
  registrationStartAt: null,
  registrationEndAt: null,
  eventStartAt: null,
  eventEndAt: null,
  resultAnnouncementAt: null,
  minimumParticipantEntries: null,
  participationConfirmedAt: null,
  cancelledAt: null,
  cancellationReason: null,
  participantEntryCount: 0,
  participationState: "not_configured",
  feeAmount: null,
  feeCurrency: null,
  eligibilityNote: null,
  contacts: [],
  publishedAt: null,
  registrantCount: 0,
  prizes: [],
  prizePoolTotal: null,
  rounds: [],
  cabang: [],
  cabangFeeFacts: null,
  images: [],
  organizer: {
    slug: "acme",
    name: "Acme",
    isHouseWorkspace: false,
    logoUrl: null,
    about: null,
    websiteUrl: null,
    socialLinks: [],
  },
  ctaState: "open",
  phase: "registration_open",
  underReview: false,
  registrationPaused: false,
};

const renderPage = async (session: unknown): Promise<string> => {
  mocks.session.mockResolvedValueOnce(session);
  const element = await CompetitionDetailPage({
    params: Promise.resolve({ institutionSlug: "acme", slug: "lomba-1" }),
  });
  return renderToStaticMarkup(element);
};

const CANDIDATE_SESSION = {
  user: { id: "user-42", role: "candidate", verifiedRoles: ["candidate"] },
};

const anchorsNamed = (html: string, text: string): string[] =>
  [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)]
    .filter((match) => match[2]?.replace(/<[^>]*>/g, "").trim() === text)
    .map((match) => match[1] ?? "");

beforeEach(() => {
  mocks.competition.mockResolvedValue(COMPETITION);
  mocks.listCompetitions.mockResolvedValue({ data: [] });
  mocks.reviewSummary.mockResolvedValue({ count: 0, averageStars: null });
  mocks.reviews.mockResolvedValue([]);
  mocks.verificationSummary.mockResolvedValue(null);
  mocks.isHost.mockReset();
  mocks.isHost.mockResolvedValue(false);
  mocks.hasReported.mockReset();
  mocks.hasReported.mockResolvedValue(false);
  mocks.reportButton.mockReset();
});

describe("the competition page while the competition is under staff review", () => {
  it("shows the under-review banner and the rail note on a frozen competition", async () => {
    mocks.competition.mockResolvedValue({ ...COMPETITION, underReview: true, ctaState: "closed" });

    const html = await renderPage(CANDIDATE_SESSION);

    expect(html).toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(html).toContain(COMPETITION_UNDER_REVIEW_BODY);
    expect(html).toContain('aria-label="Pendaftaran ditutup sementara"');
    expect(html).not.toContain(REGISTRATION_PAUSED_NOTE);
    expect(html).toMatch(
      /<a [^>]*href="\/panduan#pemeriksaan"[^>]*>(?:<[^>]+>)*Apa yang terjadi selama pemeriksaan(?:<\/[^>]+>)*<\/a>/,
    );
  });

  it("says registration has not opened again while the competition waits for the date check", async () => {
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      registrationPaused: true,
      ctaState: "closed",
    });

    const html = await renderPage(CANDIDATE_SESSION);

    expect(html).toContain(REGISTRATION_PAUSED_NOTE);
    expect(html).not.toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(html).not.toContain("Ditutup sementara");
  });

  it("shows neither on a live competition", async () => {
    const html = await renderPage(CANDIDATE_SESSION);

    expect(html).not.toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(html).not.toContain(COMPETITION_UNDER_REVIEW_BODY);
    expect(html).not.toContain(REGISTRATION_PAUSED_NOTE);
    expect(html).not.toContain("Apa yang terjadi selama pemeriksaan");
  });
});

describe("the competition under review in English", () => {
  const renderPageIn = async (
    language: AppLanguage,
    competition: PublicCompetitionDetail,
    session: unknown = CANDIDATE_SESSION,
  ): Promise<string> => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    mocks.competition.mockResolvedValue(competition);
    mocks.session.mockResolvedValueOnce(session);
    const element = await CompetitionDetailPage({
      params: Promise.resolve({ institutionSlug: "acme", slug: "lomba-1" }),
    });
    return renderToStaticMarkup(<LanguageProvider language={language}>{element}</LanguageProvider>);
  };
  const frozen: PublicCompetitionDetail = {
    ...COMPETITION,
    underReview: true,
    ctaState: "closed",
  };
  const paused: PublicCompetitionDetail = {
    ...COMPETITION,
    registrationPaused: true,
    ctaState: "closed",
  };

  it("shows the title, the body and the paused note in English", async () => {
    const frozenHtml = await renderPageIn("en", frozen);
    const pausedHtml = await renderPageIn("en", paused);

    expect(frozenHtml).toContain('data-status="overdue">Under review</span>');
    expect(frozenHtml).toContain(
      "<p>Lombakita staff are checking this competition. New registrations are closed for now. We recommend that you do not transfer until the check is finished.</p>",
    );
    expect(pausedHtml).toContain("Registration has not reopened yet.");
  });

  it("links the guide at its English address", async () => {
    const html = await renderPageIn("en", frozen);

    expect(html).toMatch(/<a [^>]*href="\/en\/panduan#pemeriksaan"/);
  });

  it("returns a signed-out reader to the English address after sign in", async () => {
    const html = await renderPageIn("en", COMPETITION, null);

    expect(anchorsNamed(html, "Report")).toEqual([
      "/auth/login?callbackUrl=%2Fen%2Fcompetitions%2Facme%2Flomba-1&amp;sendiri=1",
    ]);
  });

  it("keeps the plain registration address for a candidate", async () => {
    const html = await renderPageIn("en", COMPETITION);

    expect(html).toContain('href="/competitions/acme/lomba-1/registration"');
    expect(html).not.toContain('href="/en/competitions/acme/lomba-1/registration"');
  });

  it("shows the three Indonesian constants in Indonesian", async () => {
    const frozenHtml = await renderPageIn("id", frozen);
    const pausedHtml = await renderPageIn("id", paused);

    expect(frozenHtml).toContain(`data-status="overdue">${COMPETITION_UNDER_REVIEW_TITLE}</span>`);
    expect(frozenHtml).toContain(`<p>${COMPETITION_UNDER_REVIEW_BODY}</p>`);
    expect(pausedHtml).toContain(REGISTRATION_PAUSED_NOTE);
  });
});

describe("the registrant count of the competition page", () => {
  it("hides the Terdaftar block on a competition with a minimum of 3", async () => {
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      minimumParticipantEntries: 3,
      registrantCount: 7,
    });

    const html = await renderPage(CANDIDATE_SESSION);

    expect(html).not.toContain("<dt>Terdaftar</dt>");
    expect(html).not.toContain("7 peserta");
  });

  it("shows Terdaftar and the count on a competition with no minimum", async () => {
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      minimumParticipantEntries: null,
      registrantCount: 7,
    });

    const html = await renderPage(CANDIDATE_SESSION);

    expect(html).toContain("<dt>Terdaftar</dt>");
    expect(html).toContain("7 peserta");
  });
});

describe("the topics of the competition page", () => {
  const badgeLabelsOf = (html: string): string[] =>
    [...html.matchAll(/<span class="status-badge">([^<]*)<\/span>/g)].map(
      (match) => match[1] ?? "",
    );

  it("renders one badge per topic, in position order", async () => {
    mocks.competition.mockResolvedValue({ ...COMPETITION, topics: ["law", "essay", "debate"] });

    const html = await renderPage(CANDIDATE_SESSION);

    const topicBadges = badgeLabelsOf(html).filter((label) =>
      ["Hukum", "Esai", "Debat"].includes(label),
    );
    expect(topicBadges).toEqual(["Hukum", "Esai", "Debat"]);
  });

  it("names the first topic on the hero and looks for related competitions by it", async () => {
    mocks.competition.mockResolvedValue({ ...COMPETITION, topics: ["law", "essay"] });

    const html = await renderPage(CANDIDATE_SESSION);

    expect(html).toContain('data-topic="law"');
    expect(mocks.listCompetitions).toHaveBeenCalledWith({ topics: ["law"], limit: 8 });
  });

  it("falls back to other and an unfiltered rail when it has no topic", async () => {
    const html = await renderPage(CANDIDATE_SESSION);

    expect(html).toContain('data-topic="other"');
    expect(mocks.listCompetitions).toHaveBeenCalledWith({ limit: 8 });
  });
});

describe("the report control of the competition page", () => {
  it("offers Laporkan to a signed-in account that is not a host, with its own report state", async () => {
    mocks.hasReported.mockResolvedValue(true);

    const html = await renderPage(CANDIDATE_SESSION);

    expect(mocks.hasReported).toHaveBeenCalledTimes(1);
    expect(mocks.hasReported).toHaveBeenCalledWith("user-42", "competition-1");
    expect(html).toContain("REPORT:true");
    expect(mocks.reportButton.mock.calls[0]?.[0]).toMatchObject({
      competitionId: "competition-1",
      expectedUserId: "user-42",
    });
  });

  it("offers no Laporkan to the competition's host", async () => {
    mocks.isHost.mockResolvedValue(true);

    const html = await renderPage(CANDIDATE_SESSION);

    expect(mocks.hasReported).not.toHaveBeenCalled();
    expect(html).not.toContain("REPORT:");
    expect(html).not.toContain("Laporkan");
  });

  it("sends a signed-out visitor to sign in from Laporkan", async () => {
    const html = await renderPage(null);

    expect(mocks.hasReported).not.toHaveBeenCalled();
    expect(html).not.toContain("REPORT:");
    const hrefs = anchorsNamed(html, "Laporkan");
    expect(hrefs).toHaveLength(1);
    expect(hrefs[0]).toContain("callbackUrl=%2Fcompetitions%2Facme%2Flomba-1");
  });
});
