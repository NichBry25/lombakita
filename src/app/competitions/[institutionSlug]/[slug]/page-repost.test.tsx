// @vitest-environment node

// The competition page of a repost, for a signed-in viewer and for a visitor who is not signed in,
// of a taken-down repost and of an address that moved. The page is rendered for real; only the
// services it reads and the two client controls it mounts are doubles.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { repostSourcePlatformOptionsOf } from "@/components/reposts/repost-form-options";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import {
  getCompetitionPhaseBadgeStatus,
  getCompetitionPhaseLabel,
} from "@/lib/competitions/competition-phase";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type {
  PublicRepostDetail,
  PublicRepostTeaser,
  RepostCabangView,
} from "@/server/reposts/repost-public-read";
import { readRequestLanguage } from "@/server/language/request-language";
import { formatCalendarDate } from "./repost-category-section";
import { SIGN_IN_PLACEHOLDER_FILLER } from "./sign-in-placeholder";
import { formatTeamSizeText } from "./team-size-utils";

const mocks = vi.hoisted(() => ({
  tintArguments: [] as (string | null)[],
  registerButtons: [] as {
    registrationUrl: string | null;
    registrationInstructions: string | null;
    cabangName: string | null;
  }[],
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
  // The cabang tabs keep the open tab in the address.
  useRouter: () => ({ replace: () => undefined }),
  usePathname: () => "/competitions/lombakita/lomba-uji",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./poster-tint", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./poster-tint")>()),
  usePosterTint: (sourcePath: string | null) => {
    mocks.tintArguments.push(sourcePath);
    return null;
  },
}));
// The real button, recording what each one is handed, because its pop-up text is not in the markup.
vi.mock("./repost-register-button", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./repost-register-button")>();
  return {
    RepostRegisterButton: (props: Parameters<typeof actual.RepostRegisterButton>[0]) => {
      mocks.registerButtons.push(props);
      return <actual.RepostRegisterButton {...props} />;
    },
  };
});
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
const NOTICE =
  "Info ini ditampilkan ulang dari unggahan penyelenggara dan sebagian dibaca dengan bantuan AI. Informasi yang ditampilkan tidak dipastikan akurat. Selalu cek unggahan resmi penyelenggara sebelum mendaftar. Lombakita tidak mengelola pendaftarannya dan tidak bertanggung jawab atas perubahan di pihak penyelenggara.";
const ENGLISH_NOTICE_PARAGRAPH =
  "<p>This info is shown again from the organizer&#x27;s post and was partly read with the help of AI. The information shown is not guaranteed to be accurate. Always check the organizer&#x27;s official post before you register. Lombakita does not run the registration and is not responsible for changes on the organizer&#x27;s side.</p>";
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
  cabangFeeFacts: {
    lowestPriceToday: 0,
    everyCabangStatesPrice: true,
    statedPricesAllEqual: true,
  },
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

const CATEGORY: RepostCabangView = {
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
  description: "Deskripsi lomba uji.",
  minimumParticipantEntries: null,
  resultAnnouncementAt: null,
  cancelledAt: null,
  cancellationReason: null,
  prizes: [],
  registrationUrl: REGISTRATION_URL,
  registrationInstructions: null,
  registrationStartAt: null,
  eventStartAt: null,
  eventEndAt: null,
  location: "online",
  locationCity: null,
  hasOtherPricesToday: false,
};

const REPOST: PublicRepostDetail = {
  organizerLine: "Himpunan Uji",
  organizerWebsiteUrl: null,
  sourcePlatform: "instagram",
  sourcePlatformOther: null,
  sourceAccount: "@himpunanuji",
  sourceTakenOn: "2026-12-01",
  claimedAt: null,
  showsInfoSource: true,
  images: [{ id: "image-1", position: 0, previewUrl: "https://files.test/poster.png" }],
  contacts: [{ id: "contact-1", name: "Sari Panitia", phone: "081234567890", roleLabel: "Humas" }],
  categories: [CATEGORY],
  stages: [],
  guidebooks: [],
};

const TEASER: PublicRepostTeaser = {
  organizerLine: "Himpunan Uji",
  locationCity: null,
  claimedAt: null,
  showsInfoSource: true,
  hasRegistration: true,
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
      topics: ["olympiad"],
      prizes: [],
      registrationStartAt: null,
      eventStartAt: null,
      eventEndAt: null,
      location: "online",
      locationCity: null,
      hasOtherPricesToday: false,
    },
  ],
  stages: [],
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
  return renderToStaticMarkup(<UIPrimitivesProvider>{element}</UIPrimitivesProvider>);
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
  mocks.tintArguments.length = 0;
  mocks.registerButtons.length = 0;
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
  it("shows one cabang across the page with no Cabang lomba heading", async () => {
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [{ ...CATEGORY, title: COMPETITION.title }],
    });

    const html = await renderPage();

    expect(html).toContain('id="ketentuan-heading"');
    expect(html).not.toContain("Cabang lomba");
    expect(html).not.toContain("<dt>Cabang</dt>");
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
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [CATEGORY, { ...CATEGORY, id: "cat_2", title: "Cabang Dua" }],
    });

    const html = await renderPage();

    expect(html).toMatch(/Batas pengumpulan karya<\/dt><dd>Tidak disebut<\/dd>/);
  });
});

const useOnlyCabang = (
  detailPatch: Partial<RepostCabangView>,
  teaserPatch: Partial<PublicRepostTeaser["categories"][number]>,
): void => {
  mocks.repostDetail.mockResolvedValue({
    ...REPOST,
    categories: [{ ...CATEGORY, ...detailPatch }],
  });
  mocks.repostTeaser.mockResolvedValue({
    ...TEASER,
    categories: [{ ...TEASER.categories[0]!, ...teaserPatch }],
  });
};

describe("the one-cabang rows of a repost page", () => {
  it("shows Peserta and Topik as Tidak disebut for a cabang that states neither, signed in and signed out", async () => {
    useOnlyCabang({ audience: null, topics: [] }, { audience: null, topics: [] });

    for (const html of [await renderPage(), await renderPage(null)]) {
      expect(html).toContain("<dt>Peserta</dt><dd>Tidak disebut</dd>");
      expect(html).toContain("<dt>Topik</dt><dd>Tidak disebut</dd>");
    }
  });

  it("shows the topic labels of the only cabang in their order, signed in and signed out", async () => {
    useOnlyCabang({ topics: ["olympiad", "essay"] }, { topics: ["olympiad", "essay"] });
    const topicRow = `<dt>Topik</dt><dd>${getCompetitionTopicLabel("olympiad")}, ${getCompetitionTopicLabel("essay")}</dd>`;

    for (const html of [await renderPage(), await renderPage(null)]) {
      expect(html).toContain(topicRow);
    }
  });

  it("names no cabang on a one-cabang repost whose cabang name is not the lomba title, signed in and signed out", async () => {
    useOnlyCabang({ description: "Rincian yang ditulis penyelenggara." }, {});

    const signedIn = await renderPage();
    const signedOut = await renderPage(null);

    for (const html of [signedIn, signedOut]) {
      expect(html).not.toContain("<dt>Cabang</dt>");
      expect(countOf(html, "Cabang Satu")).toBe(0);
    }
    expect(signedIn).toContain(
      '<p class="detail-hero-description">Rincian yang ditulis penyelenggara.</p>',
    );
    expect(signedIn).not.toContain("<dt>Rincian lomba</dt>");
    expect(signedIn).not.toContain("Deskripsi cabang");
  });
});

