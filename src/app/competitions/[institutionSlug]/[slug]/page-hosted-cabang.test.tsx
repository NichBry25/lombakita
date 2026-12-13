// @vitest-environment node

// The competition page of a hosted competition with cabang. The page is rendered for real; only the
// services it reads and the two client controls it mounts are doubles.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { PublicPrizeView, RepostCategoryView } from "@/server/reposts/repost-public-read";
import { formatCalendarDate } from "./repost-category-section";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  competition: vi.fn(),
  listCompetitions: vi.fn(),
  reviewSummary: vi.fn(),
  reviews: vi.fn(),
  reviewEligibility: vi.fn(),
  verificationSummary: vi.fn(),
  isHost: vi.fn(),
  hasReported: vi.fn(),
  winners: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  permanentRedirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mocks.session }));
vi.mock("@/server/competitions/competition-public-service", () => ({
  getPublicCompetitionDetail: mocks.competition,
  listPublicCompetitions: mocks.listCompetitions,
}));
vi.mock("@/server/reposts/repost-public-read", () => ({
  getPublicRepostDetail: vi.fn(),
  isTakenDownRepostAt: vi.fn(async () => false),
  findRedirectTarget: vi.fn(async () => null),
}));
vi.mock("@/server/competitions/competition-reviews-service", () => ({
  getMyReview: vi.fn(),
  getReviewSummary: mocks.reviewSummary,
  resolveReviewEligibility: mocks.reviewEligibility,
  listPublicReviews: mocks.reviews,
}));
vi.mock("@/server/saved-competitions/saved-competition-service", () => ({
  isSavedCompetition: vi.fn(async () => false),
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: mocks.verificationSummary,
}));
vi.mock("@/server/competitions/competition-access", () => ({
  isCompetitionHost: mocks.isHost,
}));
vi.mock("@/server/competitions/public-winners-read", () => ({
  loadPublicWinnerLines: mocks.winners,
}));
vi.mock("@/server/competitions/competition-report-service", () => ({
  hasViewerReportedCompetition: mocks.hasReported,
}));
vi.mock("@/components/competitions/report-competition-dialog", () => ({
  ReportCompetitionButton: () => <span>REPORT</span>,
}));
vi.mock("./detail-actions", () => ({ DetailActions: () => null }));
vi.mock("./save-button", () => ({ SaveButton: () => <span>SAVE</span> }));

import CompetitionDetailPage from "./page";

const FUTURE_CLOSE = new Date("2099-12-01T16:59:00.000Z");

