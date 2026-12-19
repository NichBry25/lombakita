// @vitest-environment node

// The competition page of a repost, for a signed-in viewer and for a visitor who is not signed in,
// of a taken-down repost and of an address that moved. The page is rendered for real; only the
// services it reads and the two client controls it mounts are doubles.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type {
  PublicRepostDetail,
  PublicRepostTeaser,
  RepostCategoryView,
} from "@/server/reposts/repost-public-read";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  competition: vi.fn(),
  listCompetitions: vi.fn(),
  repostDetail: vi.fn(),
  repostTeaser: vi.fn(),
  isTakenDown: vi.fn(),
  redirectTarget: vi.fn(),
  permanentRedirect: vi.fn(),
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
  permanentRedirect: (address: string) => {
    mocks.permanentRedirect(address);
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mocks.session }));
vi.mock("@/server/competitions/competition-public-service", () => ({
  getPublicCompetitionDetail: mocks.competition,
  listPublicCompetitions: mocks.listCompetitions,
}));
vi.mock("@/server/reposts/repost-public-read", () => ({
  getPublicRepostDetail: mocks.repostDetail,
  getPublicRepostTeaser: mocks.repostTeaser,
  isTakenDownRepostAt: mocks.isTakenDown,
  findRedirectTarget: mocks.redirectTarget,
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
vi.mock("@/components/competitions/repost-takedown-request-dialog", () => ({
  RepostTakedownRequestButton: (props: { competitionId: string; contacts: unknown[] }) => (
    <button
      data-competition-id={props.competitionId}
      data-contacts={JSON.stringify(props.contacts)}
    >
      Minta penurunan
    </button>
  ),
}));
vi.mock("./detail-actions", () => ({ DetailActions: () => null }));
vi.mock("./save-button", () => ({ SaveButton: () => <span>SAVE</span> }));

import CompetitionDetailPage from "./page";

const FUTURE_CLOSE = new Date("2099-12-01T16:59:00.000Z");
const PAST_CLOSE = new Date("2020-12-01T16:59:00.000Z");
const REGISTRATION_URL = "https://lomba.example/daftar/uji";
const NOTICE_WITHOUT_LINK_REMINDER =
  "Lombakita menampilkan ulang info dari unggahan penyelenggara tanpa menambah atau mengurangi klaim penyelenggara, dan tidak mengelola pendaftarannya. Info bisa berubah sewaktu-waktu di pihak penyelenggara, dan Lombakita tidak bertanggung jawab atas perubahan tersebut.";
const LINK_REMINDER = "Selalu cek tautan resmi penyelenggara.";
const NOTICE = `${NOTICE_WITHOUT_LINK_REMINDER} ${LINK_REMINDER}`;
const NO_LINK_LINE =
  "Tautan pendaftaran tidak tersedia. Cari cara mendaftar langsung dari penyelenggara.";

const COMPETITION: PublicCompetitionDetail = {
  id: "competition-1",
  slug: "lomba-uji",
  title: "Lomba Uji Cabang",
  description: "Deskripsi lomba uji.",
  channel: "staff_repost",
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
    slug: "lombakita",
    name: "Nama Ruang Rumah",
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

const CATEGORY: RepostCategoryView = {
  id: "cat_1",
  title: "Cabang Satu",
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
};

const REPOST: PublicRepostDetail = {
  organizerLine: "Himpunan Uji",
  organizerWebsiteUrl: null,
  sourcePlatform: "instagram",
  sourcePlatformOther: null,
  sourceAccount: "@himpunanuji",
  sourceTakenOn: "2026-12-01",
  originalPostUrl: "https://instagram.com/p/uji",
  registrationUrl: REGISTRATION_URL,
  guidebookUrl: null,
  location: "online",
  locationCity: null,
  claimedAt: null,
  images: [{ id: "image-1", position: 0, previewUrl: "https://files.test/poster.png" }],
  contacts: [{ id: "contact-1", name: "Sari Panitia", phone: "081234567890", roleLabel: "Humas" }],
  categories: [CATEGORY],
};

const TEASER: PublicRepostTeaser = {
  organizerLine: "Himpunan Uji",
  locationCity: null,
  claimedAt: null,
  hasRegistrationLink: true,
  firstPosterId: "image-1",
  takedownContacts: [{ id: "contact-1", name: "Sari Panitia", roleLabel: "Humas" }],
  categories: [
    {
      id: "cat_1",
      title: "Cabang Satu",
      registrationEndAt: FUTURE_CLOSE,
      registrationEndHasTime: false,
      audience: ["umum"],
      mode: "individual",
      feeState: "free",
      feeBasis: null,
      todayPrice: 0,
      prizeTotalAmount: null,
      topics: ["olympiad"],
    },
  ],
};

const SIGNED_IN = { user: { id: "user-42", role: "candidate", verifiedRoles: ["candidate"] } };
const SIGN_IN_PATH =
  "/auth/login?callbackUrl=%2Fcompetitions%2Flombakita%2Flomba-uji&amp;sendiri=1";

const RAIL_ITEM = {
  id: "competition-2",
  slug: "lomba-lain",
  title: "Lomba Lain",
  description: "Lomba lain.",
  primaryTopic: "olympiad",
  mode: "individual",
  location: null,
  minTeamSize: null,
  maxTeamSize: null,
  registrationStartAt: null,
  registrationEndAt: FUTURE_CLOSE,
  eventStartAt: null,
  eventEndAt: null,
  resultAnnouncementAt: null,
  cancelledAt: null,
  hasPublishedResult: false,
  publishedAt: null,
  createdAt: new Date("2026-05-01T00:00:00.000Z"),
  updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  isFeatured: false,
  institutionSlug: "lombakita",
  institutionName: "Himpunan Lain",
  institutionLogoUrl: null,
  channel: "hosted",
  categoryCount: 0,
  coverImageUrl: null,
};

const renderPage = async (session: unknown = SIGNED_IN): Promise<string> => {
  mocks.session.mockResolvedValueOnce(session);
  const element = await CompetitionDetailPage({
    params: Promise.resolve({ institutionSlug: "lombakita", slug: "lomba-uji" }),
  });
  return renderToStaticMarkup(element);
};

// The opening tag of every anchor whose visible text is the one given.
const anchorTagsNamed = (html: string, text: string): string[] =>
  [...html.matchAll(/(<a [^>]*>)([\s\S]*?)<\/a>/g)]
    .filter((match) => match[2]?.replace(/<[^>]*>/g, "").trim() === text)
    .map((match) => match[1] ?? "");

// True when a disabled button carries exactly this text.
const hasDisabledButtonNamed = (html: string, text: string): boolean =>
  [...html.matchAll(/<button ([^>]*)>([\s\S]*?)<\/button>/g)].some(
    (match) =>
      /\bdisabled\b/.test(match[1] ?? "") && match[2]?.replace(/<[^>]*>/g, "").trim() === text,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.competition.mockResolvedValue(COMPETITION);
  mocks.repostDetail.mockResolvedValue(REPOST);
  mocks.repostTeaser.mockResolvedValue(TEASER);
  mocks.isTakenDown.mockResolvedValue(false);
  mocks.redirectTarget.mockResolvedValue(null);
  mocks.listCompetitions.mockResolvedValue({ data: [] });
  mocks.reviewSummary.mockResolvedValue({ count: 0, averageStars: null });
  mocks.reviews.mockResolvedValue([]);
  mocks.verificationSummary.mockResolvedValue(null);
  mocks.isHost.mockResolvedValue(false);
  mocks.hasReported.mockResolvedValue(false);
  mocks.winners.mockResolvedValue({});
});

describe("the winners of a repost page", () => {
  it("a repost page does not read the winners", async () => {
    await renderPage();

    expect(mocks.winners).not.toHaveBeenCalled();
  });
});

describe("the cabang lomba of a repost page", () => {
  it("shows one cabang in a Detail lomba section with no Cabang lomba heading", async () => {
    const html = await renderPage();

    expect(html).toContain("Detail lomba");
    expect(html).not.toContain("Cabang lomba");
    expect(html).not.toContain("Cabang Satu");
  });

  it("shows two cabang as two blocks in position order", async () => {
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [CATEGORY, { ...CATEGORY, title: "Cabang Dua" }],
    });

    const html = await renderPage();

    expect(html).toContain("Cabang lomba");
    expect(html.indexOf("Cabang Satu")).toBeGreaterThan(-1);
    expect(html.indexOf("Cabang Dua")).toBeGreaterThan(html.indexOf("Cabang Satu"));
  });

  it("shows Tidak disebut for a cabang with no submission deadline", async () => {
    const html = await renderPage();

    expect(html).toMatch(/Batas pengumpulan karya<\/dt><dd>Tidak disebut<\/dd>/);
  });
});

describe("what a repost page leaves out", () => {
  it("renders no registration button, no review section and no verification section", async () => {
    const html = await renderPage();

    expect(html).not.toContain("Daftar lomba");
    expect(html).not.toContain("Ulasan");
    expect(html).not.toContain("Institusi terverifikasi");
    expect(html).not.toContain("Belum terverifikasi");
    expect(html).not.toContain("register-sticky-bar");
    expect(mocks.reviewSummary).not.toHaveBeenCalled();
    expect(mocks.reviews).not.toHaveBeenCalled();
    expect(mocks.reviewEligibility).not.toHaveBeenCalled();
    expect(mocks.verificationSummary).not.toHaveBeenCalled();
  });

  it("never names the poster's account or the house workspace", async () => {
    const html = await renderPage();

    expect(html).not.toContain("Nama Ruang Rumah");
    expect(html).toContain("Himpunan Uji");
  });

  it("renders a Lainnya dari rail for a repost of another workspace", async () => {
    mocks.listCompetitions.mockResolvedValue({ data: [RAIL_ITEM] });

    const html = await renderPage();

    expect(html).toContain("Lainnya dari Himpunan Uji");
    expect(html).toContain("Lomba Lain");
  });

  it("renders no Lainnya dari rail and no organiser link for a repost of the house workspace", async () => {
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      organizer: { ...COMPETITION.organizer, isHouseWorkspace: true },
    });
    mocks.listCompetitions.mockResolvedValue({ data: [RAIL_ITEM] });

    const html = await renderPage();

    expect(html).not.toContain("Lainnya dari");
    expect(html).not.toContain('href="/institution/lombakita"');
  });
});