describe("what a repost page leaves out", () => {
  it("renders no registration button, no review section and no verification section", async () => {
    const html = await renderPage();

    expect(html).not.toContain("Daftar lomba");
    expect(html).not.toContain("Ulasan");
    expect(html).not.toContain("Institusi terverifikasi");
    expect(html).not.toContain("Belum terverifikasi");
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

describe("the info source of a repost page", () => {
  const renderBothPages = async (showsInfoSource: boolean) => {
    mocks.repostDetail.mockResolvedValue({ ...REPOST, showsInfoSource });
    mocks.repostTeaser.mockResolvedValue({ ...TEASER, showsInfoSource });
    const signedInHtml = await renderPage();
    const signedOutHtml = await renderPage(null);
    return { signedInHtml, signedOutHtml };
  };

  it("a repost the reader made shows no info source, signed in or not", async () => {
    const { signedInHtml, signedOutHtml } = await renderBothPages(false);

    expect(signedInHtml).not.toContain("<dt>Sumber info</dt>");
    expect(signedOutHtml).not.toContain("<dt>Sumber info</dt>");
    expectInOrder(signedInHtml, ["<dt>Situs penyelenggara</dt>", "<dt>Dokumen lomba</dt>"]);
    expectInOrder(signedOutHtml, ["<dt>Situs penyelenggara</dt>", "<dt>Dokumen lomba</dt>"]);
  });

  it("a repost staff typed keeps its info source, signed in or not", async () => {
    const { signedInHtml, signedOutHtml } = await renderBothPages(true);

    expect(signedInHtml).toContain("<dt>Sumber info</dt>");
    expect(signedOutHtml).toContain("<dt>Sumber info</dt>");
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
  const PLACEHOLDER_LABELS = [
    "Situs penyelenggara",
    "Sumber info",
    "Dokumen lomba",
    "Kontak",
    "Batas pengumpulan karya",
  ];
  const ABSENT_LABELS = ["Deskripsi", "Rincian lomba", "Hadiah juara 1", "Daftar di Penyelenggara"];

  // The doubled competition read carries a description and a guidebook link, so this shows the short
  // page renders neither. The other values prove only that the full read is not rendered.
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
    for (const label of PLACEHOLDER_LABELS) {
      expect(html).toContain(`<dt>${label}</dt><dd><span class="sign-in-placeholder">`);
    }
    for (const label of ABSENT_LABELS) expect(html).not.toContain(`>${label}<`);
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

  it("gives an account with no role, deactivated or gone, the short page, and a role the full one", async () => {
    const html = await renderPage({ user: { id: "user-42", verifiedRoles: [] } });

    expect(html).not.toContain(REGISTRATION_URL);
    expect(html).not.toContain("081234567890");
    expect(anchorTagsNamed(html, "Masuk untuk mendaftar")).toHaveLength(1);
    expect(mocks.repostDetail).not.toHaveBeenCalled();

    const fullPage = await renderPage();

    expect(fullPage).toContain(REGISTRATION_URL);
    expect(mocks.repostDetail).toHaveBeenCalledTimes(1);
  });

  it("shows two cabang under their titles, and the city of a Lomba held in a place", async () => {
    const inBandung = {
      ...TEASER.categories[0]!,
      location: "offline" as const,
      locationCity: "Bandung",
    };
    mocks.repostTeaser.mockResolvedValue({
      ...TEASER,
      categories: [inBandung, { ...inBandung, id: "cat_2", title: "Cabang Dua" }],
    });

    const html = await renderPage(null);

    expect(html).toContain("Cabang lomba");
    expect(html).not.toContain("Detail lomba");
    expect(html.indexOf("Cabang Dua")).toBeGreaterThan(html.indexOf("Cabang Satu"));
    expect(html).toMatch(/Tempat<\/dt><dd>Bandung<\/dd>/);
  });

  it("shows the empty poster card for a repost with no poster", async () => {
    mocks.repostTeaser.mockResolvedValue({ ...TEASER, firstPosterId: null });

    const html = await renderPage(null);

    expect(html).toContain("Penyelenggara belum mengunggah poster.");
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

    expect(html).toMatch(/Diselenggarakan oleh[\s\S]*Himpunan Uji/);
    expect(html).toMatch(/Lokasi<\/dt><dd>Online<\/dd>/);
    expect(html).toMatch(/Biaya pendaftaran<\/dt><dd>[\s\S]*?class="detail-fee-free">Gratis</);
    expect(html).not.toContain("<dt>Total hadiah</dt>");
    expect(html).toContain('class="status-badge">Repost<');
    expect(html).toContain(NOTICE);
  });

  it("names the organiser without a link to the institution page", async () => {
    const html = await renderPage(null);

    expect(html).toContain("Diselenggarakan oleh Himpunan Uji");
    expect(html).not.toContain('href="/institution/');
  });

  it("states today's price of a paid cabang with its basis", async () => {
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      cabangFeeFacts: {
        lowestPriceToday: 75000,
        everyCabangStatesPrice: true,
        statedPricesAllEqual: true,
      },
    });
    mocks.repostTeaser.mockResolvedValue({
      ...TEASER,
      categories: [
        { ...TEASER.categories[0]!, feeState: "stated", feeBasis: "per_team", todayPrice: 75000 },
      ],
    });

    const html = await renderPage(null);

    expect(html).toMatch(/Biaya pendaftaran<\/dt><dd>[\s\S]*?Rp\s?75\.000 per tim[\s\S]*?<\/dd>/);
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
    expect(html).toContain("cara mendaftar, kontak, dokumen lomba, dan detail lengkap lomba ini.");
    expect(anchorTagsNamed(html, "Masuk")).toHaveLength(1);
    expect(anchorTagsNamed(html, "Masuk untuk melihat")).toHaveLength(1);
  });

  it("says Pendaftaran ditutup after the Lomba close and offers no sign-in to register", async () => {
    mocks.competition.mockResolvedValue({ ...COMPETITION, registrationEndAt: PAST_CLOSE });

    const html = await renderPage(null);

    expect(anchorTagsNamed(html, "Masuk untuk mendaftar")).toHaveLength(0);
    expect(hasDisabledButtonNamed(html, "Pendaftaran ditutup")).toBe(true);
    expect(html).toContain("kontak, dokumen lomba, dan detail lengkap lomba ini.");
    expect(html).not.toContain("cara mendaftar, kontak");
  });

  it("says the register link is not there while a repost with no link is open", async () => {
    mocks.repostTeaser.mockResolvedValue({ ...TEASER, hasRegistration: false });

    const html = await renderPage(null);

    expect(anchorTagsNamed(html, "Masuk untuk mendaftar")).toHaveLength(0);
    expect(hasDisabledButtonNamed(html, "Pendaftaran ditutup")).toBe(false);
    expect(html).toContain(NO_LINK_LINE);
    expect(html).toContain("kontak, dokumen lomba, dan detail lengkap lomba ini.");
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
    // The shared read of a repost carries no description, so this one is the cabang's.
    mocks.competition.mockResolvedValue({ ...COMPETITION, description: "" });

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

    const tags = anchorTagsNamed(html, "Daftar di Penyelenggara");
    expect(tags).toHaveLength(2);
    for (const tag of tags) {
      expect(tag).toContain(`href="${REGISTRATION_URL}"`);
      expect(tag).toContain('target="_blank"');
      expect(tag).toContain('rel="noopener noreferrer"');
    }
    expect(html).not.toContain("Daftar di situs penyelenggara");
  });

  it("says the register link is not there while a repost with no link is open", async () => {
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [{ ...CATEGORY, registrationUrl: null }],
    });

    const html = await renderPage();

    expect(anchorTagsNamed(html, "Daftar di Penyelenggara")).toHaveLength(0);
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

    expect(anchorTagsNamed(html, "Daftar di Penyelenggara")).toHaveLength(0);
    expect(html).toContain("Pendaftaran ditutup");
  });

  it("states the notice word for word", async () => {
    const html = await renderPage();

    expect(html).toContain(NOTICE);
  });
});

const PAYMENT_OUTSIDE_TEXT = "Pembayaran dilakukan di luar Lombakita.";
const HOUSE_COMPETITION: PublicCompetitionDetail = {
  ...COMPETITION,
  organizer: { ...COMPETITION.organizer, isHouseWorkspace: true },
};

const countOf = (html: string, part: string): number => html.split(part).length - 1;

const expectInOrder = (html: string, parts: string[]): void => {
  let from = 0;
  for (const part of parts) {
    const at = html.indexOf(part, from);
    expect(at, `${part} after index ${from}`).toBeGreaterThan(-1);
    from = at;
  }
};

const ddAfterLabel = (html: string, label: string): string => {
  const match = html.match(new RegExp(`<dt>${label}</dt><dd>([\\s\\S]*?)</dd>`));
  return match?.[1] ?? "";
};

const prizeRowOf = (title: string, description: string) => ({
  rankLabel: null,
  title,
  description,
  cashAmount: null,
  isCertificate: false,
});

// The keys of one cabang that the short read holds.
const teaserCategoryOf = (cabang: RepostCabangView): PublicRepostTeaser["categories"][number] => ({
  id: cabang.id,
  title: cabang.title,
  registrationEndAt: cabang.registrationEndAt,
  registrationEndHasTime: cabang.registrationEndHasTime,
  audience: cabang.audience,
  mode: cabang.mode,
  feeState: cabang.feeState,
  feeBasis: cabang.feeBasis,
  todayPrice: cabang.todayPrice,
  topics: cabang.topics,
  prizes: cabang.prizes,
  registrationStartAt: cabang.registrationStartAt,
  eventStartAt: cabang.eventStartAt,
  eventEndAt: cabang.eventEndAt,
  location: cabang.location,
  locationCity: cabang.locationCity,
  hasOtherPricesToday: cabang.hasOtherPricesToday,
});

const stageCabang = (
  categories: RepostCabangView[],
  guidebooks: PublicRepostDetail["guidebooks"] = [],
): void => {
  mocks.repostDetail.mockResolvedValue({ ...REPOST, categories, guidebooks });
  mocks.repostTeaser.mockResolvedValue({
    ...TEASER,
    categories: categories.map(teaserCategoryOf),
  });
};

const OTHER_REGISTRATION_URL = "https://lomba.example/daftar/lain";
const GUIDEBOOK_URL = "https://panduan.example/buku.pdf";
const COPY_HREF = "/api/v1/competitions/competition-1/guidebook/file-1";
const UPLOADED_FILE = { id: "file-1", uploadedAt: new Date("2026-12-04T18:00:00.000Z") };
const LINK_GUIDEBOOK = { name: "Panduan umum", url: GUIDEBOOK_URL, file: null };
const FILE_GUIDEBOOK = { name: "Panduan esai", url: null, file: UPLOADED_FILE };

const FIRST_CABANG: RepostCabangView = CATEGORY;
const SECOND_CABANG: RepostCabangView = { ...CATEGORY, id: "cat_2", title: "Cabang Dua" };

const cabangSectionOf = (html: string): string => {
  const from = html.indexOf('aria-labelledby="cabang-heading"');
  expect(from).toBeGreaterThan(-1);
  return html.slice(from, html.indexOf("</section>", from));
};

const panelsOf = (html: string): string[] =>
  cabangSectionOf(html).split('role="tabpanel"').slice(1);

const ketentuanOf = (html: string): string => {
  const from = html.indexOf('id="ketentuan-heading"');
  expect(from).toBeGreaterThan(-1);
  return html.slice(from, html.indexOf("</section>", from));
};

const rowLabelsOf = (html: string): string[] =>
  [...html.matchAll(/<dt>([^<]*)<\/dt>/g)].map((match) => match[1] ?? "");

describe("the way to register on a repost page with several cabang", () => {
  it("shows one register button at the top when both cabang share a link", async () => {
    stageCabang([FIRST_CABANG, SECOND_CABANG]);

    const html = await renderPage();

    expect(anchorTagsNamed(html, "Daftar di Penyelenggara")).toHaveLength(2);
    expect(html).toContain("register-sticky-bar");
    expect(anchorTagsNamed(cabangSectionOf(html), "Daftar di Penyelenggara")).toHaveLength(0);
    expect(html).not.toContain("Pilih cabang");
  });

  it("sends the reader to the cabang when the links differ", async () => {
    stageCabang([FIRST_CABANG, { ...SECOND_CABANG, registrationUrl: OTHER_REGISTRATION_URL }]);

    const html = await renderPage();

    const chooseTags = anchorTagsNamed(html, "Pilih cabang");
    expect(chooseTags).toHaveLength(1);
    expect(chooseTags[0]).toContain('href="#cabang-heading"');
    expect(chooseTags[0]).not.toContain("target=");
    expect(html).not.toContain("register-sticky-bar");
    const urls = [REGISTRATION_URL, OTHER_REGISTRATION_URL];
    const panels = panelsOf(html);
    expect(panels).toHaveLength(2);
    for (const [position, panel] of panels.entries()) {
      const tags = anchorTagsNamed(panel, "Daftar di Penyelenggara");
      expect(tags).toHaveLength(1);
      expect(tags[0]).toContain(`href="${urls[position]}"`);
      expect(tags[0]).toContain('target="_blank"');
      expect(tags[0]).toContain('rel="noopener noreferrer"');
      expect(tags[0]).toContain('data-variant="outline"');
    }
    expect(countOf(html, 'data-variant="primary"')).toBe(1);
  });

  it("offers no button in a closed cabang and a sentence in one without a link", async () => {
    stageCabang([
      { ...FIRST_CABANG, registrationEndAt: PAST_CLOSE },
      { ...SECOND_CABANG, registrationUrl: null },
      {
        ...CATEGORY,
        id: "cat_3",
        title: "Cabang Tiga",
        registrationUrl: OTHER_REGISTRATION_URL,
      },
    ]);

    const html = await renderPage();

    const [closed, withoutLink, open] = panelsOf(html);
    expect(anchorTagsNamed(html, "Daftar di Penyelenggara")).toHaveLength(1);
    expect(anchorTagsNamed(open!, "Daftar di Penyelenggara")).toHaveLength(1);
    expect(countOf(html, NO_LINK_LINE)).toBe(1);
    expect(withoutLink).toContain(NO_LINK_LINE);
    const closedBadge = '<span class="status-badge">Pendaftaran ditutup</span>';
    expect(countOf(html, closedBadge)).toBe(1);
    expect(closed).toContain(closedBadge);
  });
});

const EMAIL_TEXT = "Kirim berkas ke surel panitia-uji-unik.";
const FOLLOW_TEXT = "Ikuti akun penyelenggara, lalu komentari unggahan ini.";

// The opening tag of every button whose visible text is the one given.
const buttonTagsNamed = (html: string, text: string): string[] =>
  [...html.matchAll(/(<button [^>]*>)([\s\S]*?)<\/button>/g)]
    .filter((match) => match[2]?.replace(/<[^>]*>/g, "").trim() === text)
    .map((match) => match[1] ?? "");

describe("the way out of a repost page with a text on how to register", () => {
  it("one button and one text when every cabang shares both", async () => {
    const shared = { registrationInstructions: EMAIL_TEXT };
    stageCabang([
      { ...CATEGORY, ...shared },
      { ...CATEGORY, ...shared, id: "cat_2", title: "Cabang Dua" },
    ]);

    const html = await renderPage();

    // The button at the top and its copy on the sticky bar.
    expect(buttonTagsNamed(html, "Daftar di Penyelenggara")).toHaveLength(2);
    expect(anchorTagsNamed(html, "Daftar di Penyelenggara")).toHaveLength(0);
    expect(buttonTagsNamed(cabangSectionOf(html), "Daftar di Penyelenggara")).toHaveLength(0);
    expect(html).not.toContain("Pilih cabang");
    const handed = {
      registrationUrl: REGISTRATION_URL,
      registrationInstructions: EMAIL_TEXT,
      cabangName: null,
    };
    expect(mocks.registerButtons).toEqual([
      expect.objectContaining(handed),
      expect.objectContaining(handed),
    ]);
  });

  it("a button for each cabang when only the texts differ", async () => {
    stageCabang([
      { ...CATEGORY, registrationInstructions: EMAIL_TEXT },
      { ...CATEGORY, id: "cat_2", title: "Cabang Dua", registrationInstructions: FOLLOW_TEXT },
    ]);

    const html = await renderPage();

    const panels = panelsOf(html);
    expect(panels).toHaveLength(2);
    for (const panel of panels) {
      const tags = buttonTagsNamed(panel, "Daftar di Penyelenggara");
      expect(tags).toHaveLength(1);
      expect(tags[0]).toContain('data-variant="outline"');
    }
    expect(anchorTagsNamed(html, "Pilih cabang")).toHaveLength(1);
    expect(html).not.toContain("register-sticky-bar");
    expect(mocks.registerButtons.map((button) => button.cabangName).sort()).toEqual([
      "Cabang Dua",
      "Cabang Satu",
    ]);
    for (const button of mocks.registerButtons) {
      const text = button.cabangName === "Cabang Satu" ? EMAIL_TEXT : FOLLOW_TEXT;
      expect(button.registrationInstructions).toBe(text);
    }
  });

  it("a repost with a text and no link shows the button and never says that no link is available", async () => {
    const worded = { registrationUrl: null, registrationInstructions: EMAIL_TEXT };
    stageCabang([{ ...CATEGORY, ...worded }]);
    const oneCabang = await renderPage();
    stageCabang([CATEGORY, { ...CATEGORY, ...worded, id: "cat_2", title: "Cabang Dua" }]);
    const twoWays = await renderPage();

    expect(buttonTagsNamed(oneCabang, "Daftar di Penyelenggara")).toHaveLength(2);
    expect(oneCabang).not.toContain(NO_LINK_LINE);
    expect(buttonTagsNamed(panelsOf(twoWays)[1]!, "Daftar di Penyelenggara")).toHaveLength(1);
    expect(twoWays).not.toContain(NO_LINK_LINE);
  });

  it("a closed repost shows no text", async () => {
    mocks.competition.mockResolvedValue({ ...COMPETITION, registrationEndAt: PAST_CLOSE });
    const closed = { registrationEndAt: PAST_CLOSE };
    stageCabang([
      { ...CATEGORY, ...closed, registrationInstructions: EMAIL_TEXT },
      {
        ...CATEGORY,
        ...closed,
        id: "cat_2",
        title: "Cabang Dua",
        registrationInstructions: FOLLOW_TEXT,
      },
    ]);

    const html = await renderPage();

    expect(mocks.registerButtons).toEqual([]);
    expect(buttonTagsNamed(html, "Daftar di Penyelenggara")).toHaveLength(0);
    expect(anchorTagsNamed(html, "Daftar di Penyelenggara")).toHaveLength(0);
    for (const hidden of [EMAIL_TEXT, FOLLOW_TEXT, REGISTRATION_URL]) {
      expect(html).not.toContain(hidden);
    }
  });

  it("a signed-out visitor gets neither the text nor a guidebook name", async () => {
    const guidebooks = [{ name: "Panduan-rahasia-unik", url: GUIDEBOOK_URL, file: null }];
    const worded = { ...CATEGORY, registrationInstructions: EMAIL_TEXT };
    mocks.repostDetail.mockResolvedValue({ ...REPOST, categories: [worded], guidebooks });
    mocks.repostTeaser.mockResolvedValue({
      ...TEASER,
      guidebooks,
      categories: [
        { ...teaserCategoryOf(worded), registrationInstructions: EMAIL_TEXT, guidebooks },
      ],
    } as unknown as PublicRepostTeaser);

    const html = await renderPage(null);

    expect(html).not.toContain(EMAIL_TEXT);
    expect(html).not.toContain("Panduan-rahasia-unik");
    expect(mocks.registerButtons).toEqual([]);
  });
});

describe("the values each cabang of a repost shows", () => {
  const ONLINE_TEAM: RepostCabangView = { ...FIRST_CABANG, mode: "team" };
  const IN_BANDUNG: RepostCabangView = {
    ...SECOND_CABANG,
    location: "offline",
    locationCity: "Bandung",
  };

  it("shows the rows of a cabang in order with its own values", async () => {
    stageCabang([ONLINE_TEAM, IN_BANDUNG]);

    const html = await renderPage();

    const [first, second] = panelsOf(html);
    expect(rowLabelsOf(first!)).toEqual([
      "Pendaftaran dibuka",
      "Pendaftaran ditutup",
      "Batas pengumpulan karya",
      "Pengumuman hasil",
      "Lokasi",
      "Peserta",
      "Jenis",
      "Ukuran tim",
      "Biaya",
      "Topik",
      "Deskripsi",
    ]);
    expect(countOf(html, "<dt>Lokasi</dt><dd>Online dan Bandung</dd>")).toBe(1);
    expect(countOf(html, "Online dan Bandung")).toBe(1);
    expect(second).toContain("<dt>Tempat</dt><dd>Bandung</dd>");
    expect(first).not.toContain("<dt>Tempat</dt>");
  });

  it("marks only a closing date with a time as one that can break across lines", async () => {
    stageCabang([{ ...FIRST_CABANG, registrationEndHasTime: true }, SECOND_CABANG]);

    const html = await renderPage();

    const [withTime, dateOnly] = panelsOf(html);
    expect(ddAfterLabel(withTime!, "Pendaftaran ditutup")).toContain(
      '<span class="detail-date-with-time"><time',
    );
    expect(ddAfterLabel(dateOnly!, "Pendaftaran ditutup")).toContain("<time");
    expect(ddAfterLabel(dateOnly!, "Pendaftaran ditutup")).not.toContain("detail-date-with-time");
  });

  it("keeps the line break of a cabang description and marks nothing without one", async () => {
    const twoLines = "Baris pertama.\nBaris kedua.";
    stageCabang([
      { ...FIRST_CABANG, description: twoLines },
      { ...SECOND_CABANG, description: null },
    ]);

    const html = await renderPage();

    const [described, undescribed] = panelsOf(html);
    expect(ddAfterLabel(described!, "Deskripsi")).toBe(
      `<span class="detail-cabang-description">${twoLines}</span>`,
    );
    expect(ddAfterLabel(undescribed!, "Deskripsi")).toBe("Tidak disebut");
  });

  it("shows the guidebook link first and then the uploaded copy", async () => {
    stageCabang([FIRST_CABANG], [LINK_GUIDEBOOK, FILE_GUIDEBOOK]);

    const ketentuan = ketentuanOf(await renderPage());

    expectInOrder(ketentuan, ["Panduan umum", "Panduan esai"]);
    const [copyTag] = anchorTagsNamed(ketentuan, "Panduan esai");
    expect(copyTag).toContain(`href="${COPY_HREF}"`);
    expect(copyTag).toContain('target="_blank"');
    expect(copyTag).toContain('rel="noopener noreferrer"');
    expect(ketentuan).toContain("Panduan esai</a> · diunggah 5 Desember 2026");
  });

  it("three guidebooks stand once, in order, with their names", async () => {
    const third = { name: "Panduan debat", url: "https://panduan.example/debat.pdf", file: null };
    stageCabang([FIRST_CABANG, SECOND_CABANG], [LINK_GUIDEBOOK, FILE_GUIDEBOOK, third]);

    const html = await renderPage();

    for (const panel of panelsOf(html)) {
      expect(rowLabelsOf(panel)).not.toContain("Dokumen lomba");
    }
    expect(countOf(html, "<dt>Dokumen lomba</dt>")).toBe(1);
    const cell = ddAfterLabel(ketentuanOf(html), "Dokumen lomba");
    expect(countOf(cell, "<li>")).toBe(3);
    expectInOrder(cell, ["Panduan umum", "Panduan esai", "Panduan debat"]);
    for (const name of ["Panduan umum", "Panduan esai", "Panduan debat"]) {
      expect(anchorTagsNamed(html, name)).toHaveLength(1);
    }
    expect(anchorTagsNamed(cell, "Panduan debat")[0]).toContain(`href="${third.url}"`);
  });

  it("shows one guidebook as one line without a list, and none as Tidak disebut", async () => {
    stageCabang([FIRST_CABANG], [LINK_GUIDEBOOK]);
    const one = ddAfterLabel(await renderPage(), "Dokumen lomba");
    stageCabang([FIRST_CABANG]);
    const none = ddAfterLabel(await renderPage(), "Dokumen lomba");

    expect(one).not.toContain("<li");
    expect(anchorTagsNamed(one, "Panduan umum")[0]).toContain(`href="${GUIDEBOOK_URL}"`);
    expect(none).toBe("Tidak disebut");
  });

  it("shows the description of the only cabang once and of several cabang in each", async () => {
    mocks.competition.mockResolvedValue({ ...COMPETITION, description: "" });
    const first = { ...FIRST_CABANG, description: "Cerita cabang pertama." };
    stageCabang([first]);

    const oneCabang = await renderPage();

    expect(oneCabang).toContain('<p class="detail-hero-description">Cerita cabang pertama.</p>');
    expect(countOf(oneCabang, "Cerita cabang pertama.")).toBe(1);

    stageCabang([first, { ...SECOND_CABANG, description: "Cerita cabang kedua." }]);
    const twoCabang = await renderPage();

    expect(twoCabang).not.toContain("detail-hero-description");
    expect(countOf(twoCabang, "Cerita cabang pertama.")).toBe(1);
    expect(countOf(twoCabang, "Cerita cabang kedua.")).toBe(1);
  });

  it("shows each prize row once, signed in and signed out, for one cabang and for several", async () => {
    const first = prizeRowOf("Juara 1", "Rp 2.000.000");
    const second = prizeRowOf("Juara 2", "Piala");
    const oneCabang = [{ ...FIRST_CABANG, prizes: [first, second] }];
    const severalCabang = [
      { ...FIRST_CABANG, prizes: [first] },
      { ...SECOND_CABANG, prizes: [second] },
    ];

    for (const categories of [oneCabang, severalCabang]) {
      stageCabang(categories);
      for (const html of [await renderPage(), await renderPage(null)]) {
        expect(countOf(html, "Rp 2.000.000")).toBe(1);
        expect(countOf(html, "Piala")).toBe(1);
        expect(html).not.toContain("<dt>Total hadiah</dt>");
        expect(html).not.toContain("<dt>Hadiah juara 1</dt>");
      }
    }
  });

  it("gives a signed-out visitor no way around the sign-in with several cabang", async () => {
    const submissionDeadlineAt = new Date("2099-10-15T16:59:00.000Z");
    const resultAnnouncementAt = new Date("2099-12-29T17:00:00.000Z");
    const widened = [FIRST_CABANG, SECOND_CABANG].map((cabang, position) => ({
      ...teaserCategoryOf(cabang),
      registrationUrl: `https://lomba.example/daftar/rahasia-${position}`,
      description: `Cerita rahasia ${position}`,
      submissionDeadlineAt,
      resultAnnouncementAt,
    }));
    const guidebooks = [
      {
        name: "Panduan rahasia",
        url: "https://panduan.example/rahasia.pdf",
        file: { id: "berkas-rahasia", uploadedAt: UPLOADED_FILE.uploadedAt },
      },
    ];
    mocks.repostTeaser.mockResolvedValue({
      ...TEASER,
      categories: widened,
      guidebooks,
    } as unknown as PublicRepostTeaser);

    const html = await renderPage(null);

    const hidden = [
      "lomba.example/daftar",
      "panduan.example",
      "berkas-rahasia",
      "Cerita rahasia",
      "Pilih cabang",
      "Salinan buku panduan",
      "15 Oktober 2099",
      "15 Okt 2099",
      "30 Desember 2099",
      "30 Des 2099",
      submissionDeadlineAt.toISOString(),
      resultAnnouncementAt.toISOString(),
    ];
    for (const value of hidden) expect(html).not.toContain(value);
    expect(anchorTagsNamed(html, "Masuk untuk mendaftar")).toHaveLength(1);
  });

  it("names the new places in English", async () => {
    const firstCabang = {
      ...ONLINE_TEAM,
      eventStartAt: new Date("2099-12-09T17:00:00.000Z"),
      eventEndAt: new Date("2099-12-12T16:59:00.000Z"),
    };
    const secondCabang = { ...IN_BANDUNG, registrationUrl: OTHER_REGISTRATION_URL };
    stageCabang([firstCabang, secondCabang], [FILE_GUIDEBOOK]);

    const html = await renderEnglishPage(SIGNED_IN);

    expect(html).toContain("Competition dates");
    expect(html).toContain("<dt>Location</dt><dd>Online and Bandung</dd>");
    expect(html).toContain("Panduan esai</a> · uploaded 5 December 2026");
    expect(anchorTagsNamed(html, "Choose a branch")).toHaveLength(1);
    expect(panelsOf(html)[0]).toMatch(
      />10 December 2099<\/time> to <time [^>]*>12 December 2099<\/time>/,
    );
  });
});

describe("the side card of a repost between two openings", () => {
  const firstOpening = new Date("2020-09-30T17:00:00.000Z");
  const secondOpening = new Date("2099-10-09T17:00:00.000Z");

  it("shows the next opening and not the one that passed, signed in and signed out", async () => {
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      phase: "upcoming",
      registrationStartAt: firstOpening,
    });
    stageCabang([
      { ...FIRST_CABANG, registrationStartAt: firstOpening, registrationEndAt: PAST_CLOSE },
      { ...SECOND_CABANG, registrationStartAt: secondOpening },
    ]);

    for (const html of [await renderPage(), await renderPage(null)]) {
      const sideDate = html.match(/class="detail-side-date">([\s\S]*?)<\/div>/)?.[1] ?? "";
      expect(sideDate).toContain("Pendaftaran dibuka");
      expect(sideDate).toContain(`dateTime="${secondOpening.toISOString()}"`);
      expect(sideDate).not.toContain(`dateTime="${firstOpening.toISOString()}"`);
    }
  });
});

