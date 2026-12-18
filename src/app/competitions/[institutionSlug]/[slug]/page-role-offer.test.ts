// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  PublicCompetitionDetail,
  PublicCompetitionItem,
} from "@/server/competitions/competition-public-service";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  competition: vi.fn(),
  listCompetitions: vi.fn(),
  reviewSummary: vi.fn(),
  reviews: vi.fn(),
  verificationSummary: vi.fn(),
  isHost: vi.fn(),
  reviewEligibility: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ getCurrentSession: mocks.session }));
vi.mock("@/server/competitions/competition-public-service", () => ({
  getPublicCompetitionDetail: mocks.competition,
  listPublicCompetitions: mocks.listCompetitions,
}));
vi.mock("@/server/competitions/competition-reviews-service", () => ({
  getMyReview: vi.fn(),
  getReviewSummary: mocks.reviewSummary,
  resolveReviewEligibility: mocks.reviewEligibility,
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
  hasViewerReportedCompetition: async () => false,
}));
// The report button reads the toast and modal context, as DetailActions below reads the toast one.
vi.mock("@/components/competitions/report-competition-dialog", () => ({
  ReportCompetitionButton: () => null,
}));
// DetailActions reads the toast context, which this server render has no provider for.
vi.mock("./detail-actions", () => ({ DetailActions: () => null }));
// The bookmark renders as a marker so a test can tell a bookmark from none.
vi.mock("./save-button", () => ({ SaveButton: () => "[bookmark]" }));
// The review form reads the toast context too. It renders as a marker so a test can tell a form from none.
vi.mock("./competition-review-form", () => ({
  CompetitionReviewForm: () => "review-form-rendered",
}));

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

const OFFER_HREF =
  'href="/auth/verify-role?as=candidate&amp;callbackUrl=%2Fcompetitions%2Facme%2Flomba-1"';

const renderPageFor = async (role: string, verifiedRoles: string[]): Promise<string> => {
  mocks.session.mockResolvedValueOnce({ user: { id: "user-42", role, verifiedRoles } });
  const element = await CompetitionDetailPage({
    params: Promise.resolve({ institutionSlug: "acme", slug: "lomba-1" }),
  });
  return renderToStaticMarkup(element);
};

const roleOfferIn = (html: string) => ({
  rolePageLinks: html.split("/auth/verify-role").length - 1,
  offerLinks: html.split(OFFER_HREF).length - 1,
  onlyCandidatesNote: html.includes("Hanya akun kandidat yang dapat mendaftar."),
});

const roleOfferSeenBy = async (role: string) => ({
  withCandidate: roleOfferIn(await renderPageFor(role, ["candidate"])),
  withNone: roleOfferIn(await renderPageFor(role, [])),
});

beforeEach(() => {
  mocks.competition.mockResolvedValue(COMPETITION);
  mocks.listCompetitions.mockResolvedValue({ data: [] });
  mocks.reviewSummary.mockResolvedValue({ count: 0, averageStars: null });
  mocks.reviews.mockResolvedValue([]);
  mocks.verificationSummary.mockResolvedValue(null);
  mocks.isHost.mockReset();
  mocks.isHost.mockResolvedValue(false);
  mocks.reviewEligibility.mockReset();
  mocks.reviewEligibility.mockResolvedValue("not_participant");
});

describe("the competition page's offer of the participant role", () => {
  it("offers an operational account no participant role page", async () => {
    const seen = {
      platform_ops: await roleOfferSeenBy("platform_ops"),
      finance_ops: await roleOfferSeenBy("finance_ops"),
      reviewer_or_judge: await roleOfferSeenBy("reviewer_or_judge"),
    };
    const noOffer = { rolePageLinks: 0, offerLinks: 0, onlyCandidatesNote: true };

    expect(seen).toEqual({
      platform_ops: { withCandidate: noOffer, withNone: noOffer },
      finance_ops: { withCandidate: noOffer, withNone: noOffer },
      reviewer_or_judge: { withCandidate: noOffer, withNone: noOffer },
    });
  });

  it("offers a signed-in account that is not a candidate the participant role page from the page's own register button only", async () => {
    const html = await renderPageFor("recruiter", ["recruiter"]);

    expect({
      ...roleOfferIn(html),
      stickyBars: html.split("register-sticky-bar").length - 1,
    }).toEqual({
      rolePageLinks: 1,
      offerLinks: 1,
      onlyCandidatesNote: false,
      stickyBars: 0,
    });
  });
});

