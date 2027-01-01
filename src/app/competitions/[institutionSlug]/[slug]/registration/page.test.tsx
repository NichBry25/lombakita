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
import { formatWib } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import { LanguageProvider } from "@/components/language/language-context";
import { readRequestLanguage } from "@/server/language/request-language";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { RepostCategoryView } from "@/server/reposts/repost-public-read";

const mocks = vi.hoisted(() => ({
  requireActiveSessionPage: vi.fn(),
  competition: vi.fn(),
  findOpenRemovalReason: vi.fn(),
  getStudentRegistration: vi.fn(async (): Promise<{ id: string; status: string } | null> => null),
  getTeam: vi.fn(async (): Promise<unknown> => null),
  cancelledProofSent: vi.fn(async () => false),
  formingTeamProofSent: vi.fn(async () => false),
  chargingReady: { ready: true },
  individualSectionProps: vi.fn(),
  teamSectionProps: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  }),
}));
vi.mock("@/components/ui", async (importOriginal) => {
  const { getBackLabel } = await import("@/components/ui/page-header");
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    PageHeader: ({
      title,
      description,
      backHref,
      backName,
      language,
    }: {
      title: string;
      description?: string;
      backHref?: string;
      backName?: string;
      language?: AppLanguage;
    }) => (
      <>
        <a href={backHref} aria-label={getBackLabel(backName, language)} />
        <h1>{title}</h1>
        <p>{description}</p>
      </>
    ),
  };
});
vi.mock("@/server/auth/page-guard", () => ({
  requireActiveSessionPage: mocks.requireActiveSessionPage,
}));
vi.mock("@/server/competitions/competition-public-service", async (importOriginal) => ({
  getPublicCompetitionDetail: mocks.competition,
  deriveCTAState: (
    await importOriginal<typeof import("@/server/competitions/competition-public-service")>()
  ).deriveCTAState,
}));
vi.mock("@/server/registrations/registration-service", () => ({
  getStudentRegistration: mocks.getStudentRegistration,
  hasPaymentProofOnCancelledIndividualRegistrations: mocks.cancelledProofSent,
}));
vi.mock("@/server/teams/team-service", () => ({
  getTeamForCompetitionAndCandidate: mocks.getTeam,
}));
vi.mock("@/server/teams/team-registration-service", () => ({
  hasFormingTeamSentPaymentProof: mocks.formingTeamProofSent,
}));
vi.mock("@/server/finance/cancel-affordance", () => ({
  resolveCancelAffordanceState: async () => ({
    individualCancellationClosed: false,
    teamRowCancellationClosed: false,
    teamCancellationClosed: false,
  }),
}));
vi.mock("@/server/finance/charging-readiness", () => ({
  resolveChargingReadinessBySlug: async () => ({ ready: mocks.chargingReady.ready }),
}));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/participants/participant-removal-service", () => ({
  findOpenRemovalReason: mocks.findOpenRemovalReason,
}));
vi.mock("./individual-section", () => ({
  IndividualRegistrationSection: (props: unknown) => {
    mocks.individualSectionProps(props);
    return <div>INDIVIDUAL SECTION</div>;
  },
}));
vi.mock("./team-section", () => ({
  CompetitionTeamSection: (props: unknown) => {
    mocks.teamSectionProps(props);
    return <div>TEAM SECTION</div>;
  },
}));

import CompetitionRegistrationPage from "./page";
import { loadRegistrationCardsState, RegistrationAdvisories } from "./registration-cards";