const cabangAt = (
  location: RepostCabangView["location"],
  locationCity: string | null,
  position: number,
): RepostCabangView => ({
  ...CATEGORY,
  id: `cat_${position}`,
  title: `Cabang ${position}`,
  location,
  locationCity,
});

const stagePlaces = (places: [RepostCabangView["location"], string | null][]): void => {
  stageCabang(places.map(([location, city], index) => cabangAt(location, city, index + 1)));
};

describe("the places a repost page names", () => {
  const FIVE_PLACES: [RepostCabangView["location"], string | null][] = [
    ["offline", "Bandung"],
    ["offline", "Medan"],
    ["online", null],
    ["offline", "Surabaya"],
    ["offline", "Solo"],
  ];

  it.each([
    [
      "a city and online",
      [
        ["offline", "Bandung"],
        ["online", null],
      ],
      "Bandung dan Online",
    ],
    [
      "a cabang that states no place",
      [
        ["offline", "Bandung"],
        [null, null],
        ["online", null],
      ],
      "Bandung dan Online",
    ],
    [
      "one city twice",
      [
        ["offline", "Bandung"],
        ["offline", "Bandung"],
        ["online", null],
      ],
      "Bandung dan Online",
    ],
    [
      "a hybrid cabang in a city",
      [
        ["hybrid", "Bandung"],
        ["online", null],
      ],
      "Bandung (Hybrid) dan Online",
    ],
    ["three places", FIVE_PLACES.slice(0, 3), "Bandung, Medan, dan Online"],
    ["five places", FIVE_PLACES, "Bandung, Medan, dan 3 tempat lain"],
  ] as const)("names %s, signed in and signed out", async (_case, places, expected) => {
    stagePlaces(places.map(([location, city]) => [location, city]));

    for (const html of [await renderPage(), await renderPage(null)]) {
      expect(html).toContain(`<dt>Lokasi</dt><dd>${expected}</dd>`);
      expect(html).not.toContain("Berbeda tiap cabang");
    }
  });

  it("names the cities when only they differ, signed in and signed out", async () => {
    stagePlaces([
      ["offline", "Bandung"],
      ["offline", "Medan"],
      ["offline", null],
      ["offline", "Bandung"],
    ]);

    for (const html of [await renderPage(), await renderPage(null)]) {
      expect(html).toContain("<dt>Lokasi</dt><dd>Offline</dd>");
      expect(html).toContain("<dt>Tempat</dt><dd>Bandung dan Medan</dd>");
    }
  });

  it("counts the places it does not name in English", async () => {
    stagePlaces(FIVE_PLACES);

    const html = await renderEnglishPage(SIGNED_IN);

    expect(html).toContain("<dt>Location</dt><dd>Bandung, Medan and 3 other places</dd>");
  });
});