describe("the takedown request of a repost page", () => {
  it("renders Minta penurunan for a signed-out reader with the contacts by name and role", async () => {
    const html = await renderPage(null);

    expect(html).toContain("Minta penurunan");
    expect(html).toContain('data-competition-id="competition-1"');
    expect(html).toContain(
      'data-contacts="[{&quot;id&quot;:&quot;contact-1&quot;,&quot;name&quot;:&quot;Sari Panitia&quot;,&quot;roleLabel&quot;:&quot;Humas&quot;}]"',
    );
  });
});

describe("the claim link of a repost page", () => {
  const houseCompetition = {
    ...COMPETITION,
    organizer: { ...COMPETITION.organizer, isHouseWorkspace: true },
  };

  it("renders Ini lomba saya to a signed-out reader of a repost in the house workspace", async () => {
    mocks.competition.mockResolvedValue(houseCompetition);

    const html = await renderPage(null);

    expect(anchorTagsNamed(html, "Ini lomba saya")).toHaveLength(1);
    expect(html).toContain('href="/klaim/competition-1"');
  });

  it("renders Ini lomba saya on a claimed repost that sits in a workspace", async () => {
    mocks.repostTeaser.mockResolvedValue({ ...TEASER, claimedAt: new Date("2026-12-02") });

    const html = await renderPage(null);

    expect(anchorTagsNamed(html, "Ini lomba saya")).toHaveLength(1);
  });

  it("renders no claim link on a repost a workspace posted under its own name", async () => {
    const html = await renderPage(null);

    expect(html).not.toContain("Ini lomba saya");
    expect(html).not.toContain("/klaim/");
  });
});

