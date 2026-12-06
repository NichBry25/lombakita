// @vitest-environment node

// The registration page's notice about why registration is closed. The page is rendered for real;
// the services it reads, the two registration sections and the page header are doubles.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  COMPETITION_UNDER_REVIEW_BODY,
  COMPETITION_UNDER_REVIEW_TITLE,
  REGISTRATION_PAUSED_NOTE,
} from "@/lib/competitions/competition-freeze-copy";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";

const mocks = vi.hoisted(() => ({
  requireActiveSessionPage: vi.fn(),
  competition: vi.fn(),
  findOpenRemovalReason: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: vi.fn() }));
vi.mock("@/components/ui", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  PageHeader: () => null,
}));
vi.mock("@/server/auth/page-guard", () => ({
  requireActiveSessionPage: mocks.requireActiveSessionPage,
}));
vi.mock("@/server/competitions/competition-public-service", () => ({
  getPublicCompetitionDetail: mocks.competition,
}));
vi.mock("@/server/registrations/registration-service", () => ({
  getStudentRegistration: async () => null,
  hasPaymentProofOnCancelledIndividualRegistrations: async () => false,
}));
vi.mock("@/server/teams/team-service", () => ({
  getTeamForCompetitionAndCandidate: async () => null,
}));
vi.mock("@/server/teams/team-registration-service", () => ({
  hasFormingTeamSentPaymentProof: async () => false,
}));
vi.mock("@/server/finance/cancel-affordance", () => ({
  resolveCancelAffordanceState: async () => ({
    individualCancellationClosed: false,
    teamRowCancellationClosed: false,
    teamCancellationClosed: false,
  }),
}));
vi.mock("@/server/finance/charging-readiness", () => ({
  resolveChargingReadinessBySlug: async () => ({ ready: true }),
}));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/participants/participant-removal-service", () => ({
  findOpenRemovalReason: mocks.findOpenRemovalReason,
}));
vi.mock("./individual-section", () => ({
  IndividualRegistrationSection: () => <div>INDIVIDUAL SECTION</div>,
}));
vi.mock("./team-section", () => ({ CompetitionTeamSection: () => <div>TEAM SECTION</div> }));

import CompetitionRegistrationPage from "./page";

const COMPETITION: PublicCompetitionDetail = {
  id: "competition-1",
  slug: "lomba-1",
  title: "Lomba Desain Poster",
  description: "Lomba desain poster untuk pelajar dan mahasiswa.",
  channel: "hosted",
  topics: [],
  mode: "individual",
  location: null,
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
  organizerContact: null,
  publishedAt: null,
  registrantCount: 0,
  prizes: [],
  prizePoolTotal: null,
  rounds: [],
  cabang: [],
  cabangFeeFacts: null,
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

const CLOSED_BY_DATES_SENTENCE = "Pendaftaran sudah ditutup.";
const MINIMUM_WARNING =
  "Kompetisi ini hanya dipastikan berjalan jika jumlah peserta minimum tercapai saat pendaftaran ditutup.";

const renderPage = async (competition: PublicCompetitionDetail): Promise<string> => {
  mocks.competition.mockResolvedValue(competition);
  const element = await CompetitionRegistrationPage({
    params: Promise.resolve({ institutionSlug: "acme", slug: "lomba-1" }),
  });
  return renderToStaticMarkup(element);
};

// The notice of one tone: from its data-tone attribute to the end of its body.
const noticesOfTone = (html: string, tone: string): string[] =>
  html
    .split(`data-tone="${tone}"`)
    .slice(1)
    .map((rest) => rest.slice(0, rest.indexOf("</div></div>")));

beforeEach(() => {
  mocks.requireActiveSessionPage.mockResolvedValue({
    user: { id: "user-42", role: "candidate", verifiedRoles: ["candidate"] },
  });
  mocks.findOpenRemovalReason.mockResolvedValue(null);
});

describe("the registration page of a person the host removed", () => {
  it("shows the reason and offers neither the individual nor the team registration", async () => {
    mocks.findOpenRemovalReason.mockResolvedValue("Karya bukan buatan sendiri");

    const html = await renderPage({ ...COMPETITION, mode: "both" });

    expect(noticesOfTone(html, "warning").join(" ")).toContain(
      "Anda dihapus dari kompetisi ini oleh penyelenggara. Alasan: Karya bukan buatan sendiri",
    );
    expect(html).not.toContain("INDIVIDUAL SECTION");
    expect(html).not.toContain("TEAM SECTION");
    expect(html).not.toContain("mendaftar lagi");
    expect(mocks.findOpenRemovalReason).toHaveBeenCalledWith({}, "user-42", "competition-1");
  });

  it("offers both registrations to a person nobody removed", async () => {
    const html = await renderPage({ ...COMPETITION, mode: "both" });

    expect(html).toContain("INDIVIDUAL SECTION");
    expect(html).toContain("TEAM SECTION");
    expect(html).not.toContain("Anda dihapus dari kompetisi ini");
  });
});

describe("the registration page's notice about why registration is closed", () => {
  it("shows the under-review banner on the registration page of a frozen competition", async () => {
    const html = await renderPage({ ...COMPETITION, underReview: true, ctaState: "closed" });

    const warnings = noticesOfTone(html, "warning").join(" ");
    expect(warnings).toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(warnings).toContain(COMPETITION_UNDER_REVIEW_BODY);
    expect(html).not.toContain(CLOSED_BY_DATES_SENTENCE);
    expect(html).not.toContain(REGISTRATION_PAUSED_NOTE);
  });

  it("says registration has not opened again on the registration page of a waiting competition", async () => {
    const html = await renderPage({ ...COMPETITION, registrationPaused: true, ctaState: "closed" });

    expect(noticesOfTone(html, "info").join(" ")).toContain(REGISTRATION_PAUSED_NOTE);
    expect(html).not.toContain(CLOSED_BY_DATES_SENTENCE);
    expect(html).not.toContain(COMPETITION_UNDER_REVIEW_TITLE);
  });

  it("keeps the closed sentence for a competition closed by its dates", async () => {
    const html = await renderPage({ ...COMPETITION, ctaState: "closed" });

    expect(html).toContain(CLOSED_BY_DATES_SENTENCE);
    expect(html).not.toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(html).not.toContain(REGISTRATION_PAUSED_NOTE);
  });
});

describe("the registration page's warning about the minimum", () => {
  it("shows the minimum warning when the competition has a minimum of 3", async () => {
    const html = await renderPage({ ...COMPETITION, minimumParticipantEntries: 3 });

    expect(noticesOfTone(html, "info").join(" ")).toContain(MINIMUM_WARNING);
  });

  it("shows no minimum warning when the competition has no minimum", async () => {
    const html = await renderPage({ ...COMPETITION, minimumParticipantEntries: null });

    expect(html).not.toContain(MINIMUM_WARNING);
  });
});