const PAID_CATEGORY: RepostCabangView = {
  ...CATEGORY,
  feeState: "stated",
  feeBasis: null,
  todayPrice: 50000,
  feeWaves: [
    { amount: 50000, endsOn: "2099-01-31", isCurrent: true },
    { amount: 75000, endsOn: null, isCurrent: false },
  ],
};

describe("the hosted layout of a repost page for a signed-in viewer", () => {
  it("draws the hosted band: back link, phase pill, title, description, tags and organiser", async () => {
    // The shared read of a repost carries no description, so this one is the cabang's.
    mocks.competition.mockResolvedValue({ ...COMPETITION, description: "" });

    const html = await renderPage();

    expect(html).toContain('class="brand-band competition-detail-hero"');
    expect(html).toContain('data-topic="olympiad"');
    expect(html).toContain('data-layout="poster"');
    expect(html).toContain('class="content-shell detail-hero-grid"');
    expect(html).toContain('aria-label="Kembali ke Lomba"');
    const phase = "registration_open";
    expect(html).toContain(
      `<span class="status-badge detail-hero-phase" data-status="${getCompetitionPhaseBadgeStatus(phase)}">${getCompetitionPhaseLabel(phase)}</span>`,
    );
    expect(html).toContain("<h1>Lomba Uji Cabang</h1>");
    expect(html).toContain('<p class="detail-hero-description">Deskripsi lomba uji.</p>');
    const tagsRow = html.match(/class="cluster detail-hero-tags">([\s\S]*?)<\/div>/)?.[1] ?? "";
    expectInOrder(tagsRow, [
      ">Repost<",
      `>${getCompetitionTopicLabel("olympiad")}<`,
      `>${getCompetitionModeLabel("individual")}<`,
    ]);
    expect(html).toMatch(
      /Diselenggarakan oleh <a [^>]*href="\/institution\/lombakita"[^>]*>Himpunan Uji<\/a>/,
    );
    expect(html).not.toContain("Terverifikasi");
    expect(html).not.toContain("Belum terverifikasi");
  });

  it("puts the posters on the hero poster card and reads its tint from the share image", async () => {
    const html = await renderPage();

    expect(html).toContain('src="https://files.test/poster.png"');
    expect(html).toContain('alt="Poster Lomba Uji Cabang 1"');
    expect(mocks.tintArguments).toEqual(["/api/v1/competitions/competition-1/share-image/image-1"]);
    expect(html).not.toContain("blurred-poster");
  });

  it("opens the poster whole in a new tab through the poster route", async () => {
    const html = await renderPage();

    const tags = html.match(/<a [^>]*aria-label="Lihat poster di tab baru"[^>]*>/g) ?? [];
    expect(tags).toHaveLength(1);
    expect(tags[0]).toContain('href="/api/v1/competitions/competition-1/poster/image-1"');
    expect(tags[0]).toContain('target="_blank"');
    expect(tags[0]).toContain('rel="noopener noreferrer"');
  });

  it("lays out the body and the side card as a hosted lomba", async () => {
    const html = await renderPage();

    const present = [
      'class="page-shell detail-layout detail-layout-hosted"',
      'class="detail-main detail-main-hosted"',
      'class="detail-facts"',
      '<aside class="detail-side" aria-label="Ringkasan pendaftaran">',
      'class="detail-side-body"',
      'class="detail-side-date"',
      'id="register-actions"',
    ];
    for (const part of present) expect(html).toContain(part);
    const absent = ["detail-cta-rail", "competition-detail-hero-inner", "detail-side-footer"];
    for (const part of absent) expect(html).not.toContain(part);
  });

  // The sticky bar is a form action bar and carries glass-focus itself, so the page without a bar
  // is the one that shows the side card holds none.
  it("has no glass rail when the page carries no sticky bar", async () => {
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [{ ...CATEGORY, registrationUrl: null }],
    });

    const html = await renderPage();

    expect(html).not.toContain("glass-focus");
  });

  it("moves the repost rows into Ketentuan in order, before the notice", async () => {
    const html = await renderPage();

    const ketentuanAt = html.indexOf('id="ketentuan-heading"');
    expect(ketentuanAt).toBeGreaterThan(-1);
    const afterKetentuan = html.slice(ketentuanAt);
    expectInOrder(afterKetentuan, [
      "<dt>Peserta</dt>",
      "<dt>Situs penyelenggara</dt>",
      "<dt>Sumber info</dt>",
      "<dt>Dokumen lomba</dt>",
      "<dt>Kontak</dt>",
    ]);
    expect(html).toContain("<dt>Situs penyelenggara</dt><dd>Tidak disebut</dd>");
    const platforms = repostSourcePlatformOptionsOf(REPOST_FORM_WORDS.id.optionLabels);
    const instagram = platforms.find((option) => option.value === "instagram");
    expect(html).toContain(
      `<dt>Sumber info</dt><dd>Info dari ${instagram?.label} @himpunanuji, diambil ${formatCalendarDate("2026-12-01", "id")}</dd>`,
    );
    expect(html).not.toContain("Tautan unggahan asli");
    const contactsCell = ddAfterLabel(html, "Kontak");
    expect(contactsCell).toContain("Sari Panitia");
    expect(contactsCell).toContain("Humas");
    expect(contactsCell).toContain("081234567890");
    expect(html.indexOf(NOTICE)).toBeGreaterThan(ketentuanAt);
    expect(html).not.toContain("<dt>Penyelenggara</dt>");
    expect(html).not.toContain("<dt>Deskripsi</dt>");
  });

  it("names the platform and the date of a source with no account", async () => {
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      sourceAccount: null,
      sourceTakenOn: "2027-01-03",
    });

    const html = await renderPage();

    expect(html).toContain(
      "<dt>Sumber info</dt><dd>Info dari Instagram, diambil 3 Januari 2027</dd>",
    );
  });

  it.each([
    ["no platform", { sourcePlatform: null }],
    ["no date", { sourceTakenOn: null }],
  ])("states no source for a repost with %s", async (_case, missing) => {
    mocks.repostDetail.mockResolvedValue({ ...REPOST, sourceAccount: null, ...missing });

    const html = await renderPage();

    expect(html).toContain("<dt>Sumber info</dt><dd>Tidak disebut</dd>");
  });

  it("shows the facts of the only cabang: fee and place, and no prize total", async () => {
    const html = await renderPage();

    expect(html).toMatch(/Biaya pendaftaran<\/dt><dd>[\s\S]*?class="detail-fee-free">Gratis</);
    expect(html).not.toContain("<dt>Total hadiah</dt>");
    expect(html).toContain("Lokasi</dt><dd>Online</dd>");
    expect(html).not.toContain("Terdaftar");
    expect(html).not.toContain("Pembayaran online segera hadir.");
    expect(html).not.toContain(PAYMENT_OUTSIDE_TEXT);
  });

  it("lists the price waves of a paid cabang and says payment happens outside Lombakita", async () => {
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      cabangFeeFacts: {
        lowestPriceToday: 50000,
        everyCabangStatesPrice: true,
        statedPricesAllEqual: true,
      },
    });
    mocks.repostDetail.mockResolvedValue({ ...REPOST, categories: [PAID_CATEGORY] });

    const html = await renderPage();

    const feeCell = ddAfterLabel(html, "Biaya pendaftaran");
    expect(feeCell).toContain('class="detail-fee-amount"');
    expect(feeCell).toContain(formatRupiah(50000, "IDR"));
    expect(feeCell).toContain(formatRupiah(75000, "IDR"));
    expect(feeCell).toContain("Harga saat ini");
    expect(countOf(html, PAYMENT_OUTSIDE_TEXT)).toBe(1);
    expect(html).not.toContain("Pembayaran online segera hadir.");
  });

  it("shows the prizes of the only cabang as prize cards", async () => {
    const prize = {
      rankLabel: "Juara 1",
      title: "Uang tunai",
      description: null,
      cashAmount: "1000000",
      isCertificate: true,
    };
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [{ ...CATEGORY, prizes: [prize] }],
    });

    const html = await renderPage();

    expect(html).toContain('id="prizes-heading"');
    expect(html).toContain('class="detail-prize-card"');
    expect(html).toContain("Rp 1.000.000");
  });

  it("draws the Linimasa with the dates of the only cabang", async () => {
    const registrationStartAt = new Date("2099-10-01T01:00:00.000Z");
    const eventStartAt = new Date("2099-12-10T01:00:00.000Z");
    mocks.competition.mockResolvedValue({ ...COMPETITION, registrationStartAt, eventStartAt });
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [
        {
          ...CATEGORY,
          registrationStartAt,
          eventStartAt,
          submissionDeadlineAt: new Date("2099-12-05T16:59:00.000Z"),
        },
      ],
    });

    const html = await renderPage();

    expect(html).toContain('id="linimasa-heading"');
    expectInOrder(html, [
      "Pendaftaran dibuka",
      "Pendaftaran ditutup",
      "Batas pengumpulan karya",
      "Pelaksanaan",
    ]);
    expect(html).not.toContain("Batas pendaftaran");
  });

  it("prints no clock time for a repost start and a date-only close", async () => {
    const registrationStartAt = new Date("2099-11-30T17:00:00.000Z");
    mocks.competition.mockResolvedValue({ ...COMPETITION, registrationStartAt });
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [{ ...CATEGORY, registrationStartAt }],
    });

    const html = await renderPage();

    // The machine-readable dateTime attributes end in ":00.000Z", which a reader never sees.
    const shownText = html.replace(/dateTime="[^"]*"/g, "");
    expect(shownText).toContain("Pendaftaran dibuka");
    expect(shownText).not.toContain("pukul 00.00");
    expect(shownText).not.toContain("00.00");
    expect(shownText).not.toContain("23.59");
  });

  it("keeps a clock time the organiser gave for the close", async () => {
    const closeAt = new Date("2099-12-01T16:00:00.000Z");
    mocks.competition.mockResolvedValue({ ...COMPETITION, registrationEndAt: closeAt });
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [{ ...CATEGORY, registrationEndAt: closeAt, registrationEndHasTime: true }],
    });

    const html = await renderPage();

    const sideDate = html.match(/class="detail-side-date">([\s\S]*?)<\/div>/)?.[1] ?? "";
    expect(sideDate).toContain("23.00");
    expect(html).not.toContain("23.59");
  });

  it("shows three cabang as tabs, each with its own close, fee and topics, and its own result row", async () => {
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [
        { ...CATEGORY, id: "cat_1", title: "Cabang Satu" },
        {
          ...CATEGORY,
          id: "cat_2",
          title: "Cabang Dua",
          feeState: "stated",
          todayPrice: 25000,
          feeWaves: [{ amount: 25000, endsOn: null, isCurrent: true }],
          topics: ["essay"],
        },
        {
          ...CATEGORY,
          id: "cat_3",
          title: "Cabang Tiga",
          registrationEndAt: new Date("2099-11-01T16:59:00.000Z"),
        },
      ],
    });

    const html = await renderPage();

    expect(html).toContain('id="cabang-heading"');
    expectInOrder(html, ["Cabang Satu", "Cabang Dua", "Cabang Tiga"]);
    expect(html).toContain(formatRupiah(25000, "IDR"));
    expect(html).toContain(getCompetitionTopicLabel("essay"));
    expect(html).toContain(PAYMENT_OUTSIDE_TEXT);
    expect(countOf(html, "<dt>Pengumuman hasil</dt>")).toBe(3);
  });

  it("puts Laporkan, Minta penurunan and Ini lomba saya in one row under the side card", async () => {
    mocks.competition.mockResolvedValue(HOUSE_COMPETITION);

    const html = await renderPage();

    expect(html).toContain('class="detail-side-stack"');
    const asideStart = html.indexOf("<aside");
    const asideEnd = html.indexOf("</aside>");
    const linksAt = html.indexOf('class="detail-side-links"');
    expect(linksAt).toBeGreaterThan(asideEnd);
    const linksRow = html.slice(linksAt);
    for (const text of ["REPORT", "Minta penurunan", "Ini lomba saya"]) {
      expect(linksRow).toContain(text);
      expect(html.slice(asideStart, asideEnd)).not.toContain(text);
    }
  });

  it("carries the organiser's register link on a sticky bar", async () => {
    const html = await renderPage();

    expect(html).toContain("register-sticky-bar");
    const tags = anchorTagsNamed(html, "Daftar di Penyelenggara");
    expect(tags).toHaveLength(2);
    for (const tag of tags) {
      expect(tag).toContain(`href="${REGISTRATION_URL}"`);
      expect(tag).toContain('target="_blank"');
      expect(tag).toContain('rel="noopener noreferrer"');
    }
  });

  it("shows no sticky bar when the repost has no register link or has closed", async () => {
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [{ ...CATEGORY, registrationUrl: null }],
    });
    const withoutLinkHtml = await renderPage();
    mocks.competition.mockResolvedValue({ ...COMPETITION, registrationEndAt: PAST_CLOSE });
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [{ ...CATEGORY, registrationEndAt: PAST_CLOSE }],
    });

    const closedHtml = await renderPage();

    expect(withoutLinkHtml).not.toContain("register-sticky-bar");
    expect(closedHtml).not.toContain("register-sticky-bar");
  });
});