const COMPETITION: PublicCompetitionDetail = {
  id: "competition-1",
  slug: "lomba-1",
  title: "Lomba Desain Poster",
  description: "Lomba desain poster untuk pelajar dan mahasiswa.",
  channel: "hosted",
  topics: [],
  mode: "individual",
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

const CLOSED_BY_DATES_SENTENCE = "Pendaftaran sudah ditutup.";
const MINIMUM_WARNING =
  "Lomba ini hanya dipastikan berjalan jika jumlah peserta minimum tercapai saat pendaftaran ditutup.";

const renderPage = async (
  competition: PublicCompetitionDetail,
  searchParams: { cabang?: string | string[] } = {},
): Promise<string> => {
  mocks.competition.mockResolvedValue(competition);
  const element = await CompetitionRegistrationPage({
    params: Promise.resolve({ institutionSlug: "acme", slug: "lomba-1" }),
    searchParams: Promise.resolve(searchParams),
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
  vi.clearAllMocks();
  mocks.chargingReady.ready = true;
  mocks.requireActiveSessionPage.mockResolvedValue({
    user: { id: "user-42", role: "candidate", verifiedRoles: ["candidate"] },
  });
  mocks.findOpenRemovalReason.mockResolvedValue(null);
});

describe("the registration address for an account that can never register", () => {
  it.each(["platform_ops", "finance_ops", "reviewer_or_judge"] as const)(
    "sends a %s account back to the lomba page and reads nothing",
    async (role) => {
      mocks.requireActiveSessionPage.mockResolvedValue({
        user: { id: "staff-1", role, verifiedRoles: [] },
      });

      await expect(renderPage(COMPETITION)).rejects.toThrow(
        "NEXT_REDIRECT /competitions/acme/lomba-1",
      );
      expect(mocks.competition).not.toHaveBeenCalled();
    },
  );

  it("keeps the refusal page for a self-service account without the participant role", async () => {
    mocks.requireActiveSessionPage.mockResolvedValue({
      user: { id: "host-1", role: "recruiter", verifiedRoles: ["recruiter"] },
    });

    expect(await renderPage(COMPETITION)).toContain("Hanya kandidat yang dapat mendaftar");
  });
});

describe("the registration page of a person the host removed", () => {
  it("shows the reason and offers neither the individual nor the team registration", async () => {
    mocks.findOpenRemovalReason.mockResolvedValue("Karya bukan buatan sendiri");

    const html = await renderPage({ ...COMPETITION, mode: "both" });

    expect(noticesOfTone(html, "warning").join(" ")).toContain(
      "Anda dihapus dari lomba ini oleh penyelenggara. Alasan: Karya bukan buatan sendiri",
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
    expect(html).not.toContain("Anda dihapus dari lomba ini");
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

describe("the registration page of a competition closed by its dates", () => {
  const CLOSED = { ...COMPETITION, mode: "both" as const, ctaState: "closed" as const };

  it("offers neither way to register to a person who has no registration and no team", async () => {
    const html = await renderPage(CLOSED);

    expect(html).toContain(CLOSED_BY_DATES_SENTENCE);
    expect(html).not.toContain("INDIVIDUAL SECTION");
    expect(html).not.toContain("TEAM SECTION");
  });

  it("still shows the cancelled registration a person has", async () => {
    mocks.getStudentRegistration.mockResolvedValueOnce({
      id: "registration-1",
      status: "cancelled",
    });
    const html = await renderPage(CLOSED);

    expect(html).toContain("INDIVIDUAL SECTION");
    expect(html).not.toContain("TEAM SECTION");
  });

  it("offers neither way on a paused competition, and keeps the sentence that says why", async () => {
    const html = await renderPage({ ...CLOSED, registrationPaused: true });

    expect(html).toContain(REGISTRATION_PAUSED_NOTE);
    expect(html).not.toContain("INDIVIDUAL SECTION");
    expect(html).not.toContain("TEAM SECTION");
  });

  it("offers neither way on a competition under review, and keeps the sentence that says why", async () => {
    const html = await renderPage({ ...CLOSED, underReview: true });

    expect(html).toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(html).not.toContain("INDIVIDUAL SECTION");
    expect(html).not.toContain("TEAM SECTION");
  });

  it.each([{ registrationPaused: true }, { underReview: true }])(
    "still shows the cancelled registration a person has when %o",
    async (state) => {
      mocks.getStudentRegistration.mockResolvedValueOnce({
        id: "registration-1",
        status: "cancelled",
      });
      const html = await renderPage({ ...CLOSED, ...state });

      expect(html).toContain("INDIVIDUAL SECTION");
      expect(html).not.toContain("TEAM SECTION");
    },
  );

  it("names the page Daftar for a team competition too", async () => {
    const html = await renderPage({ ...COMPETITION, mode: "team" });

    expect(html).toMatch(/<h1[^>]*>Daftar<\/h1>/);
    expect(html).not.toContain("Status pendaftaran");
    expect(html).not.toContain("Daftarkan");
  });
});

describe("the registration address of a candidate who holds a registration", () => {
  const forwardOf = (render: Promise<string>): Promise<string | null> =>
    render.then(
      () => null,
      (error: unknown) => (error as Error).message,
    );

  it.each(["confirmed", "pending_payment"])(
    "forwards to the page of a %s registration",
    async (status) => {
      mocks.getStudentRegistration.mockResolvedValueOnce({ id: "registration-1", status });

      expect(await forwardOf(renderPage(COMPETITION))).toBe(
        "NEXT_REDIRECT /candidate-dashboard/registrations/registration-1",
      );
    },
  );

  it("forwards a member of a registered team in a lomba for teams only", async () => {
    mocks.getStudentRegistration.mockResolvedValueOnce({
      id: "registration-of-member",
      status: "confirmed",
    });

    expect(await forwardOf(renderPage({ ...COMPETITION, mode: "team" }))).toBe(
      "NEXT_REDIRECT /candidate-dashboard/registrations/registration-of-member",
    );
  });

  it("forwards while registration is closed by its dates", async () => {
    mocks.getStudentRegistration.mockResolvedValueOnce({
      id: "registration-1",
      status: "confirmed",
    });

    expect(await forwardOf(renderPage({ ...COMPETITION, ctaState: "closed" }))).toBe(
      "NEXT_REDIRECT /candidate-dashboard/registrations/registration-1",
    );
  });

  it("forwards to the registration of the cabang named in the address", async () => {
    mocks.getStudentRegistration.mockResolvedValueOnce({
      id: "registration-bio",
      status: "confirmed",
    });

    const forward = await forwardOf(
      renderPage(competitionWith([BIOLOGI, FISIKA]), { cabang: "cat_bio" }),
    );

    expect(forward).toBe("NEXT_REDIRECT /candidate-dashboard/registrations/registration-bio");
    expect(mocks.getStudentRegistration.mock.calls[0]).toEqual([
      "user-42",
      "competition-1",
      expect.anything(),
      "cat_bio",
    ]);
  });

  it("keeps a candidate with a cancelled registration on the address, to register again", async () => {
    mocks.getStudentRegistration.mockResolvedValueOnce({
      id: "registration-1",
      status: "cancelled",
    });

    expect(await renderPage(COMPETITION)).toContain("INDIVIDUAL SECTION");
  });

  it("keeps a candidate with no registration on the address", async () => {
    expect(await renderPage(COMPETITION)).toContain("INDIVIDUAL SECTION");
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

const OPEN_CLOSE = new Date("2099-12-01T16:59:00.000Z");
const PAST_CLOSE = new Date("2020-12-01T16:59:00.000Z");

const cabangOf = (overrides: Partial<RepostCategoryView>): RepostCategoryView => ({
  id: "cat_x",
  title: "Cabang",
  registrationEndAt: OPEN_CLOSE,
  registrationEndHasTime: true,
  submissionDeadlineAt: null,
  submissionDeadlineHasTime: null,
  audience: ["umum"],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  feeState: "free",
  feeBasis: null,
  feeWaves: [],
  todayPrice: 0,
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: ["olympiad"],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncementAt: null,
  cancelledAt: null,
  cancellationReason: null,
  prizes: [],
  ...overrides,
});

const BIOLOGI = cabangOf({ id: "cat_bio", title: "Biologi" });
const FISIKA = cabangOf({
  id: "cat_fis",
  title: "Fisika",
  mode: "team",
  minTeamSize: 3,
  maxTeamSize: 4,
  feeState: "stated",
  feeWaves: [{ amount: 50000, endsOn: null, isCurrent: true }],
  todayPrice: 50000,
});

const competitionWith = (cabang: RepostCategoryView[]): PublicCompetitionDetail => ({
  ...COMPETITION,
  title: "Olimpiade Sains Nasional",
  registrationStartAt: new Date("2020-01-01T00:00:00.000Z"),
  cabang,
});

// The opening tag of the link whose accessible name is the one given.
const linkTagNamed = (html: string, name: string): string =>
  html.match(new RegExp(`<a [^>]*aria-label="${name}"[^>]*>`))?.[0] ?? "";

// The list item that holds the text given.
const listItemHolding = (html: string, text: string): string =>
  html.split("<li ").find((item) => item.includes(text)) ?? "";

describe("the registration page of a competition with cabang", () => {
  it("lists the cabang to choose from when the competition holds several", async () => {
    const cancelledFisika = { ...FISIKA, cancelledAt: new Date("2026-12-01T03:00:00.000Z") };
    const kimia = cabangOf({ id: "cat_kim", title: "Kimia", registrationEndAt: PAST_CLOSE });

    const html = await renderPage(competitionWith([BIOLOGI, cancelledFisika, kimia]));

    expect(html).toContain("<h1>Pilih cabang lomba</h1>");
    expect(linkTagNamed(html, "Pilih cabang Biologi")).toContain(
      'href="/competitions/acme/lomba-1/registration?cabang=cat_bio"',
    );
    expect(linkTagNamed(html, "Pilih cabang Fisika")).toContain(
      'href="/competitions/acme/lomba-1/registration?cabang=cat_fis"',
    );
    expect(linkTagNamed(html, "Pilih cabang Kimia")).toContain(
      'href="/competitions/acme/lomba-1/registration?cabang=cat_kim"',
    );
    expect(listItemHolding(html, "Pilih cabang Fisika")).toContain(
      'data-status="closed">Dibatalkan</span>',
    );
    expect(listItemHolding(html, "Pilih cabang Kimia")).toContain(
      'data-status="closed">Pendaftaran ditutup</span>',
    );
    expect(listItemHolding(html, "Pilih cabang Biologi")).not.toContain('data-status="closed"');
    expect(html).not.toContain("INDIVIDUAL SECTION");
    expect(html).not.toContain("TEAM SECTION");
  });

  it("opens the cabang named in the address", async () => {
    const html = await renderPage(competitionWith([BIOLOGI, FISIKA]), { cabang: "cat_fis" });

    expect(html).toContain('<p class="tile-header-sub-line">Olimpiade Sains Nasional · Fisika</p>');
    expect(mocks.teamSectionProps).toHaveBeenCalledWith(
      expect.objectContaining({
        categoryId: "cat_fis",
        minTeamSize: 3,
        maxTeamSize: 4,
        isFreeCompetition: false,
        registrationClosesAt: "2099-12-01T16:59:00.000Z",
      }),
    );
    expect(mocks.getTeam).toHaveBeenCalledWith("user-42", "competition-1", {}, "cat_fis");
    expect(html).not.toContain("INDIVIDUAL SECTION");
  });

  it("reads the cabang's close for the open state", async () => {
    const pastBiologi = { ...BIOLOGI, registrationEndAt: PAST_CLOSE };
    mocks.getStudentRegistration.mockResolvedValueOnce({
      id: "registration-1",
      status: "cancelled",
    });

    const html = await renderPage(
      { ...competitionWith([pastBiologi, FISIKA]), ctaState: "open" },
      { cabang: "cat_bio" },
    );

    expect(html).toContain("Pendaftaran sudah ditutup.");
    expect(mocks.individualSectionProps).toHaveBeenCalledWith(
      expect.objectContaining({ ctaState: "closed" }),
    );
  });

  it("answers not found for a cabang of another competition", async () => {
    const cancelledFisika = { ...FISIKA, cancelledAt: new Date("2026-12-01T03:00:00.000Z") };
    const kimia = cabangOf({ id: "cat_kim", title: "Kimia", registrationEndAt: PAST_CLOSE });

    await expect(
      renderPage(competitionWith([BIOLOGI, cancelledFisika, kimia]), { cabang: "cat_other" }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("withholds a paid cabang whose organiser cannot take payment", async () => {
    mocks.chargingReady.ready = false;
    const paidMessage =
      "Lomba ini berbayar, tetapi penyelenggaranya belum dapat menerima pembayaran.";

    const paidHtml = await renderPage(competitionWith([BIOLOGI, FISIKA]), { cabang: "cat_fis" });
    const freeHtml = await renderPage(competitionWith([BIOLOGI, FISIKA]), { cabang: "cat_bio" });

    expect(paidHtml).toContain(paidMessage);
    expect(freeHtml).not.toContain(paidMessage);
  });

  it("shows the only cabang with no choice and no cabang title", async () => {
    const html = await renderPage(competitionWith([BIOLOGI]));

    expect(html).not.toContain("Pilih cabang lomba");
    expect(html).toContain('<p class="tile-header-sub-line">Olimpiade Sains Nasional</p>');
    expect(mocks.individualSectionProps).toHaveBeenCalledWith(
      expect.objectContaining({ categoryId: "cat_bio" }),
    );
  });

  it("warns about the minimum of the cabang", async () => {
    const withMinimum = { ...BIOLOGI, minimumParticipantEntries: 5 };
    const cabang = [withMinimum, { ...FISIKA, minimumParticipantEntries: null }];

    const biologiHtml = await renderPage(competitionWith(cabang), { cabang: "cat_bio" });
    const fisikaHtml = await renderPage(competitionWith(cabang), { cabang: "cat_fis" });

    expect(biologiHtml).toContain(MINIMUM_WARNING);
    expect(fisikaHtml).not.toContain(MINIMUM_WARNING);
  });
});

describe("the fee and close summary of the registration page", () => {
  const rowValueOf = (html: string, label: string): string =>
    html.match(new RegExp(`<dt>${label}</dt><dd>(.*?)</dd>`))?.[1]?.replace(/<[^>]*>/g, "") ?? "";

  it("shows Gratis and the close time for a free lomba with no cabang", async () => {
    const html = await renderPage({ ...COMPETITION, registrationEndAt: OPEN_CLOSE });

    expect(html).toContain("<dt>Biaya</dt>");
    expect(rowValueOf(html, "Biaya")).toBe("Gratis");
    expect(html).toContain("<dt>Pendaftaran ditutup</dt>");
    expect(rowValueOf(html, "Pendaftaran ditutup")).toBe(formatWib(OPEN_CLOSE, "longDateTime"));
  });

  it("shows today's price for a paid lomba with no cabang", async () => {
    const html = await renderPage({ ...COMPETITION, feeAmount: 150000, feeCurrency: "IDR" });

    expect(rowValueOf(html, "Biaya")).toBe(formatRupiah(150000, "IDR"));
  });

  it("shows the price and close of the chosen cabang", async () => {
    const closesAt = new Date("2099-12-01T00:00:00.000Z");
    const paidCabang = cabangOf({
      todayPrice: 75000,
      registrationEndAt: closesAt,
      registrationEndHasTime: false,
    });

    const html = await renderPage(competitionWith([paidCabang]));

    expect(rowValueOf(html, "Biaya")).toBe(formatRupiah(75000, "IDR"));
    expect(rowValueOf(html, "Pendaftaran ditutup")).toBe(formatWib(closesAt, "longDate"));
    expect(rowValueOf(html, "Pendaftaran ditutup")).not.toContain("pukul");
  });

  it("shows the per-team basis beside the price of a team cabang", async () => {
    const teamCabang = cabangOf({
      mode: "team",
      minTeamSize: 3,
      maxTeamSize: 4,
      feeState: "stated",
      feeBasis: "per_team",
      todayPrice: 75000,
    });

    const html = await renderPage(competitionWith([teamCabang]));

    expect(rowValueOf(html, "Biaya")).toBe(`${formatRupiah(75000, "IDR")} per tim`);
  });

  it("shows the per-person basis beside the price of a cabang priced per person", async () => {
    const personCabang = cabangOf({
      feeState: "stated",
      feeBasis: "per_person",
      todayPrice: 75000,
    });

    const html = await renderPage(competitionWith([personCabang]));

    expect(rowValueOf(html, "Biaya")).toBe(`${formatRupiah(75000, "IDR")} per orang`);
  });

  it("shows Gratis for a free cabang", async () => {
    const html = await renderPage(competitionWith([cabangOf({ todayPrice: 0 })]));

    expect(rowValueOf(html, "Biaya")).toBe("Gratis");
  });

  it("leaves out the close row when no close date is known", async () => {
    const html = await renderPage({ ...COMPETITION, registrationEndAt: null });

    expect(html).toContain("<dt>Biaya</dt>");
    expect(html).not.toContain("<dt>Pendaftaran ditutup</dt>");
  });

  it("puts the summary above the Individu section", async () => {
    const html = await renderPage({ ...COMPETITION, registrationEndAt: OPEN_CLOSE });

    expect(html.indexOf("<dt>Biaya</dt>")).toBeGreaterThan(-1);
    expect(html.indexOf("<dt>Biaya</dt>")).toBeLessThan(html.indexOf("INDIVIDUAL SECTION"));
  });
});

const renderEnglishPage = async (
  competition: PublicCompetitionDetail,
  searchParams: { cabang?: string } = {},
): Promise<string> => {
  vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
  mocks.competition.mockResolvedValue(competition);
  const element = await CompetitionRegistrationPage({
    params: Promise.resolve({ institutionSlug: "acme", slug: "lomba-1" }),
    searchParams: Promise.resolve(searchParams),
  });
  return renderToStaticMarkup(<LanguageProvider language="en">{element}</LanguageProvider>);
};

const textOf = (html: string): string => html.replace(/<[^>]*>/g, "");

describe("the registration page in English", () => {
  const metaLineOf = (item: string): string =>
    textOf(item.match(/<span class="record-meta">(.*?)<\/span>/)?.[1] ?? "");

  it("tells an account that is not a candidate why, with the way back in English", async () => {
    mocks.requireActiveSessionPage.mockResolvedValue({
      user: { id: "host-1", role: "recruiter", verifiedRoles: ["recruiter"] },
    });

    const html = await renderEnglishPage(COMPETITION);

    expect(html).toContain("<h1>Only candidates can register</h1>");
    expect(html).toContain(
      "<p>You need a verified candidate account to register for a competition.",
    );
    expect(noticesOfTone(html, "warning").join(" ")).toContain(
      "Your account is not a candidate account. Sign in with a candidate account to register for this competition.",
    );
    expect(linkTagNamed(html, "Back")).toContain('href="/en/competitions/acme/lomba-1"');
  });

  it("sends a staff account to the English address of the competition", async () => {
    mocks.requireActiveSessionPage.mockResolvedValue({
      user: { id: "staff-1", role: "platform_ops", verifiedRoles: [] },
    });

    await expect(renderEnglishPage(COMPETITION)).rejects.toThrow(
      "NEXT_REDIRECT /en/competitions/acme/lomba-1",
    );
  });

  it("offers the choice of a branch", async () => {
    const cancelledFisika = { ...FISIKA, cancelledAt: new Date("2026-12-01T03:00:00.000Z") };
    const kimia = cabangOf({ id: "cat_kim", title: "Kimia", registrationEndAt: PAST_CLOSE });
    const matematika = cabangOf({
      id: "cat_mat",
      title: "Matematika",
      registrationEndAt: null,
      mode: null,
    });

    const html = await renderEnglishPage(
      competitionWith([BIOLOGI, cancelledFisika, kimia, matematika]),
    );

    expect(html).toContain("<h1>Choose a competition branch</h1>");
    expect(linkTagNamed(html, "Back to Olimpiade Sains Nasional")).toContain(
      'href="/en/competitions/acme/lomba-1"',
    );
    expect(linkTagNamed(html, "Choose branch Biologi")).toContain(
      'href="/competitions/acme/lomba-1/registration?cabang=cat_bio"',
    );
    expect(textOf(listItemHolding(html, "Choose branch Biologi"))).toContain("Choose branch");
    expect(metaLineOf(listItemHolding(html, "Choose branch Biologi"))).toBe(
      `Individual · Registration closes ${formatWib(OPEN_CLOSE, "longDateTime", "en")}`,
    );
    expect(metaLineOf(listItemHolding(html, "Choose branch Kimia"))).toBe(
      `Individual · Registration closed ${formatWib(PAST_CLOSE, "longDateTime", "en")}`,
    );
    expect(metaLineOf(listItemHolding(html, "Choose branch Matematika"))).toBe(
      "Not stated · Registration close date not stated",
    );
    expect(metaLineOf(listItemHolding(html, "Choose branch Fisika"))).toBe(
      `Team · Registration closes ${formatWib(OPEN_CLOSE, "longDateTime", "en")}`,
    );
    expect(listItemHolding(html, "Choose branch Fisika")).toContain(
      'data-status="closed">Canceled</span>',
    );
    expect(listItemHolding(html, "Choose branch Kimia")).toContain(
      'data-status="closed">Registration closed</span>',
    );
  });

  it("says why registration is closed above the choice of a branch", async () => {
    const competition = competitionWith([BIOLOGI, FISIKA]);

    const reviewHtml = await renderEnglishPage({ ...competition, underReview: true });
    const pausedHtml = await renderEnglishPage({ ...competition, registrationPaused: true });

    expect(noticesOfTone(reviewHtml, "warning").join(" ")).toContain("Under review");
    expect(noticesOfTone(reviewHtml, "warning").join(" ")).toContain(
      "Lombakita staff are checking this competition. New registrations are closed for now. We recommend that you do not transfer until the check is finished.",
    );
    expect(noticesOfTone(pausedHtml, "info").join(" ")).toContain(
      "Registration has not reopened yet.",
    );
  });

  it("names a chosen branch's page Register and leads back to the choice", async () => {
    const html = await renderEnglishPage(competitionWith([BIOLOGI, FISIKA]), { cabang: "cat_bio" });

    expect(html).toContain("<h1>Register</h1>");
    expect(linkTagNamed(html, "Back to Choose a competition branch")).toContain(
      'href="/competitions/acme/lomba-1/registration"',
    );
  });

  it("leads back to the English competition page when the page names no branch", async () => {
    const html = await renderEnglishPage(COMPETITION);

    expect(linkTagNamed(html, "Back to Lomba Desain Poster")).toContain(
      'href="/en/competitions/acme/lomba-1"',
    );
  });

  it("hands the label Register to the individual section", async () => {
    await renderEnglishPage({ ...COMPETITION, mode: "both" });

    expect(mocks.individualSectionProps).toHaveBeenCalledWith(
      expect.objectContaining({ modeLabel: "Register" }),
    );
  });

  it("states the removal with its reason", async () => {
    mocks.findOpenRemovalReason.mockResolvedValue("Karya bukan buatan sendiri");

    const html = await renderEnglishPage(COMPETITION);

    expect(noticesOfTone(html, "warning").join(" ")).toContain(
      "You were removed from this competition by the organizer. Reason: Karya bukan buatan sendiri",
    );
  });

  it("shows the review notice and the paused note", async () => {
    const reviewHtml = await renderEnglishPage({
      ...COMPETITION,
      underReview: true,
      ctaState: "closed",
    });
    const pausedHtml = await renderEnglishPage({
      ...COMPETITION,
      registrationPaused: true,
      ctaState: "closed",
    });

    expect(noticesOfTone(reviewHtml, "warning").join(" ")).toContain("Under review");
    expect(noticesOfTone(reviewHtml, "warning").join(" ")).toContain(
      "Lombakita staff are checking this competition. New registrations are closed for now. We recommend that you do not transfer until the check is finished.",
    );
    expect(noticesOfTone(pausedHtml, "info").join(" ")).toContain(
      "Registration has not reopened yet.",
    );
  });

  it("shows the two sentences about the dates", async () => {
    const closedHtml = await renderEnglishPage({ ...COMPETITION, ctaState: "closed" });
    const earlyHtml = await renderEnglishPage({ ...COMPETITION, ctaState: "not_yet_open" });

    expect(noticesOfTone(closedHtml, "info").join(" ")).toContain("Registration has closed.");
    expect(noticesOfTone(earlyHtml, "info").join(" ")).toContain(
      "Registration has not opened yet.",
    );
  });

  it("warns that a fee cannot be paid yet and about the minimum", async () => {
    mocks.chargingReady.ready = false;

    const html = await renderEnglishPage({
      ...COMPETITION,
      feeAmount: 150000,
      feeCurrency: "IDR",
      minimumParticipantEntries: 3,
    });

    expect(textOf(html)).toContain(
      "This competition has a fee, but its organizer cannot receive payments yet. You cannot register right now. Contact the organizer or check back later.",
    );
    expect(noticesOfTone(html, "info").join(" ")).toContain(
      "This competition is only certain to go ahead if the minimum number of participants is reached when registration closes.",
    );
  });
});

describe("the fee and close summary in English", () => {
  const rowValueOf = (html: string, label: string): string =>
    textOf(html.match(new RegExp(`<dt>${label}</dt><dd>(.*?)</dd>`))?.[1] ?? "");

  const teamBranch = cabangOf({
    mode: "team",
    feeState: "stated",
    feeBasis: "per_team",
    todayPrice: 75000,
  });

  it("shows a paid branch with its basis and a close date ahead", async () => {
    const html = await renderEnglishPage(competitionWith([teamBranch]));

    expect(html).toContain('aria-label="Registration summary"');
    expect(rowValueOf(html, "Fee")).toBe(`${formatRupiah(75000, "IDR", "en")} per team`);
    expect(rowValueOf(html, "Registration closes")).toBe(
      formatWib(OPEN_CLOSE, "longDateTime", "en"),
    );
  });

  it("says a passed close date has closed", async () => {
    const html = await renderEnglishPage(
      competitionWith([{ ...teamBranch, registrationEndAt: PAST_CLOSE }]),
    );

    expect(html).not.toContain("<dt>Registration closes</dt>");
    expect(rowValueOf(html, "Registration closed")).toBe(
      formatWib(PAST_CLOSE, "longDateTime", "en"),
    );
  });

  it("shows a free competition with a close date ahead and one past", async () => {
    const aheadHtml = await renderEnglishPage({ ...COMPETITION, registrationEndAt: OPEN_CLOSE });
    const pastHtml = await renderEnglishPage({
      ...COMPETITION,
      registrationEndAt: PAST_CLOSE,
      ctaState: "closed",
    });

    expect(rowValueOf(aheadHtml, "Fee")).toBe("Free");
    expect(rowValueOf(aheadHtml, "Registration closes")).toBe(
      formatWib(OPEN_CLOSE, "longDateTime", "en"),
    );
    expect(rowValueOf(pastHtml, "Registration closed")).toBe(
      formatWib(PAST_CLOSE, "longDateTime", "en"),
    );
  });

  it("shows the price of a paid competition and of a branch that states none", async () => {
    const paidHtml = await renderEnglishPage({
      ...COMPETITION,
      feeAmount: 150000,
      feeCurrency: "IDR",
    });
    const unstatedHtml = await renderEnglishPage(
      competitionWith([cabangOf({ feeState: "not_stated", todayPrice: null })]),
    );

    expect(rowValueOf(paidHtml, "Fee")).toBe(formatRupiah(150000, "IDR", "en"));
    expect(rowValueOf(unstatedHtml, "Fee")).toBe("Not stated");
  });
});

describe("the fee the registration page gives its sections", () => {
  it.each([
    { title: "a paid cabang", todayPrice: 75000 },
    { title: "a free cabang", todayPrice: 0 },
    { title: "a cabang with no price today", todayPrice: null },
  ])("is the one it names for $title, for a person and for a team", async ({ todayPrice }) => {
    await renderPage(competitionWith([cabangOf({ mode: "both", todayPrice })]));

    expect(mocks.individualSectionProps).toHaveBeenCalledWith(
      expect.objectContaining({ shownFeeAmount: todayPrice }),
    );
    expect(mocks.teamSectionProps).toHaveBeenCalledWith(
      expect.objectContaining({ shownFeeAmount: todayPrice }),
    );
  });

  it("is the lomba's own price when the lomba holds no cabang", async () => {
    await renderPage({ ...COMPETITION, feeAmount: 150000, feeCurrency: "IDR" });

    expect(mocks.individualSectionProps).toHaveBeenCalledWith(
      expect.objectContaining({ shownFeeAmount: 150000 }),
    );
  });
});

describe("whether the registration page tells the team card that registration is open", () => {
  it("tells it so while registration is open", async () => {
    await renderPage({ ...COMPETITION, mode: "team" });

    expect(mocks.teamSectionProps).toHaveBeenCalledWith(
      expect.objectContaining({ registrationWindowOpen: true }),
    );
  });

  it("tells it otherwise once registration has closed", async () => {
    mocks.getTeam.mockResolvedValueOnce({
      team: { id: "team-1", name: "Tim Uji", captainId: "user-other", status: "submitted" },
      roster: [],
      pendingInvitations: [],
    });

    await renderPage({ ...COMPETITION, mode: "team", ctaState: "closed" });

    expect(mocks.teamSectionProps).toHaveBeenCalledWith(
      expect.objectContaining({ registrationWindowOpen: false }),
    );
  });
});

describe("the sentence on what the organizer receives", () => {
  const SENTENCES = {
    id: {
      free: "Jika Anda mendaftar, penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim.",
      paid: "Jika Anda mendaftar, penyelenggara menerima nama lengkap, username, dan email Anda, serta karya dan berkas yang Anda kirim.",
    },
    en: {
      free: "If you register, the organizer receives your name, username and email, and the submission and files you send.",
      paid: "If you register, the organizer receives your full name, username and email, and the submission and files you send.",
    },
  };
  const LANGUAGES = ["id", "en"] as const;
  const PAID = { feeAmount: 150000, feeCurrency: "IDR" };
  const RENDERERS = { id: renderPage, en: renderEnglishPage };

  const occurrencesOf = (html: string, sentence: string): number => html.split(sentence).length - 1;

  const expectNoSentence = (html: string, language: AppLanguage) => {
    expect(html).not.toContain(SENTENCES[language].free);
    expect(html).not.toContain(SENTENCES[language].paid);
  };

  // The individual section is a double, and it stands where the register button is.
  it.each(
    LANGUAGES.flatMap((language) => [
      { language, price: "free" as const, fee: {} },
      { language, price: "paid" as const, fee: PAID },
    ]),
  )(
    "says it once, before the register button, in $language for a $price lomba",
    async ({ language, price, fee }) => {
      const html = await RENDERERS[language]({ ...COMPETITION, ...fee });
      const sentence = SENTENCES[language][price];

      expect(occurrencesOf(html, sentence)).toBe(1);
      expect(html.indexOf(sentence)).toBeLessThan(html.indexOf("INDIVIDUAL SECTION"));
    },
  );

  it.each(LANGUAGES)("says nothing in %s when registration is closed", async (language) => {
    const html = await RENDERERS[language]({ ...COMPETITION, ctaState: "closed" });

    expectNoSentence(html, language);
  });

  it.each(LANGUAGES)("says nothing in %s to a person the organizer removed", async (language) => {
    mocks.findOpenRemovalReason.mockResolvedValue("Karya bukan buatan sendiri");

    const html = await RENDERERS[language](COMPETITION);

    expectNoSentence(html, language);
  });

  it.each(LANGUAGES)("says nothing in %s when the payment is not available", async (language) => {
    mocks.chargingReady.ready = false;

    const html = await RENDERERS[language]({ ...COMPETITION, ...PAID });

    expectNoSentence(html, language);
  });

  // Registering again is closed for one person once a proof of transfer was sent for a canceled
  // registration, and for a team once the forming team sent one.
  const sentProofForOnePerson = () => {
    mocks.getStudentRegistration.mockResolvedValueOnce({
      id: "registration-1",
      status: "cancelled",
    });
    mocks.cancelledProofSent.mockResolvedValueOnce(true);
  };
  const sentProofForTheTeam = () => {
    mocks.getTeam.mockResolvedValueOnce({
      team: { id: "team-1", name: "Tim Uji", captainId: "user-other", status: "forming" },
      roster: [],
      pendingInvitations: [],
    });
    mocks.formingTeamProofSent.mockResolvedValueOnce(true);
  };

  it.each(
    LANGUAGES.flatMap((language) => [
      { language, mode: "individual" as const, closeTheOnlyWay: sentProofForOnePerson },
      { language, mode: "team" as const, closeTheOnlyWay: sentProofForTheTeam },
    ]),
  )(
    "says nothing in $language when the only way of a $mode lomba is closed by a sent proof",
    async ({ language, mode, closeTheOnlyWay }) => {
      closeTheOnlyWay();

      const html = await RENDERERS[language]({ ...COMPETITION, ...PAID, mode });

      expectNoSentence(html, language);
    },
  );

  it.each(
    LANGUAGES.flatMap((language) => [
      { language, closedWay: "one person", closeOneWay: sentProofForOnePerson },
      { language, closedWay: "a team", closeOneWay: sentProofForTheTeam },
    ]),
  )(
    "says it in $language when a lomba takes both and only the way of $closedWay is closed",
    async ({ language, closeOneWay }) => {
      closeOneWay();

      const html = await RENDERERS[language]({ ...COMPETITION, ...PAID, mode: "both" });

      expect(occurrencesOf(html, SENTENCES[language].paid)).toBe(1);
    },
  );

  // The page sends a person with a registration on, so the advisories are rendered by themselves.
  it.each(LANGUAGES)(
    "says nothing in %s to a person who holds a registration",
    async (language) => {
      mocks.getStudentRegistration.mockResolvedValueOnce({
        id: "registration-1",
        status: "confirmed",
      });
      const state = await loadRegistrationCardsState({
        competition: COMPETITION,
        cabang: null,
        institutionSlug: "acme",
        userId: "user-42",
        now: new Date(),
      });

      const html = renderToStaticMarkup(
        <RegistrationAdvisories state={state} language={language} />,
      );

      expect(state.heldRegistrationId).toBe("registration-1");
      expectNoSentence(html, language);
    },
  );
});