const RAIL_ITEM: PublicCompetitionItem = {
  id: "competition-2",
  slug: "lomba-2",
  title: "Lomba Fotografi",
  description: "Lomba fotografi.",
  primaryTopic: "hackathon",
  mode: "individual",
  location: null,
  minTeamSize: null,
  maxTeamSize: null,
  registrationStartAt: null,
  registrationEndAt: new Date("2099-12-01T00:00:00.000Z"),
  eventStartAt: new Date("2099-12-10T00:00:00.000Z"),
  eventEndAt: new Date("2099-12-20T00:00:00.000Z"),
  resultAnnouncementAt: null,
  cancelledAt: null,
  hasPublishedResult: false,
  publishedAt: null,
  createdAt: new Date("2026-05-01T00:00:00.000Z"),
  updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  isFeatured: false,
  institutionSlug: "acme",
  institutionName: "Acme",
  institutionLogoUrl: "https://files.test/acme.png",
  channel: "hosted",
  categoryCount: 0,
  feeAmount: null,
  feeCurrency: null,
  repostLowestPriceToday: null,
  repostEveryCabangStatesPrice: false,
  repostStatedPricesAllEqual: false,
  coverImageUrl: null,
};

// What sits in the row that holds Daftar and the bookmark.
const registerRowOf = (html: string): string => {
  const rowStart = html.indexOf('id="register-actions">');
  const row = html.slice(rowStart, html.indexOf("</div>", rowStart));
  return row.slice(row.indexOf(">") + 1);
};

describe("the competition page's Daftar and bookmark, by the account that looks", () => {
  it.each(["platform_ops", "finance_ops", "reviewer_or_judge"])(
    "shows a %s account neither Daftar nor the bookmark",
    async (role) => {
      expect(registerRowOf(await renderPageFor(role, ["candidate"]))).toBe("");
    },
  );

  it("shows an account without the participant role both, with Daftar leading to the role page", async () => {
    const row = registerRowOf(await renderPageFor("recruiter", ["recruiter"]));

    expect(row).toContain("Daftar");
    expect(row).toContain(OFFER_HREF);
    expect(row).toContain("[bookmark]");
  });

  it("shows a candidate both, with Daftar leading to the registration", async () => {
    const row = registerRowOf(await renderPageFor("candidate", ["candidate"]));

    expect(row).toContain('href="/competitions/acme/lomba-1/registration"');
    expect(row).toContain("[bookmark]");
  });
});

describe("the competition page's rail of other competitions", () => {
  it("renders each one with the shared card: organiser logo, short phase word, no arrow, no own deadline pill", async () => {
    mocks.listCompetitions.mockResolvedValue({ data: [RAIL_ITEM] });

    const html = await renderPageFor("candidate", ["candidate"]);

    expect({
      cards: html.split('<article class="competition-card">').length - 1,
      logo: html.includes('class="competition-cover-logo"'),
      logoAddress: html.includes('src="https://files.test/acme.png"'),
      shortPhaseWord:
        /competition-card-footer"><span class="status-badge" data-status="open">Dibuka/.test(html),
      arrows: html.split("competition-card-arrow").length - 1,
      ownDeadlinePills: html.split("Batas ·").length - 1,
    }).toEqual({
      cards: 1,
      logo: true,
      logoAddress: true,
      shortPhaseWord: true,
      arrows: 0,
      ownDeadlinePills: 0,
    });
  });
});

const HOST_NOTE =
  "Anda pemilik atau staf penyelenggara lomba ini, jadi tidak dapat ikut mendaftar.";

const registerSurfaceIn = (html: string) => ({
  registerControls: html.split(/>Daftar</).length - 1,
  rolePageLinks: html.split("/auth/verify-role").length - 1,
  registrationLinks: html.split('/lomba-1/registration"').length - 1,
  stickyBars: html.split("register-sticky-bar").length - 1,
  hostNotes: html.split(HOST_NOTE).length - 1,
  reviewInvitations: html.split("Daftar dan ikuti lomba ini untuk memberi ulasan.").length - 1,
});