describe("the hosted layout of a repost page for a visitor who is not signed in", () => {
  const BLURRED_POSTER = "/api/v1/competitions/competition-1/blurred-poster/image-1";

  it("keeps every hidden value of DEC-0348 out of the signed-out page", async () => {
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      guidebookUrl: "https://panduan.example/buku-uji.pdf",
      eligibilityNote: "Syarat rahasia uji",
      contacts: [{ id: "c-9", name: "Kontak Uji", roleLabel: "Panitia", phone: "089911112222" }],
      prizes: [
        {
          rankLabel: "Juara 1",
          title: "Hadiah Rahasia Uji",
          description: null,
          cashAmount: "7654321",
          isCertificate: false,
        },
      ],
      rounds: [
        {
          title: "Babak Rahasia Uji",
          description: null,
          startsAt: null,
          endsAt: null,
          platformLabel: null,
        },
      ],
      organizer: {
        ...COMPETITION.organizer,
        websiteUrl: "https://situs-penyelenggara.example",
        about: "Tentang rahasia uji",
        socialLinks: [{ platform: "instagram", url: "https://sosial.example/uji" }],
      },
    });
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      organizerWebsiteUrl: "https://situs-repost.example",
      categories: [CATEGORY],
      guidebooks: [{ name: "Panduan", url: "https://panduan-repost.example", file: null }],
    });

    const html = await renderPage(null);

    const hidden = [
      REGISTRATION_URL,
      "081234567890",
      "089911112222",
      "https://instagram.com/p/uji",
      "@himpunanuji",
      "Deskripsi lomba uji.",
      "https://files.test/poster.png",
      "https://panduan.example/buku-uji.pdf",
      "https://panduan-repost.example",
      "https://situs-penyelenggara.example",
      "https://situs-repost.example",
      "https://sosial.example/uji",
      "Tentang rahasia uji",
      "Syarat rahasia uji",
      "Hadiah Rahasia Uji",
      "7.654.321",
      "Babak Rahasia Uji",
      "share-image",
    ];
    for (const value of hidden) expect(html).not.toContain(value);
    expect(mocks.repostDetail).not.toHaveBeenCalled();
    for (const argument of mocks.tintArguments) {
      expect(argument === null || argument.includes("blurred-poster")).toBe(true);
      expect(argument ?? "").not.toContain("share-image");
    }
  });

  it("keeps out what a widened teaser read would carry", async () => {
    const widenedTeaser = {
      ...TEASER,
      registrationUrl: REGISTRATION_URL,
      categories: [
        {
          ...TEASER.categories[0]!,
          feeWaves: [{ amount: 98765, endsOn: null, isCurrent: true }],
          description: "Deskripsi cabang rahasia",
          submissionDeadlineAt: new Date("2099-11-20T16:59:00.000Z"),
          mode: "team",
          minTeamSize: 2,
          maxTeamSize: 9,
          prizeFirstAmount: 4444444,
          prizes: [{ title: "Piala Rahasia" }],
        },
      ],
    } as unknown as PublicRepostTeaser;
    mocks.repostTeaser.mockResolvedValue(widenedTeaser);

    const html = await renderPage(null);

    const hidden = [
      REGISTRATION_URL,
      formatRupiah(98765, "IDR"),
      "Deskripsi cabang rahasia",
      formatRupiah(4444444, "IDR"),
      formatTeamSizeText(2, 9, "id"),
    ];
    for (const value of hidden) expect(html).not.toContain(value);
  });

  it("draws each hidden place of the only cabang as a blurred placeholder with Masuk untuk melihat", async () => {
    const html = await renderPage(null);

    const rowLabels = [
      "Batas pengumpulan karya",
      "Situs penyelenggara",
      "Sumber info",
      "Dokumen lomba",
      "Kontak",
    ];
    for (const label of rowLabels) {
      expect(html).toContain(`<dt>${label}</dt><dd><span class="sign-in-placeholder">`);
    }
    expect(html).not.toContain("Tautan unggahan asli");
    expect(html).toContain('<p class="detail-hero-description"><span class="sign-in-placeholder">');
    expect(countOf(html, 'class="sign-in-placeholder"')).toBe(6);
    expect(countOf(html, `aria-hidden="true">${SIGN_IN_PLACEHOLDER_FILLER}<`)).toBe(6);
    expect(countOf(html, SIGN_IN_PLACEHOLDER_FILLER)).toBe(6);
    const promptTags = anchorTagsNamed(html, "Masuk untuk melihat");
    expect(promptTags).toHaveLength(1);
    expect(promptTags[0]).toContain(`href="${SIGN_IN_PATH}"`);
    const promptAt = html.indexOf(promptTags[0]!);
    const articleAt = html.indexOf("<article");
    const firstPlaceholderInArticle = html.indexOf('class="sign-in-placeholder"', articleAt);
    expect(promptAt).toBeGreaterThan(articleAt);
    expect(promptAt).toBeLessThan(firstPlaceholderInArticle);
    expect(html.slice(promptAt)).toContain(
      "cara mendaftar, kontak, dokumen lomba, dan detail lengkap lomba ini.",
    );
  });

  it("draws the team size and the price waves of the only cabang as placeholders and shows its prizes", async () => {
    mocks.competition.mockResolvedValue({
      ...COMPETITION,
      cabangFeeFacts: {
        lowestPriceToday: 75000,
        everyCabangStatesPrice: true,
        statedPricesAllEqual: true,
      },
    });
    mocks.repostTeaser.mockResolvedValue({
      ...TEASER,
      categories: [
        {
          ...TEASER.categories[0]!,
          mode: "team",
          feeState: "stated",
          feeBasis: "per_team",
          todayPrice: 75000,
          prizes: [prizeRowOf("Juara 1", "Rp 3.000.000")],
        },
      ],
    });

    const html = await renderPage(null);

    expect(html).toContain('<dt>Ukuran tim</dt><dd><span class="sign-in-placeholder">');
    const prizesAt = html.indexOf('id="prizes-heading"');
    expect(prizesAt).toBeGreaterThan(-1);
    const prizesSection = html.slice(prizesAt, html.indexOf("</section>", prizesAt));
    expect(prizesSection).not.toContain('class="sign-in-placeholder"');
    expect(prizesSection).toContain('class="detail-prize-card"');
    expect(prizesSection).toContain("Rp 3.000.000");
    const feeCell = ddAfterLabel(html, "Biaya pendaftaran");
    expect(feeCell).toContain(`${formatRupiah(75000, "IDR")} per tim`);
    expect(feeCell).toContain('class="sign-in-placeholder"');
    expect(feeCell).toContain(PAYMENT_OUTSIDE_TEXT);
    expect(html).not.toContain("<dt>Total hadiah</dt>");
  });

  it("draws each hidden place of a cabang tab as a placeholder and shows its opening facts", async () => {
    mocks.repostTeaser.mockResolvedValue({
      ...TEASER,
      categories: [
        TEASER.categories[0]!,
        {
          ...TEASER.categories[0]!,
          id: "cat_2",
          title: "Cabang Dua",
          mode: "team",
          feeState: "stated",
          todayPrice: 75000,
        },
      ],
    });

    const html = await renderPage(null);

    expect(html).toContain('id="cabang-heading"');
    expectInOrder(html, ["Cabang Satu", "Cabang Dua"]);
    for (const label of ["Batas pengumpulan karya", "Pengumuman hasil", "Deskripsi"]) {
      expect(countOf(html, `<dt>${label}</dt><dd><span class="sign-in-placeholder">`)).toBe(2);
    }
    expect(html).not.toContain("<dt>Hadiah juara 1</dt>");
    expect(countOf(html, '<dt>Ukuran tim</dt><dd><span class="sign-in-placeholder">')).toBe(1);
    expect(countOf(html, "<dt>Biaya</dt><dd>Gratis</dd>")).toBe(1);
    expect(countOf(html, `<dt>Biaya</dt><dd>${formatRupiah(75000, "IDR")}</dd>`)).toBe(1);
    const topicLabel = getCompetitionTopicLabel("olympiad");
    expect(countOf(html, `<dt>Topik</dt><dd>${topicLabel}</dd>`)).toBe(2);
  });

  it("draws the same hosted layout with the blurred poster, a sign-in button and no sticky bar", async () => {
    const html = await renderPage(null);

    expect(html).toContain('class="brand-band competition-detail-hero"');
    expect(html).toContain('class="page-shell detail-layout detail-layout-hosted"');
    expect(html).toContain('<aside class="detail-side" aria-label="Ringkasan pendaftaran">');
    expect(html).toContain('class="detail-side-stack"');
    expect(html).toContain(`src="${BLURRED_POSTER}"`);
    expect(html).toContain('alt="Poster Lomba Uji Cabang, disamarkan sampai Anda masuk"');
    expect(html).not.toContain('aria-label="Lihat poster di tab baru"');
    expect(html).not.toContain("/api/v1/competitions/competition-1/poster/");
    expect(mocks.tintArguments).toEqual([BLURRED_POSTER]);
    const registerTags = anchorTagsNamed(html, "Masuk untuk mendaftar");
    expect(registerTags).toHaveLength(1);
    expect(registerTags[0]).toContain(`href="${SIGN_IN_PATH}"`);
    const registerActionsAt = html.indexOf('id="register-actions"');
    expect(html.indexOf(registerTags[0]!)).toBeGreaterThan(registerActionsAt);
    expect(html).not.toContain("register-sticky-bar");
    expect(html).toContain("Diselenggarakan oleh Himpunan Uji");
    expect(html).not.toContain('href="/institution/');
    const tagsRow = html.match(/class="cluster detail-hero-tags">([\s\S]*?)<\/div>/)?.[1] ?? "";
    expect(tagsRow).toContain(">Repost<");
    expect(tagsRow).toContain(`>${getCompetitionTopicLabel("olympiad")}<`);
    expect(html).toContain("Lokasi</dt><dd>Online</dd>");
  });

  it("puts Laporkan, Minta penurunan and Ini lomba saya under the side card for a signed-out visitor", async () => {
    mocks.competition.mockResolvedValue(HOUSE_COMPETITION);

    const html = await renderPage(null);

    const asideStart = html.indexOf("<aside");
    const asideEnd = html.indexOf("</aside>");
    const linksAt = html.indexOf('class="detail-side-links"');
    expect(linksAt).toBeGreaterThan(asideEnd);
    const reportTags = anchorTagsNamed(html, "Laporkan");
    expect(reportTags).toHaveLength(1);
    expect(reportTags[0]).toContain(`href="${SIGN_IN_PATH}"`);
    const linksRow = html.slice(linksAt);
    for (const text of ["Laporkan", "Minta penurunan", "Ini lomba saya"]) {
      expect(linksRow).toContain(text);
      expect(html.slice(asideStart, asideEnd)).not.toContain(text);
    }
  });

  it("prints no clock time on the signed-out page for a date-only repost", async () => {
    const registrationStartAt = new Date("2099-11-30T17:00:00.000Z");
    mocks.competition.mockResolvedValue({ ...COMPETITION, registrationStartAt });
    mocks.repostTeaser.mockResolvedValue({
      ...TEASER,
      categories: [{ ...TEASER.categories[0]!, registrationStartAt }],
    });

    const html = await renderPage(null);

    expect(html).toContain("Pendaftaran dibuka");
    expect(html).not.toContain("pukul 00.00");
    expect(html).not.toContain("23.59");
  });

  it("shows no reviews and no verified mark on the signed-out page", async () => {
    const html = await renderPage(null);

    expect(html).not.toContain('id="reviews-heading"');
    expect(html).not.toContain("detail-organizer-verified");
    expect(html).not.toContain("detail-organizer-unverified");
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

  it("redirects a moved address to the current English address for a reader in English", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
    mocks.competition.mockResolvedValue(null);
    mocks.redirectTarget.mockResolvedValue({
      institutionSlug: "lombakita",
      competitionSlug: "lomba-baru",
    });

    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.permanentRedirect).toHaveBeenCalledWith("/en/competitions/lombakita/lomba-baru");
  });

  it("answers not found when nothing moved and nothing was removed", async () => {
    mocks.competition.mockResolvedValue(null);

    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

const renderEnglishPage = async (
  session: unknown,
  listCompetitions: (query: {
    institutionSlug?: string;
  }) => Promise<{ data: unknown[] }> = async () => ({ data: [RAIL_ITEM] }),
): Promise<string> => {
  vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
  mocks.session.mockResolvedValueOnce(session);
  mocks.listCompetitions.mockImplementation(listCompetitions);
  const element = await CompetitionDetailPage({
    params: Promise.resolve({ institutionSlug: "lombakita", slug: "lomba-uji" }),
  });
  return renderToStaticMarkup(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>{element}</UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

describe("the repost page in English", () => {
  it("names its band, rows, register button, claim link and rail in English", async () => {
    // The shared read of a repost carries no description, so this one is the cabang's.
    mocks.competition.mockResolvedValue({ ...COMPETITION, description: "" });
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      claimedAt: new Date("2026-12-02T00:00:00.000Z"),
      categories: [{ ...CATEGORY, description: "Rincian uji." }],
    });

    const html = await renderEnglishPage(SIGNED_IN);

    expect(html).toContain("Organized by <");
    expect(html).toContain('aria-label="Competition summary"');
    expect(html).toContain('<h2 id="linimasa-heading" class="section-title">Timeline</h2>');
    expect(html).toContain('<p class="detail-hero-description">Rincian uji.</p>');
    expect(html).not.toContain("<dt>Competition details</dt>");
    expect(html).toContain(
      "<dt>Info source</dt><dd>Info from Instagram @himpunanuji, retrieved on 1 December 2026</dd>",
    );
    expect(anchorTagsNamed(html, "Register with the organizer").length).toBeGreaterThan(0);
    expect(anchorTagsNamed(html, "This is my competition")).toHaveLength(1);
    expect(html).toContain('<h2 class="section-title">More from Himpunan Uji</h2>');
    expect(html).toContain(ENGLISH_NOTICE_PARAGRAPH);
  });

  it("names the platform and the date of a source with no account in English", async () => {
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      sourceAccount: null,
      sourceTakenOn: "2027-01-03",
    });

    const html = await renderEnglishPage(SIGNED_IN);

    expect(html).toContain(
      "<dt>Info source</dt><dd>Info from Instagram, retrieved on 3 January 2027</dd>",
    );
  });

  it("names the basis of a fee before the date its price ends", async () => {
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [{ ...PAID_CATEGORY, feeBasis: "per_person" }],
    });

    const html = await renderEnglishPage(SIGNED_IN);

    expect(html.replaceAll("<!-- -->", "")).toContain(
      `${formatRupiah(50000, "IDR", "en")} per person until <time dateTime="2099-01-31">31 January 2099</time>`,
    );
  });

  it("links the organizer at its English address outside the house workspace", async () => {
    const html = await renderEnglishPage(SIGNED_IN);

    expect(html).toContain('href="/en/institution/lombakita"');
    expect(html).not.toContain('href="/institution/lombakita"');
  });

  it("says in English that a repost has no registration link", async () => {
    mocks.repostDetail.mockResolvedValue({
      ...REPOST,
      categories: [{ ...CATEGORY, registrationUrl: null }],
    });

    const html = await renderEnglishPage(SIGNED_IN);

    expect(html).toContain(
      "No registration link is available. Ask the organizer directly how to register.",
    );
  });

  it("answers a taken-down repost in English", async () => {
    mocks.competition.mockResolvedValue(null);
    mocks.isTakenDown.mockResolvedValue(true);

    const html = await renderEnglishPage(SIGNED_IN);

    expect(html).toContain("<h1>This competition info has been taken down.</h1>");
    expect(anchorTagsNamed(html, "See other competitions")).toHaveLength(1);
  });
});

