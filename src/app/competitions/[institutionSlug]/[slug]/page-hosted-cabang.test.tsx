// @vitest-environment node

// The competition page of a hosted competition with cabang. The page is rendered for real; only the
// services it reads and the two client controls it mounts are doubles.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { PublicPrizeView, RepostCategoryView } from "@/server/reposts/repost-public-read";
import { readRequestLanguage } from "@/server/language/request-language";
import { formatCalendarDate } from "./repost-category-section";
import { detailLinimasaNodes, linimasaNodesOf } from "./detail-hosted-parts";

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
  // The cabang tabs keep the open tab in the address.
  useRouter: () => ({ replace: () => undefined }),
  usePathname: () => "/competitions/acme/lomba-uji",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mocks.session }));
vi.mock("@/server/competitions/competition-public-service", () => ({
  getPublicCompetitionDetail: mocks.competition,
  listPublicCompetitions: mocks.listCompetitions,
}));
vi.mock("@/server/reposts/repost-public-read", () => ({
  getPublicRepostDetail: vi.fn(),
  getPublicRepostTeaser: vi.fn(),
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

// The html of one cabang's tab panel. Every panel is in the page, the closed ones hidden.
const panelOf = (html: string, title: string): string => {
  const panels = html.split('role="tabpanel"').slice(1);
  const titles = [...html.matchAll(/role="tab"[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);
  return panels[titles.indexOf(title)] ?? "";
};

// The html of one section of the page, from its opening tag to its close.
const sectionOf = (html: string, marker: string): string => {
  const start = html.indexOf(marker);
  if (start === -1) return "";
  return html.slice(start, html.indexOf("</section>", start));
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
  // The side card's lead: what the date is, then the day.
  const sideDateOf = (html: string): string => {
    const label = /<p class="detail-side-label">([^<]*)<\/p>/.exec(html)?.[1] ?? "";
    const day = /<p class="detail-side-day">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
    return `${label}: ${day.replace(/<[^>]+>/g, "")}`;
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

    expect(sideDateOf(html)).toBe("Cabang terdekat ditutup: 10 Feb 2027");
  });

  it("names the close of the only cabang", async () => {
    const only = cabangOf({ id: "cat_a", registrationEndAt: closing("2027-02-15T16:59:00.000Z") });

    const html = await renderPage(
      hostedWith([only], { registrationEndAt: only.registrationEndAt }),
    );

    expect(sideDateOf(html)).toBe("Batas pendaftaran: 15 Feb 2027");
  });
});

describe("the cabang lomba of a hosted competition's page", () => {
  it("shows several cabang under Cabang lomba, one tab each with its facts", async () => {
    const html = await renderPage(hostedWith([BIOLOGI, FISIKA]));

    expect(html).toContain('<h2 id="cabang-heading" class="section-title">Cabang lomba</h2>');
    expect(html).toMatch(/role="tab"[^>]*>Biologi<\/button>/);
    expect(html).toMatch(/role="tab"[^>]*>Fisika<\/button>/);

    const biologi = panelOf(html, "Biologi");
    expect(biologi).toContain("<dt>Pengumuman hasil</dt>");
    expect(biologi).toContain(row("Minimum peserta", "5 pendaftaran"));
    expect(biologi).toContain(row("Total hadiah", formatRupiah(5000000, "IDR")));
    expect(biologi).toContain(row("Hadiah juara 1", formatRupiah(3000000, "IDR")));
    expect(biologi).toMatch(
      /<h3 class="detail-subheading">Hadiah<\/h3>[\s\S]*Medali emas[\s\S]*Medali perak/,
    );

    const fisika = panelOf(html, "Fisika");
    expect(fisika).toContain(`${formatRupiah(50000, "IDR")} sampai `);
    expect(fisika).toContain(
      `<time dateTime="2027-02-08">${formatCalendarDate("2027-02-08", "id")}</time>`,
    );
    expect(fisika).toContain("Harga saat ini");

    expect(html).not.toContain("Pembayaran dilakukan di luar Lombakita.");
  });

  it("keeps the line break of a description in a cabang tab", async () => {
    const twoLines = "Baris pertama.\nBaris kedua.";

    const html = await renderPage(hostedWith([{ ...BIOLOGI, description: twoLines }, FISIKA]));

    expect(panelOf(html, "Biologi")).toContain(
      row("Deskripsi", `<span class="detail-cabang-description">${twoLines}</span>`),
    );
  });

  it("marks a cancelled cabang", async () => {
    const cancelledFisika = {
      ...FISIKA,
      cancelledAt: new Date("2027-02-16T03:00:00.000Z"),
      cancellationReason: "insufficient_participants",
    };

    const html = await renderPage(hostedWith([BIOLOGI, cancelledFisika]));

    const fisika = panelOf(html, "Fisika");
    expect(fisika).toContain('<span class="status-badge" data-status="closed">Dibatalkan</span>');
    expect(fisika).toContain(row("Pembatalan", "Minimum peserta tidak tercapai."));
  });

  it("shows the only cabang's facts across the page, with no cabang heading, tabs or empty Deskripsi row", async () => {
    const html = await renderPage(hostedWith([cabangOf({ id: "cat_bio", title: "Biologi" })]));

    expect(html).not.toContain("Cabang lomba");
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain(">Biologi<");
    const ketentuan = sectionOf(html, 'aria-labelledby="ketentuan-heading"');
    expect(ketentuan).not.toContain("<dt>Deskripsi</dt>");
    expect(ketentuan).not.toContain("<dt>Deskripsi cabang</dt>");
  });

  it("leaves out the Deskripsi row of Ketentuan when the only cabang has no description", async () => {
    const html = await renderPage(hostedWith([cabangOf({ description: null })]));

    const ketentuan = sectionOf(html, 'aria-labelledby="ketentuan-heading"');
    expect(ketentuan).not.toContain("<dt>Deskripsi</dt>");
    expect(ketentuan).not.toContain("<dt>Deskripsi cabang</dt>");
    expect(ketentuan).not.toContain("Tidak disebut");
    expect(ketentuan).toContain("<dt>Peserta</dt>");
  });

  it("labels the row Deskripsi cabang when the only cabang has a description", async () => {
    const html = await renderPage(hostedWith([cabangOf({ description: "Seleksi daring." })]));

    const ketentuan = sectionOf(html, 'aria-labelledby="ketentuan-heading"');
    expect(ketentuan).toContain("<dt>Deskripsi cabang</dt>");
    expect(ketentuan).toContain("Seleksi daring.");
    expect(ketentuan).not.toContain("<dt>Deskripsi</dt>");
  });

  it("leaves out the row for a blank description", async () => {
    const html = await renderPage(hostedWith([cabangOf({ description: "" })]));

    const ketentuan = sectionOf(html, 'aria-labelledby="ketentuan-heading"');
    expect(ketentuan).not.toContain("<dt>Deskripsi</dt>");
    expect(ketentuan).not.toContain("<dt>Deskripsi cabang</dt>");
  });

  it("puts the label above the value for the smaller facts, in a stacked detail list", async () => {
    const html = await renderPage(
      hostedWith([], { mode: "team", minTeamSize: 2, maxTeamSize: 4, cabangFeeFacts: null }),
    );

    const facts = sectionOf(html, 'class="detail-facts"');
    expect(facts).toContain('<dl class="ui-detail-list detail-facts-more" data-layout="stacked">');
    expect(facts).toContain(
      '<div class="ui-detail-row"><dt>Ukuran tim</dt><dd>2–4 orang</dd></div>',
    );
    expect(facts).not.toContain('<dl class="detail-facts-more">');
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

    const facts = sectionOf(html, 'class="detail-facts"');
    expect(html).not.toContain('id="prizes-heading"');
    expect(html).not.toContain("Piala umum");
    expect(html).not.toContain('id="ketentuan-heading"');
    expect(facts).not.toContain("<dt>Ukuran tim</dt>");
    expect(facts).toContain("<dt>Lokasi</dt>");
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

    expect(offline).toContain(row("Kota", "Bandung"));
    expect(online).not.toContain("<dt>Kota</dt>");
  });

  it("shows Buka buku panduan linking to the stored link, and no row without one", async () => {
    const withLink = await renderPage(
      hostedWith([BIOLOGI], { guidebookUrl: "https://example.com/panduan.pdf" }),
    );
    const withoutLink = await renderPage(hostedWith([BIOLOGI], { guidebookUrl: null }));

    expect(withLink).toContain("<dt>Buku panduan</dt>");
    expect(withLink).toContain(
      '<a href="https://example.com/panduan.pdf" target="_blank" rel="noopener noreferrer">Buka buku panduan</a>',
    );
    expect(withoutLink).not.toContain("Buka buku panduan");
  });
});

describe("the description of a hosted competition's page", () => {
  it("shows no description paragraph and no undefined for a hosted lomba with an empty description", async () => {
    const html = await renderPage(hostedWith([BIOLOGI], { description: "" }));

    expect(html).not.toContain("detail-hero-description");
    expect(html).not.toContain("undefined");
  });
});

describe("the Linimasa of a hosted competition with one cabang", () => {
  const NOW = new Date("2027-02-01T03:00:00.000Z");

  it("puts every date in date order, the undated round last, the close to act on marked", () => {
    const only = cabangOf({
      registrationEndAt: new Date("2027-02-10T16:59:00.000Z"),
      registrationEndHasTime: true,
      submissionDeadlineAt: new Date("2027-03-01T16:59:00.000Z"),
      submissionDeadlineHasTime: true,
      resultAnnouncementAt: new Date("2027-03-10T03:00:00.000Z"),
    });
    const competition = hostedWith([only], {
      registrationStartAt: new Date("2027-01-20T03:00:00.000Z"),
      rounds: [
        {
          title: "Babak final",
          description: null,
          startsAt: new Date("2027-02-20T03:00:00.000Z"),
          endsAt: new Date("2027-02-22T03:00:00.000Z"),
          platformLabel: "Offline",
        },
        {
          title: "Babak tanpa tanggal",
          description: null,
          startsAt: null,
          endsAt: null,
          platformLabel: null,
        },
        {
          title: "Babak penyisihan",
          description: "Seleksi daring.",
          startsAt: new Date("2027-02-12T03:00:00.000Z"),
          endsAt: null,
          platformLabel: "Online",
        },
      ],
    });

    const nodes = linimasaNodesOf(competition, null, NOW);

    expect(nodes.map((node) => node.label)).toEqual([
      "Pendaftaran dibuka",
      "Batas pendaftaran",
      "Babak penyisihan",
      "Babak final",
      "Batas karya",
      "Pengumuman hasil",
      "Babak tanpa tanggal",
    ]);
    expect(nodes.filter((node) => node.isKeyDate).map((node) => node.label)).toEqual([
      "Batas pendaftaran",
    ]);
    expect(nodes.find((node) => node.label === "Babak final")?.endsAt).toBe(
      "2027-02-22T03:00:00.000Z",
    );
  });

  it("names the soonest close when several cabang close on different days", () => {
    const nearest = new Date("2027-02-05T16:59:00.000Z");
    const competition = hostedWith([BIOLOGI, FISIKA]);

    const close = linimasaNodesOf(competition, nearest, NOW).find(
      (node) => node.key === "registration-close",
    );

    expect(close?.label).toBe("Cabang terdekat ditutup");
    expect(close?.at).toBe(nearest.toISOString());
  });
});

describe("the Linimasa the workspace shows for a claimed repost", () => {
  const NOW = new Date("2027-02-01T03:00:00.000Z");
  const DATES = {
    eventStartAt: new Date("2027-02-25T03:00:00.000Z"),
    rounds: [
      {
        title: "Babak penyisihan",
        description: null,
        startsAt: new Date("2027-02-12T03:00:00.000Z"),
        endsAt: null,
        platformLabel: null,
      },
    ],
  };
  const labelsOf = (channel: PublicCompetitionDetail["channel"]): string[] =>
    detailLinimasaNodes({ ...COMPETITION, ...DATES, channel }, NOW).map((node) => node.label);

  it("shows the stages and the event dates of a repost", () => {
    expect(labelsOf("staff_repost")).toEqual([
      "Babak penyisihan",
      "Mulai lomba",
      "Batas pendaftaran",
    ]);
  });

  it("shows the rounds of a hosted competition in place of its event dates", () => {
    expect(labelsOf("hosted")).toEqual(["Babak penyisihan", "Batas pendaftaran"]);
  });
});

describe("the prizes and the reviews of a hosted competition's page", () => {
  it("shows a cash prize by its amount, with its name and its certificate below", async () => {
    const html = await renderPage(
      hostedWith([
        cabangOf({
          prizes: [
            {
              rankLabel: "Juara 1",
              title: "Uang tunai",
              description: "Hadiah utama.",
              cashAmount: "5000000.00",
              isCertificate: true,
            },
            {
              rankLabel: "Juara 2",
              title: "Sertifikat",
              description: null,
              cashAmount: null,
              isCertificate: true,
            },
          ],
        }),
      ]),
    );

    expect(html).toContain('<strong class="detail-prize-value">Rp 5.000.000</strong>');
    expect(html).toContain('<p class="detail-prize-note">+ sertifikat · Hadiah utama.</p>');
    expect(html).toContain('<strong class="detail-prize-value">Sertifikat</strong>');
  });

  it("shows the most upvoted reviews and links to every review when there are more", async () => {
    mocks.reviewSummary.mockResolvedValue({ count: 5, averageStars: 4.5 });
    mocks.reviews.mockResolvedValue(
      [5, 4.5, 4].map((stars, index) => ({
        id: `review-${index + 1}`,
        stars,
        body: `Ulasan ${index + 1}`,
        authorName: `Peserta ${index + 1}`,
        createdAt: new Date("2027-01-01T00:00:00.000Z"),
        upvoteCount: 3 - index,
        upvotedByMe: false,
        writtenByMe: false,
      })),
    );

    const html = await renderPage(hostedWith([BIOLOGI]));

    expect(html).toContain('<strong class="data-text">4.5</strong>');
    expect(html.match(/class="detail-review-item"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="4.5 dari 5 bintang"');
    expect(html).toContain("Lihat semua ulasan (5)");
    expect(html).toContain('href="/competitions/acme/lomba-uji/ulasan"');
  });
});

describe("the winners of a hosted competition's page", () => {
  it("shows the winners of a cabang under Pemenang", async () => {
    mocks.winners.mockResolvedValue({
      cat_x: [{ kind: "individual", resultLabel: "Juara 1", name: "Sari Putri Wijaya" }],
    });

    const html = await renderPage(hostedWith([cabangOf({ id: "cat_x" })]));

    expect(html).toContain('<h2 id="winners-heading" class="section-title">Pemenang</h2>');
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

  it("shows the winners of each cabang inside its own tab when there are several", async () => {
    mocks.winners.mockResolvedValue({
      cat_b: [{ kind: "individual", resultLabel: "Juara 1", name: "Sari Putri Wijaya" }],
    });

    const html = await renderPage(
      hostedWith([
        cabangOf({ id: "cat_a", title: "Biologi" }),
        cabangOf({ id: "cat_b", title: "Fisika" }),
      ]),
    );
    const fisikaPanel = html.slice(html.search(/id="[^"]*-panel-cat_b"/));

    expect(html).toContain('<h3 class="detail-subheading">Pemenang</h3>');
    expect(html.match(/Pemenang/g)).toHaveLength(1);
    expect(fisikaPanel).toContain("Sari Putri Wijaya");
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

describe("the hero band of a hosted competition's page", () => {
  it("draws the hosted band with its phase pill, description, tags, organiser line, verification mark and poster", async () => {
    mocks.verificationSummary.mockResolvedValue({ verificationStatus: "verified" });
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      topics: ["olympiad"],
      mode: "individual",
      organizer: { ...COMPETITION.organizer, logoUrl: "https://files.test/logo.png" },
      images: [{ id: "image-9", position: 0, previewUrl: "https://files.test/hosted.png" }],
    });
    mocks.session.mockResolvedValueOnce(null);
    const element = await CompetitionDetailPage({
      params: Promise.resolve({ institutionSlug: "acme", slug: "lomba-uji" }),
    });
    const html = renderToStaticMarkup(<UIPrimitivesProvider>{element}</UIPrimitivesProvider>);

    const inOrder = [
      'data-topic="olympiad"',
      'data-layout="poster"',
      'class="status-badge detail-hero-phase"',
      "<h1>Lomba Uji Cabang</h1>",
      '<p class="detail-hero-description">Deskripsi lomba uji.</p>',
      'class="cluster detail-hero-tags"',
      getCompetitionTopicLabel("olympiad"),
      getCompetitionModeLabel("individual"),
      '<img src="https://files.test/logo.png" alt=""/>',
      "Diselenggarakan oleh",
      'href="/institution/acme"',
      "Terverifikasi",
      'src="https://files.test/hosted.png"',
    ];
    let previousIndex = -1;
    for (const fragment of inOrder) {
      const index = html.indexOf(fragment, previousIndex + 1);
      expect(index, `${fragment} after index ${previousIndex}`).toBeGreaterThan(previousIndex);
      previousIndex = index;
    }
  });

  it("opens the hosted poster whole in a new tab through the poster route", async () => {
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      images: [{ id: "image-9", position: 0, previewUrl: "https://files.test/hosted.png" }],
    });
    mocks.session.mockResolvedValueOnce(null);
    const element = await CompetitionDetailPage({
      params: Promise.resolve({ institutionSlug: "acme", slug: "lomba-uji" }),
    });
    const html = renderToStaticMarkup(<UIPrimitivesProvider>{element}</UIPrimitivesProvider>);

    const tags = html.match(/<a [^>]*aria-label="Lihat poster di tab baru"[^>]*>/g) ?? [];
    expect(tags).toHaveLength(1);
    expect(tags[0]).toContain('href="/api/v1/competitions/competition-1/poster/image-9"');
    expect(tags[0]).toContain('target="_blank"');
    expect(tags[0]).toContain('rel="noopener noreferrer"');
  });
});

describe("the hosted competition page in English", () => {
  const renderEnglishPage = async (
    competition: PublicCompetitionDetail,
    session: unknown = null,
  ): Promise<string> => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
    mocks.competition.mockResolvedValue(competition);
    mocks.session.mockResolvedValueOnce(session);
    const element = await CompetitionDetailPage({
      params: Promise.resolve({ institutionSlug: "acme", slug: "lomba-uji" }),
    });
    return renderToStaticMarkup(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>{element}</UIPrimitivesProvider>
      </LanguageProvider>,
    );
  };

  it("names its band, facts, timeline, prizes, winners and reviews in English", async () => {
    mocks.winners.mockResolvedValue({
      cat_fis: [
        { kind: "team", resultLabel: "Juara 1", teamName: "Tim Garuda", memberNames: ["Budi"] },
      ],
    });
    const only = {
      ...FISIKA,
      minTeamSize: 2,
      maxTeamSize: null,
      prizes: [{ ...GOLD_AND_SILVER[0]!, isCertificate: true }],
    };

    const html = await renderEnglishPage(hostedWith([only]));

    expect(html).toContain('aria-label="Back to Competitions"');
    expect(html).toContain("Organized by <");
    expect(html).toContain("The organizer has not uploaded a poster yet.</p>");
    expect(html).toContain('<section class="detail-facts" aria-label="Competition summary">');
    expect(html).toContain("<dt>Team size</dt><dd>Min. 2 people</dd>");
    expect(html).toContain('<span class="status-badge">Current price</span>');
    expect(html).toContain('<h2 id="linimasa-heading" class="section-title">Timeline</h2>');
    expect(html).toContain('<span class="detail-linimasa-label">Registration deadline</span>');
    expect(html).toContain('<p class="detail-prize-note">+ certificate</p>');
    expect(html).toContain('aria-label="Members of team Tim Garuda"');
    expect(html).toContain('<p class="muted-copy">No reviews yet.</p>');
    expect(html).toContain('<aside class="detail-side" aria-label="Registration summary">');
  });

  it("links the organizer and the reviews page at their English addresses", async () => {
    mocks.reviewSummary.mockResolvedValue({ count: 5, averageStars: 4.5 });
    mocks.reviews.mockResolvedValue([
      {
        id: "review-1",
        stars: 5,
        body: "Ulasan 1",
        authorName: "Peserta 1",
        createdAt: new Date("2027-01-01T00:00:00.000Z"),
        upvoteCount: 3,
        upvotedByMe: false,
        writtenByMe: false,
      },
    ]);

    const html = await renderEnglishPage(hostedWith([BIOLOGI]));

    expect(html).toContain('href="/en/institution/acme"');
    expect(html).toContain('href="/en/competitions/acme/lomba-uji/ulasan"');
  });

  it("tells the organizer's own owner and staff in English why they cannot register", async () => {
    mocks.isHost.mockResolvedValue(true);
    const hostSession = {
      user: { id: "user-42", role: "recruiter", verifiedRoles: ["recruiter"] },
    };

    const html = await renderEnglishPage(hostedWith([FISIKA]), hostSession);

    expect(html).toContain(
      '<p class="detail-rail-note">You are the owner or a staff member of this competition&#x27;s organizer, so you cannot register for it.</p>',
    );
  });

  it("says why a canceled competition will not take place in English", async () => {
    const html = await renderEnglishPage(
      hostedWith([BIOLOGI], {
        cancelledAt: new Date("2027-02-17T03:00:00.000Z"),
        cancellationReason: "insufficient_participants",
        phase: "cancelled",
      }),
    );

    expect(html).toContain('<h2 id="cancelled-title">Competition canceled</h2>');
    expect(html).toContain("<p>The minimum number of participants was not reached.</p>");
  });
});