const COMPETITION: PublicCompetitionDetail = {
  id: "competition-1",
  slug: "lomba-uji",
  title: "Lomba Uji Cabang",
  description: "Deskripsi lomba uji.",
  channel: "hosted",
  topics: [],
  mode: null,
  location: "online",
  locationCity: null,
  guidebookUrl: null,
  audience: null,
  minTeamSize: null,
  maxTeamSize: null,
  registrationStartAt: null,
  registrationEndAt: FUTURE_CLOSE,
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

const cabangOf = (overrides: Partial<RepostCategoryView>): RepostCategoryView => ({
  id: "cat_x",
  title: "Cabang",
  registrationEndAt: FUTURE_CLOSE,
  registrationEndHasTime: false,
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

const GOLD_AND_SILVER: PublicPrizeView[] = [
  {
    rankLabel: "Juara 1",
    title: "Medali emas",
    description: null,
    cashAmount: "3000000.00",
    isCertificate: false,
  },
  {
    rankLabel: "Juara 2",
    title: "Medali perak",
    description: null,
    cashAmount: "2000000.00",
    isCertificate: false,
  },
];

const BIOLOGI = cabangOf({
  id: "cat_bio",
  title: "Biologi",
  minimumParticipantEntries: 5,
  resultAnnouncementAt: new Date("2027-03-05T03:00:00.000Z"),
  prizes: GOLD_AND_SILVER,
  prizeTotalAmount: 5000000,
  prizeFirstAmount: 3000000,
});

const FISIKA = cabangOf({
  id: "cat_fis",
  title: "Fisika",
  mode: "team",
  minTeamSize: 3,
  maxTeamSize: 4,
  feeState: "stated",
  feeWaves: [
    { amount: 50000, endsOn: "2027-02-08", isCurrent: true },
    { amount: 75000, endsOn: null, isCurrent: false },
  ],
  todayPrice: 50000,
});

const MIXED_FEE_FACTS = {
  lowestPriceToday: 0,
  everyCabangStatesPrice: true,
  statedPricesAllEqual: false,
};

const hostedWith = (
  cabang: RepostCategoryView[],
  overrides: Partial<PublicCompetitionDetail> = {},
): PublicCompetitionDetail => ({
  ...COMPETITION,
  cabang,
  cabangFeeFacts: MIXED_FEE_FACTS,
  ...overrides,
});

const renderPage = async (competition: PublicCompetitionDetail): Promise<string> => {
  mocks.competition.mockResolvedValue(competition);
  mocks.session.mockResolvedValueOnce(null);
  const element = await CompetitionDetailPage({
    params: Promise.resolve({ institutionSlug: "acme", slug: "lomba-uji" }),
  });
  return renderToStaticMarkup(element);
};

// The html from the heading of one cabang to the heading of the next, or to the end of the section.
const blockOf = (html: string, title: string): string => {
  const start = html.indexOf(`<h3 class="section-title">${title}</h3>`);
  const next = html.indexOf('<h3 class="section-title">', start + 1);
  const sectionEnd = html.indexOf("</section>", start);
  const end = next === -1 ? sectionEnd : Math.min(next, sectionEnd);
  return html.slice(start, end);
};

const row = (label: string, value: string): string => `<dt>${label}</dt><dd>${value}</dd>`;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listCompetitions.mockResolvedValue({ data: [] });
  mocks.reviewSummary.mockResolvedValue({ count: 0, averageStars: null });
  mocks.reviews.mockResolvedValue([]);
  mocks.verificationSummary.mockResolvedValue(null);
  mocks.isHost.mockResolvedValue(false);
  mocks.hasReported.mockResolvedValue(false);
  mocks.winners.mockResolvedValue({});
});

describe("the registration phase line of a hosted competition's page", () => {
  const phaseLineOf = (html: string): string => {
    const match = /<p class="detail-phase-title">([\s\S]*?)<\/p>/.exec(html);
    return (match?.[1] ?? "").replace(/<[^>]+>/g, "");
  };

  const closing = (iso: string) => new Date(iso);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-02-01T03:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("names the earliest close ahead when the cabang close on different days", async () => {
    const early = cabangOf({ id: "cat_a", registrationEndAt: closing("2027-02-10T16:59:00.000Z") });
    const late = cabangOf({ id: "cat_b", registrationEndAt: closing("2027-02-15T16:59:00.000Z") });

    const html = await renderPage(
      hostedWith([late, early], { registrationEndAt: late.registrationEndAt }),
    );

    expect(phaseLineOf(html)).toBe("Pendaftaran dibuka, cabang terdekat ditutup 10 Februari 2027");
  });

  it("names the close of the only cabang", async () => {
    const only = cabangOf({ id: "cat_a", registrationEndAt: closing("2027-02-15T16:59:00.000Z") });

    const html = await renderPage(
      hostedWith([only], { registrationEndAt: only.registrationEndAt }),
    );

    expect(phaseLineOf(html)).toBe("Pendaftaran dibuka sampai 15 Februari 2027");
  });
});

describe("the cabang lomba of a hosted competition's page", () => {
  it("shows several cabang under Cabang lomba with each one's facts", async () => {
    const html = await renderPage(hostedWith([BIOLOGI, FISIKA]));

    expect(html).toContain('<h2 class="section-title">Cabang lomba</h2>');
    expect(html).toContain('<h3 class="section-title">Biologi</h3>');
    expect(html).toContain('<h3 class="section-title">Fisika</h3>');

    const biologi = blockOf(html, "Biologi");
    expect(biologi).toContain("<dt>Pengumuman hasil</dt>");
    expect(biologi).toContain(row("Minimum peserta", "5 pendaftaran"));
    expect(biologi).toContain(row("Total hadiah", formatRupiah(5000000, "IDR")));
    expect(biologi).toContain(row("Hadiah juara 1", formatRupiah(3000000, "IDR")));
    expect(biologi).toMatch(
      /<h4 class="section-title">Hadiah<\/h4>[\s\S]*Medali emas[\s\S]*Medali perak/,
    );

    const fisika = blockOf(html, "Fisika");
    expect(fisika).toContain(
      `${formatRupiah(50000, "IDR")} sampai ${formatCalendarDate("2027-02-08")}`,
    );
    expect(fisika).toContain("Harga saat ini");

    expect(html).not.toContain("Pembayaran dilakukan di luar Lombakita.");
  });

  it("marks a cancelled cabang", async () => {
    const cancelledFisika = {
      ...FISIKA,
      cancelledAt: new Date("2027-02-16T03:00:00.000Z"),
      cancellationReason: "insufficient_participants",
    };

    const html = await renderPage(hostedWith([BIOLOGI, cancelledFisika]));

    expect(html).toContain(
      '<div class="cluster"><h3 class="section-title">Fisika</h3><span class="status-badge" data-status="closed">Dibatalkan</span></div>',
    );
    expect(blockOf(html, "Fisika")).toContain(row("Pembatalan", "Minimum peserta tidak tercapai."));
  });

  it("shows the only cabang under Detail lomba with no cabang heading", async () => {
    const html = await renderPage(hostedWith([cabangOf({ id: "cat_bio", title: "Biologi" })]));

    expect(html).toContain('<h2 class="section-title">Detail lomba</h2>');
    expect(html).not.toContain('<h2 class="section-title">Cabang lomba</h2>');
    expect(html).not.toContain('<h3 class="section-title">Biologi</h3>');
  });

  it("leaves the prize section, audience and team size to the cabang", async () => {
    const html = await renderPage(
      hostedWith([BIOLOGI, FISIKA], {
        prizes: [
          {
            rankLabel: "Juara 1",
            title: "Piala umum",
            description: null,
            cashAmount: "1000000.00",
            isCertificate: false,
          },
        ],
        prizePoolTotal: 1000000,
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 3,
      }),
    );

    expect(html).not.toContain('<h2 class="section-title">Hadiah</h2>');
    expect(html).not.toContain("Piala umum");
    expect(html).not.toContain('<span class="ui-fact-label">Untuk</span>');
    expect(html).not.toContain('<span class="ui-fact-label">Ukuran tim</span>');
    expect(html).toContain('<span class="ui-fact-label">Lokasi</span>');
  });

  it("shows the cabang fee and the registrant count in the summary", async () => {
    const noMinimum = { ...BIOLOGI, minimumParticipantEntries: null };

    const paidHtml = await renderPage(
      hostedWith([noMinimum, FISIKA], {
        cabangFeeFacts: {
          lowestPriceToday: 50000,
          everyCabangStatesPrice: true,
          statedPricesAllEqual: false,
        },
      }),
    );
    expect(paidHtml).toContain(`Mulai ${formatRupiah(50000, "IDR")}`);
    expect(paidHtml).toContain("Pembayaran online segera hadir.");
    expect(paidHtml).toContain("Terdaftar");

    const freeHtml = await renderPage(
      hostedWith([noMinimum, FISIKA], {
        cabangFeeFacts: {
          lowestPriceToday: 0,
          everyCabangStatesPrice: true,
          statedPricesAllEqual: true,
        },
      }),
    );
    expect(freeHtml).toContain('<p class="detail-fee-free">Gratis</p>');
    expect(freeHtml).not.toContain("Pembayaran online segera hadir.");

    const withMinimumHtml = await renderPage(hostedWith([BIOLOGI, FISIKA]));
    expect(withMinimumHtml).not.toContain("Terdaftar");
  });

  it("lists each contact person with a WhatsApp link, and no Kontak row when there are none", async () => {
    const withContacts = await renderPage(
      hostedWith([BIOLOGI], {
        contacts: [
          {
            id: "kontak-1",
            name: "Budi Santoso",
            roleLabel: "Ketua panitia",
            phone: "6281234567890",
          },
          { id: "kontak-2", name: "Sari Dewi", roleLabel: "Sekretaris", phone: "6281298765432" },
        ],
      }),
    );

    expect(withContacts).toContain("<dt>Kontak</dt>");
    expect(withContacts).toContain("<strong>Budi Santoso</strong> · Ketua panitia ·");
    expect(withContacts).toContain("<strong>Sari Dewi</strong> · Sekretaris ·");
    expect(withContacts).toContain('href="https://wa.me/6281234567890"');
    expect(withContacts).toContain(">+6281234567890</a>");
    expect(withContacts).toContain('href="https://wa.me/6281298765432"');
    expect(withContacts).toContain(">+6281298765432</a>");

    const withoutContacts = await renderPage(hostedWith([BIOLOGI]));
    expect(withoutContacts).not.toContain("<dt>Kontak</dt>");
  });

  it("renders two contact persons as two list items inside one list", async () => {
    const html = await renderPage(
      hostedWith([BIOLOGI], {
        contacts: [
          {
            id: "kontak-1",
            name: "Budi Santoso",
            roleLabel: "Ketua panitia",
            phone: "6281234567890",
          },
          { id: "kontak-2", name: "Sari Dewi", roleLabel: "Sekretaris", phone: "6281298765432" },
        ],
      }),
    );

    const contactsList = html.match(/<dt>Kontak<\/dt><dd><ul class="stack-xs">([\s\S]*?)<\/ul>/);
    expect(contactsList).not.toBeNull();
    expect(contactsList![1]!.match(/<li>/g)).toHaveLength(2);
  });

  it("names a competition cancelled with its last cabang", async () => {
    const html = await renderPage(
      hostedWith([BIOLOGI, FISIKA], {
        cancelledAt: new Date("2027-02-17T03:00:00.000Z"),
        cancellationReason: "all_cabang_cancelled",
      }),
    );

    expect(html).toContain("Semua cabang lomba dibatalkan.");
  });
});

describe("the city and guidebook link of a hosted competition's page", () => {
  it("shows Kota with the city for an offline competition and not for an online one", async () => {
    const offline = await renderPage(
      hostedWith([BIOLOGI], { location: "offline", locationCity: "Bandung" }),
    );
    const online = await renderPage(hostedWith([BIOLOGI], { location: "online" }));

    expect(offline).toContain('<span class="ui-fact-label">Kota</span>');
    expect(offline).toContain('<span class="ui-fact-value">Bandung</span>');
    expect(online).not.toContain('<span class="ui-fact-label">Kota</span>');
  });

  it("shows Buka buku panduan linking to the stored link, and no row without one", async () => {
    const withLink = await renderPage(
      hostedWith([BIOLOGI], { guidebookUrl: "https://example.com/panduan.pdf" }),
    );
    const withoutLink = await renderPage(hostedWith([BIOLOGI], { guidebookUrl: null }));

    expect(withLink).toContain('<span class="ui-fact-label">Buku panduan</span>');
    expect(withLink).toContain(
      '<a href="https://example.com/panduan.pdf" target="_blank" rel="noopener noreferrer">Buka buku panduan</a>',
    );
    expect(withoutLink).not.toContain("Buka buku panduan");
  });
});

describe("the winners of a hosted competition's page", () => {
  it("shows the winners of a cabang under Pemenang", async () => {
    mocks.winners.mockResolvedValue({
      cat_x: [{ kind: "individual", resultLabel: "Juara 1", name: "Sari Putri Wijaya" }],
    });

    const html = await renderPage(hostedWith([cabangOf({ id: "cat_x" })]));

    expect(html).toContain('<h4 class="section-title">Pemenang</h4>');
    expect(html).toContain("Juara 1");
    expect(html).toContain("Sari Putri Wijaya");
  });

  it("shows a team winner as a team-name button with its members in a hidden list", async () => {
    mocks.winners.mockResolvedValue({
      cat_x: [
        {
          kind: "team",
          resultLabel: "Juara 1",
          teamName: "Tim Garuda",
          memberNames: ["Sari Putri Wijaya", "Budi"],
        },
      ],
    });

    const html = await renderPage(hostedWith([cabangOf({ id: "cat_x" })]));
    const buttonStart = html.indexOf('<button type="button" class="ui-table-link"');
    const teamMarkup = html.slice(buttonStart, html.indexOf("</ul>", buttonStart));

    expect(teamMarkup).toContain('aria-expanded="false"');
    expect(teamMarkup).toContain("<span>Tim Garuda</span>");
    expect(teamMarkup).toMatch(/<ul [^>]*hidden=""/);
    expect(teamMarkup).toContain('aria-label="Anggota tim Tim Garuda"');
    expect(teamMarkup).toContain("Sari Putri Wijaya");
    expect(teamMarkup).toContain("Budi");
  });

  it("shows no winners block for a cabang without lines", async () => {
    mocks.winners.mockResolvedValue({ cat_other: [] });

    const html = await renderPage(hostedWith([cabangOf({ id: "cat_x" })]));

    expect(html).not.toContain("Pemenang");
  });

  it("reads the winners once for the competition id, and only for a competition that holds cabang", async () => {
    await renderPage(hostedWith([cabangOf({ id: "cat_x" })]));
    expect(mocks.winners).toHaveBeenCalledTimes(1);
    expect(mocks.winners).toHaveBeenCalledWith("competition-1");

    mocks.winners.mockClear();
    await renderPage(hostedWith([]));
    expect(mocks.winners).not.toHaveBeenCalled();
  });

  it("carries no structured-data block", async () => {
    mocks.winners.mockResolvedValue({
      cat_x: [{ kind: "individual", resultLabel: "Juara 1", name: "Sari Putri Wijaya" }],
    });

    const html = await renderPage(hostedWith([cabangOf({ id: "cat_x" })]));

    expect(html).not.toContain("application/ld+json");
  });
});