describe("the repost page for a signed-out reader in English", () => {
  it("names the sign-in places, the blurred poster and the rail in English", async () => {
    // Only the rail by topic has an item, because a rail item is never drawn twice.
    const topicRailOnly = async (query: { institutionSlug?: string }) => ({
      data: query.institutionSlug ? [] : [RAIL_ITEM],
    });
    const html = await renderEnglishPage(null, topicRailOnly);

    expect(anchorTagsNamed(html, "Sign in to register")).toHaveLength(1);
    expect(anchorTagsNamed(html, "Sign in to see")).toHaveLength(1);
    expect(html).toContain(
      "how to register, contact details, the competition documents and full details of this competition.",
    );
    expect(html).toContain('alt="Poster of Lomba Uji Cabang, blurred until you sign in"');
    expect(html).toContain('aria-hidden="true">Available after you sign in to Lombakita<');
    expect(html).toContain("<dt>Info source</dt>");
    expect(html).toContain('<h2 class="section-title">Similar competitions</h2>');
    expect(html).toContain(ENGLISH_NOTICE_PARAGRAPH);
  });

  it("returns a reader who signs in to the English address of the repost", async () => {
    const html = await renderEnglishPage(null);

    expect(anchorTagsNamed(html, "Sign in to register")[0]).toContain(
      'href="/auth/login?callbackUrl=%2Fen%2Fcompetitions%2Flombakita%2Flomba-uji&amp;sendiri=1"',
    );
  });
});