describe("a repost page for a visitor who is not signed in", () => {
  const HIDDEN_VALUES = [
    REGISTRATION_URL,
    "081234567890",
    "https://instagram.com/p/uji",
    "@himpunanuji",
    "Deskripsi lomba uji.",
    "https://files.test/poster.png",
  ];
  const HIDDEN_LABELS = [
    "Situs penyelenggara",
    "Sumber info",
    "Tautan unggahan asli",
    "Buku panduan",
    "Deskripsi",
    "Kontak",
    "Batas pengumpulan karya",
    "Hadiah juara 1",
    "Daftar di situs penyelenggara",
  ];

  // The competition read is shared with the full page, so the description and the guidebook link
  // do reach the page function. The other values prove only that the full read is not rendered.
  it("shows no outside link, no contact number, no description and no sharp poster", async () => {
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      guidebookUrl: "https://panduan.example/buku-uji.pdf",
      organizer: { ...COMPETITION.organizer, websiteUrl: "https://situs-penyelenggara.example" },
    });

    const html = await renderPage(null);

    expect(html).not.toContain("Deskripsi lomba uji.");
    expect(html).not.toContain("https://panduan.example/buku-uji.pdf");
    expect(html).not.toContain("https://situs-penyelenggara.example");
    for (const hidden of HIDDEN_VALUES) expect(html).not.toContain(hidden);
    for (const label of HIDDEN_LABELS) expect(html).not.toContain(`>${label}<`);
  });

  it("gives a suspended account with a live session the short page", async () => {
    const html = await renderPage({
      user: { ...SIGNED_IN.user, suspendedAt: "2026-12-10T00:00:00.000Z" },
    });

    expect(html).not.toContain(REGISTRATION_URL);
    expect(html).not.toContain("081234567890");
    expect(anchorTagsNamed(html, "Masuk untuk mendaftar")).toHaveLength(1);
    expect(mocks.repostDetail).not.toHaveBeenCalled();
  });

  it("shows two cabang under their titles, and the city of a Lomba held in a place", async () => {
    mocks.competition.mockResolvedValue({ ...COMPETITION, location: "offline" });
    mocks.repostTeaser.mockResolvedValue({
      ...TEASER,
      locationCity: "Bandung",
      categories: [TEASER.categories[0]!, { ...TEASER.categories[0]!, title: "Cabang Dua" }],
    });

    const html = await renderPage(null);

    expect(html).toContain("Cabang lomba");
    expect(html).not.toContain("Detail lomba");
    expect(html.indexOf("Cabang Dua")).toBeGreaterThan(html.indexOf("Cabang Satu"));
    expect(html).toMatch(/Kota<\/dt><dd>Bandung<\/dd>/);
  });

  it("says Gambar: Tidak disebut for a repost with no poster", async () => {
    mocks.repostTeaser.mockResolvedValue({ ...TEASER, firstPosterId: null });

    const html = await renderPage(null);

    expect(html).toContain("Gambar: Tidak disebut");
    expect(html).not.toContain("blurred-poster");
  });

  it("hands the takedown form the contacts by name and role, and shows the organiser's rail", async () => {
    mocks.listCompetitions.mockResolvedValue({ data: [RAIL_ITEM] });

    const html = await renderPage(null);

    expect(html).toContain(
      'data-contacts="[{&quot;id&quot;:&quot;contact-1&quot;,&quot;name&quot;:&quot;Sari Panitia&quot;,&quot;roleLabel&quot;:&quot;Humas&quot;}]"',
    );
    expect(html).toContain("Lainnya dari Himpunan Uji");
    expect(html).toContain("Lomba Lain");
  });

  it("never reads the full repost", async () => {
    await renderPage(null);

    expect(mocks.repostTeaser).toHaveBeenCalledWith("competition-1");
    expect(mocks.repostDetail).not.toHaveBeenCalled();
  });

  it("shows the organiser, the place and the opening facts of the cabang", async () => {
    const html = await renderPage(null);

    expect(html).toMatch(/Penyelenggara<\/dt><dd>.*Himpunan Uji/);
    expect(html).toMatch(/Lokasi<\/dt><dd>Online<\/dd>/);
    expect(html).toMatch(/Biaya<\/dt><dd>Gratis<\/dd>/);
    expect(html).toMatch(/Total hadiah<\/dt><dd>Tidak disebut<\/dd>/);
    expect(html).toContain('class="status-badge">Repost<');
    expect(html).toContain(NOTICE_WITHOUT_LINK_REMINDER);
    expect(html).not.toContain(LINK_REMINDER);
  });

  it("names the organiser without a link to the institution page", async () => {
    const html = await renderPage(null);

    expect(html).toMatch(/Penyelenggara<\/dt><dd>Himpunan Uji<\/dd>/);
    expect(html).not.toContain('href="/institution/');
  });

  it("states today's price of a paid cabang with its basis", async () => {
    mocks.repostTeaser.mockResolvedValue({
      ...TEASER,
      categories: [
        { ...TEASER.categories[0]!, feeState: "stated", feeBasis: "per_team", todayPrice: 75000 },
      ],
    });

    const html = await renderPage(null);

    expect(html).toMatch(/Biaya<\/dt><dd>Rp\s?75\.000 per tim<\/dd>/);
  });

  it("shows the first poster through the blurred poster address only", async () => {
    const html = await renderPage(null);

    expect(html).toContain('src="/api/v1/competitions/competition-1/blurred-poster/image-1"');
    expect(html).toContain('alt="Poster Lomba Uji Cabang, disamarkan sampai Anda masuk"');
    expect(html).not.toContain("share-image");
  });

  it("sends the register button and the notice to sign in with the way back to this page", async () => {
    const html = await renderPage(null);

    const registerTags = anchorTagsNamed(html, "Masuk untuk mendaftar");
    expect(registerTags).toHaveLength(1);
    expect(registerTags[0]).toContain(`href="${SIGN_IN_PATH}"`);
    expect(html).toContain(
      "untuk melihat tautan pendaftaran, kontak, buku panduan, dan detail lengkap lomba ini.",
    );
    expect(anchorTagsNamed(html, "Masuk").length).toBeGreaterThanOrEqual(2);
  });

  it("says Pendaftaran ditutup after the Lomba close and offers no sign-in to register", async () => {
    mocks.competition.mockResolvedValue({ ...COMPETITION, registrationEndAt: PAST_CLOSE });

    const html = await renderPage(null);

    expect(anchorTagsNamed(html, "Masuk untuk mendaftar")).toHaveLength(0);
    expect(hasDisabledButtonNamed(html, "Pendaftaran ditutup")).toBe(true);
    expect(html).toContain("untuk melihat kontak, buku panduan, dan detail lengkap lomba ini.");
    expect(html).not.toContain("tautan pendaftaran");
  });

  it("says the register link is not there while a repost with no link is open", async () => {
    mocks.repostTeaser.mockResolvedValue({ ...TEASER, hasRegistrationLink: false });

    const html = await renderPage(null);

    expect(anchorTagsNamed(html, "Masuk untuk mendaftar")).toHaveLength(0);
    expect(hasDisabledButtonNamed(html, "Pendaftaran ditutup")).toBe(false);
    expect(html).toContain(NO_LINK_LINE);
    expect(html).toContain("untuk melihat kontak, buku panduan, dan detail lengkap lomba ini.");
  });

  it("shows no disabled button while registration is open", async () => {
    const html = await renderPage(null);

    expect(hasDisabledButtonNamed(html, "Pendaftaran ditutup")).toBe(false);
  });

  it("answers not found when the repost has no teaser to read", async () => {
    mocks.repostTeaser.mockResolvedValue(null);

    await expect(renderPage(null)).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("a repost page for a signed-in viewer", () => {
  it("shows the register link, the contact number, the description and the sharp poster", async () => {
    const html = await renderPage();

    expect(html).toContain(REGISTRATION_URL);
    expect(html).toContain("081234567890");
    expect(html).toContain("Deskripsi lomba uji.");
    expect(html).toContain("https://files.test/poster.png");
    expect(html).not.toContain("blurred-poster");
    expect(html).not.toContain("Masuk untuk mendaftar");
    expect(mocks.repostTeaser).not.toHaveBeenCalled();
  });

  it("offers a candidate the save and report controls and no sign-in note", async () => {
    const html = await renderPage();

    expect(html).toContain("SAVE");
    expect(html).toContain("REPORT");
    expect(html).not.toContain("untuk menyimpan lomba ini");
    expect(anchorTagsNamed(html, "Masuk")).toHaveLength(0);
  });

  it("offers staff no save control and the host of the repost no report control", async () => {
    const staffHtml = await renderPage({
      user: { id: "ops-1", role: "platform_ops", verifiedRoles: ["platform_ops"] },
    });
    mocks.isHost.mockResolvedValue(true);
    const hostHtml = await renderPage();

    expect(staffHtml).not.toContain("SAVE");
    expect(staffHtml).toContain("REPORT");
    expect(hostHtml).not.toContain("REPORT");
    expect(mocks.hasReported).toHaveBeenCalledTimes(1);
  });

  it("hands the takedown form the contacts without their numbers", async () => {
    const html = await renderPage();

    expect(html).toContain(
      'data-contacts="[{&quot;id&quot;:&quot;contact-1&quot;,&quot;name&quot;:&quot;Sari Panitia&quot;,&quot;roleLabel&quot;:&quot;Humas&quot;}]"',
    );
  });

  it("shows the full page to a signed-in viewer of any role", async () => {
    const html = await renderPage({
      user: { id: "ops-1", role: "platform_ops", verifiedRoles: ["platform_ops"] },
    });

    expect(html).toContain(REGISTRATION_URL);
    expect(html).toContain("081234567890");
  });
});

describe("the way out of a repost page", () => {
  it("leaves for the organiser's registration in a new tab", async () => {
    const html = await renderPage();

    const tags = anchorTagsNamed(html, "Daftar di situs penyelenggara");
    expect(tags).toHaveLength(1);
    expect(tags[0]).toContain(`href="${REGISTRATION_URL}"`);
    expect(tags[0]).toContain('target="_blank"');
    expect(tags[0]).toContain('rel="noopener noreferrer"');
  });

  it("says the register link is not there while a repost with no link is open", async () => {
    mocks.repostDetail.mockResolvedValue({ ...REPOST, registrationUrl: null });

    const html = await renderPage();

    expect(anchorTagsNamed(html, "Daftar di situs penyelenggara")).toHaveLength(0);
    expect(hasDisabledButtonNamed(html, "Pendaftaran ditutup")).toBe(false);
    expect(html).toContain(NO_LINK_LINE);
  });

  it("offers no link and says Pendaftaran ditutup after the Lomba close", async () => {
    mocks.competition.mockResolvedValue({ ...COMPETITION, registrationEndAt: PAST_CLOSE });
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [{ ...CATEGORY, registrationEndAt: PAST_CLOSE }],
    });

    const html = await renderPage();

    expect(anchorTagsNamed(html, "Daftar di situs penyelenggara")).toHaveLength(0);
    expect(html).toContain("Pendaftaran ditutup");
  });

  it("states the notice word for word", async () => {
    const html = await renderPage();

    expect(html).toContain(NOTICE);
  });
});

describe("an address with no live competition", () => {
  it("renders the removed page for a taken-down repost and nothing of the repost", async () => {
    mocks.competition.mockResolvedValue(null);
    mocks.isTakenDown.mockResolvedValue(true);

    const html = await renderPage();

    expect(html).toContain("Info lomba ini sudah diturunkan.");
    expect(html).not.toContain("Himpunan Uji");
    expect(html).not.toContain("Sari Panitia");
    expect(html).not.toContain("Poster");
    expect(mocks.repostDetail).not.toHaveBeenCalled();
  });

  it("redirects a moved address permanently to the current address", async () => {
    mocks.competition.mockResolvedValue(null);
    mocks.redirectTarget.mockResolvedValue({
      institutionSlug: "lombakita",
      competitionSlug: "lomba-baru",
    });

    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.permanentRedirect).toHaveBeenCalledWith("/competitions/lombakita/lomba-baru");
  });

  it("answers not found when nothing moved and nothing was removed", async () => {
    mocks.competition.mockResolvedValue(null);

    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