describe("the competition page for the owner and staff of its institution", () => {
  it("offers its owner and staff no register control and no role page, and says why", async () => {
    mocks.isHost.mockResolvedValueOnce(true).mockResolvedValueOnce(true);

    const seen = {
      hostWithoutCandidateRole: registerSurfaceIn(await renderPageFor("recruiter", ["recruiter"])),
      hostWithCandidateRole: registerSurfaceIn(
        await renderPageFor("candidate", ["candidate", "recruiter"]),
      ),
      candidateWhoIsNoHost: registerSurfaceIn(
        await renderPageFor("candidate", ["candidate", "recruiter"]),
      ),
      hostQuestions: mocks.isHost.mock.calls,
    };

    const hostSurface = {
      registerControls: 0,
      rolePageLinks: 0,
      registrationLinks: 0,
      stickyBars: 0,
      hostNotes: 1,
      reviewInvitations: 0,
    };
    expect(seen).toEqual({
      hostWithoutCandidateRole: hostSurface,
      hostWithCandidateRole: hostSurface,
      candidateWhoIsNoHost: {
        registerControls: 2,
        rolePageLinks: 0,
        registrationLinks: 2,
        stickyBars: 1,
        hostNotes: 0,
        reviewInvitations: 1,
      },
      hostQuestions: [
        ["user-42", "competition-1"],
        ["user-42", "competition-1"],
        ["user-42", "competition-1"],
      ],
    });
  });
});

const REVIEW_FORM_MARKER = "review-form-rendered";
const NOT_OPEN_NOTE = "Ulasan dibuka setelah hasil diumumkan.";
const CANCELLED_NOTE = "Lomba ini dibatalkan, jadi tidak menerima ulasan.";

describe("the review section of the competition page for a candidate", () => {
  it("says reviews open after the results and shows no form when it is not open yet", async () => {
    mocks.reviewEligibility.mockResolvedValue("not_open_yet");

    const html = await renderPageFor("candidate", ["candidate"]);

    expect({
      notOpenNote: html.includes(NOT_OPEN_NOTE),
      cancelledNote: html.includes(CANCELLED_NOTE),
      invitation: html.includes("Daftar dan ikuti lomba ini untuk memberi ulasan."),
      form: html.includes(REVIEW_FORM_MARKER),
    }).toEqual({ notOpenNote: true, cancelledNote: false, invitation: false, form: false });
  });

  it("shows the form and neither note when the candidate is eligible", async () => {
    mocks.reviewEligibility.mockResolvedValue("eligible");

    const html = await renderPageFor("candidate", ["candidate"]);

    expect({
      notOpenNote: html.includes(NOT_OPEN_NOTE),
      cancelledNote: html.includes(CANCELLED_NOTE),
      form: html.includes(REVIEW_FORM_MARKER),
    }).toEqual({ notOpenNote: false, cancelledNote: false, form: true });
  });

  it("says a cancelled competition takes no reviews and shows no form", async () => {
    mocks.reviewEligibility.mockResolvedValue("competition_cancelled");

    const html = await renderPageFor("candidate", ["candidate"]);

    expect({
      notOpenNote: html.includes(NOT_OPEN_NOTE),
      cancelledNote: html.includes(CANCELLED_NOTE),
      invitation: html.includes("Daftar dan ikuti lomba ini untuk memberi ulasan."),
      form: html.includes(REVIEW_FORM_MARKER),
    }).toEqual({ notOpenNote: false, cancelledNote: true, invitation: false, form: false });
  });
});

describe("the competition page's location and audience lines", () => {
  const rowValue = (html: string, label: string): string | null =>
    html.match(new RegExp(`<dt>${label}</dt><dd>([^<]*)<`))?.[1] ?? null;

  it("says Belum diisi for a competition with neither", async () => {
    const html = await renderPageFor("candidate", ["candidate"]);

    expect({ lokasi: rowValue(html, "Lokasi"), peserta: rowValue(html, "Peserta") }).toEqual({
      lokasi: "Belum diisi",
      peserta: "Belum diisi",
    });
  });

  it("shows the location and the audience labels in the fixed order", async () => {
    mocks.competition.mockResolvedValueOnce({
      ...COMPETITION,
      location: "hybrid",
      audience: ["sd", "mahasiswa", "umum"],
    });

    const html = await renderPageFor("candidate", ["candidate"]);

    expect({ lokasi: rowValue(html, "Lokasi"), peserta: rowValue(html, "Peserta") }).toEqual({
      lokasi: "Hybrid",
      peserta: "Umum, Mahasiswa, SD",
    });
  });

  it("keeps the audience line in the details, before the side card", async () => {
    const html = await renderPageFor("candidate", ["candidate"]);

    expect(html.indexOf("<dt>Peserta</dt>")).toBeGreaterThan(-1);
    expect(html.indexOf("<dt>Peserta</dt>")).toBeLessThan(html.indexOf('class="detail-side"'));
  });
});