const renderIn = (language: "id" | "en", session: unknown): Promise<string> =>
  language === "id" ? renderPage(session) : renderEnglishPage(session);

const sideDateBoxOf = (html: string): string =>
  html.match(/class="detail-side-date">([\s\S]*?)<\/div>/)?.[1] ?? "";

const VISITORS = [
  { visitor: "signed in", session: SIGNED_IN },
  { visitor: "signed out", session: null },
];

const LANGUAGE_WORDS = [
  { language: "id" as const, place: "Tempat", from: "Mulai", finished: "Selesai" },
  { language: "en" as const, place: "Venue", from: "From", finished: "Finished" },
];

const PAGE_CASES = LANGUAGE_WORDS.flatMap((words) =>
  VISITORS.map((visitor) => ({ ...words, ...visitor })),
);

const VENUE = "Aula Utama Kampus Uji";
const STAGE = { title: "Babak Penyisihan", startDate: "2099-12-08", endDate: "2099-12-09" };

const PRICED_AT_VENUE: RepostCabangView = {
  ...CATEGORY,
  feeState: "stated",
  feeWaves: [
    { amount: 50000, endsOn: "2099-11-05", name: "Early Bird", isCurrent: true },
    { amount: 100000, endsOn: "2099-11-20", name: "Normal", isCurrent: true },
  ],
  todayPrice: 50000,
  hasOtherPricesToday: true,
  location: "offline",
  locationCity: VENUE,
  submissionDeadlineAt: new Date("2099-12-05T16:59:00.000Z"),
  submissionDeadlineHasTime: false,
  resultAnnouncementAt: new Date("2099-12-24T17:00:00.000Z"),
};

const stagePricedRepost = (): void => {
  mocks.competition.mockResolvedValue({
    ...COMPETITION,
    description: "",
    location: "offline",
    locationCity: VENUE,
    resultAnnouncementAt: PRICED_AT_VENUE.resultAnnouncementAt,
    cabangFeeFacts: {
      lowestPriceToday: 50000,
      everyCabangStatesPrice: true,
      statedPricesAllEqual: false,
    },
  });
  mocks.repostDetail.mockResolvedValue({
    ...REPOST,
    categories: [PRICED_AT_VENUE],
    stages: [STAGE],
  });
  mocks.repostTeaser.mockResolvedValue({
    ...TEASER,
    categories: [teaserCategoryOf(PRICED_AT_VENUE)],
    stages: [STAGE],
  });
};

describe("the stages, the place and the named prices of a repost page", () => {
  it.each(PAGE_CASES)(
    "shows the stage, the place and the from-word to a $visitor visitor in $language",
    async ({ language, session, place, from }) => {
      stagePricedRepost();

      const html = await renderIn(language, session);

      expect(html).toContain(`<span class="detail-linimasa-label">${STAGE.title}</span>`);
      expect(html).toContain(`<dt>${place}</dt><dd>${VENUE}</dd>`);
      expect(html).toContain(`${from} ${formatRupiah(50000, "IDR", language)}`);
    },
  );

  it.each(LANGUAGE_WORDS)(
    "lists every price with its name and its last day to a signed-in reader in $language",
    async ({ language }) => {
      stagePricedRepost();

      const html = await renderIn(language, SIGNED_IN);

      expect(html).toContain('<strong class="detail-fee-name">Early Bird</strong>');
      expect(html).toContain('<strong class="detail-fee-name">Normal</strong>');
      expect(html).toContain(`<time dateTime="2099-11-05">`);
      expect(html).toContain(`<time dateTime="2099-11-20">`);
      expect(html).toContain("2099-12-24T17:00:00.000Z");
      expect(html).toContain("2099-12-05T16:59:00.000Z");
    },
  );

  it("shows a signed-in reader the last day of the last price of a repost, also without a name", async () => {
    stagePricedRepost();
    stageCabang([
      {
        ...PRICED_AT_VENUE,
        feeWaves: [{ amount: 50000, endsOn: "2099-11-20", name: null, isCurrent: true }],
        hasOtherPricesToday: false,
      },
    ]);

    const html = await renderIn("id", SIGNED_IN);

    expect(html).toContain(`<time dateTime="2099-11-20">`);
  });

  it.each(LANGUAGE_WORDS)(
    "gives a signed-out reader in $language no price name, result date or submission deadline",
    async ({ language }) => {
      stagePricedRepost();

      const html = await renderIn(language, null);

      expect(html).not.toContain("Early Bird");
      expect(html).not.toContain("2099-12-24");
      expect(html).not.toContain("2099-12-05");
    },
  );
});

describe("a price of 0 in the signed-out tab of a cabang", () => {
  it.each([
    { language: "id" as const, label: "Biaya", free: "Gratis" },
    { language: "en" as const, label: "Fee", free: "Free" },
  ])("reads $free in $language", async ({ language, label, free }) => {
    const priced = { ...TEASER.categories[0]!, feeState: "stated" as const, todayPrice: 0 };
    mocks.repostTeaser.mockResolvedValue({
      ...TEASER,
      categories: [priced, { ...priced, id: "cat_2", title: "Cabang Dua" }],
    });

    const html = await renderIn(language, null);

    expect(countOf(html, `<dt>${label}</dt><dd>${free}</dd>`)).toBe(2);
  });
});

const LAST_KNOWN_DAY_END = new Date("2021-03-09T16:59:00.000Z");

const stageFinishedRepost = (): void => {
  const over: RepostCabangView = {
    ...CATEGORY,
    registrationEndAt: PAST_CLOSE,
    resultAnnouncementAt: new Date("2021-03-08T17:00:00.000Z"),
  };
  mocks.competition.mockResolvedValue({
    ...COMPETITION,
    registrationEndAt: PAST_CLOSE,
    resultAnnouncementAt: over.resultAnnouncementAt,
    lastKnownDayAt: LAST_KNOWN_DAY_END,
    phase: "finished",
    ctaState: "closed",
  });
  stageCabang([over]);
};

describe("the side card of a finished repost", () => {
  it.each(LANGUAGE_WORDS)(
    "shows a signed-in reader in $language the last known day",
    async ({ language, finished }) => {
      stageFinishedRepost();

      const sideDate = sideDateBoxOf(await renderIn(language, SIGNED_IN));

      expect(sideDate).toContain(`<p class="detail-side-label">${finished}</p>`);
      expect(sideDate).toContain(`dateTime="${LAST_KNOWN_DAY_END.toISOString()}"`);
    },
  );

  it.each(LANGUAGE_WORDS)(
    "shows a signed-out reader in $language the close date and never the later dates",
    async ({ language }) => {
      stageFinishedRepost();

      const html = await renderIn(language, null);

      expect(html).not.toContain("2021-03-0");
      expect(sideDateBoxOf(html)).toContain(`dateTime="${PAST_CLOSE.toISOString()}"`);
    },
  );
});
