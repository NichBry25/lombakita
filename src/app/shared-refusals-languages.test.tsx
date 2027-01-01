// @vitest-environment jsdom
//
// A sentence that any route can send, drawn on one screen of each area and driven through the
// controls that can receive it. fetch and the services of the server page are the only doubles.

import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import {
  CompetitionEditorPartsContext,
  type ReportCompetitionEditorPart,
} from "@/components/institution/competition-editor-parts";
import { CompetitionContactsEditor } from "@/components/institution/competition-contacts-editor";
import { InstitutionCompetitionDetailShell } from "@/components/institution/institution-competition-detail-shell";
import { RepostClaimQueue, type ClaimQueueItem } from "@/components/admin/repost-claim-queue";
import { RepostForm } from "@/components/reposts/repost-form";
import { EMPTY_REPOST_FORM_VALUES } from "@/components/reposts/repost-form-values";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";
import type { OwnerProfileResponse } from "@/server/user-profile/profile-core";
import { FeaturedRowForm } from "./admin/featured/featured-row-form";
import CompetitionDetailPage from "./competitions/[institutionSlug]/[slug]/page";
import { DisputeProofFileButton } from "./finance/payments/[paymentId]/dispute-proof-file-button";
import { DeleteNotificationButton } from "./inbox/delete-notification-button";
import { MarkReadButton } from "./inbox/mark-read-button";
import { ProfileEditShell } from "./profile/edit/profile-edit-shell";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  permanentRedirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/competitions/lombakita/lomba-uji",
  useSearchParams: () => new URLSearchParams(),
}));
// The server page is drawn in a DOM, where its server-only modules would refuse to load.
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: () => {} }));
vi.mock("@/server/auth/session", () => ({
  getCurrentSession: vi.fn(async () => ({
    user: { id: "user-42", role: "candidate", verifiedRoles: ["candidate"] },
  })),
}));
vi.mock("@/server/competitions/competition-public-service", () => ({
  getPublicCompetitionDetail: vi.fn(async () => PUBLIC_COMPETITION),
  listPublicCompetitions: vi.fn(async () => ({ data: [] })),
}));
vi.mock("@/server/reposts/repost-public-read", () => ({
  getPublicRepostDetail: vi.fn(async () => REPOST),
  getPublicRepostTeaser: vi.fn(async () => null),
  isTakenDownRepostAt: vi.fn(async () => false),
  findRedirectTarget: vi.fn(async () => null),
}));
vi.mock("@/server/competitions/competition-reviews-service", () => ({
  getMyReview: vi.fn(),
  getReviewSummary: vi.fn(async () => ({ count: 0, averageStars: null })),
  resolveReviewEligibility: vi.fn(),
  listPublicReviews: vi.fn(async () => []),
}));
vi.mock("@/server/saved-competitions/saved-competition-service", () => ({
  isSavedCompetition: vi.fn(async () => false),
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: vi.fn(async () => null),
}));
vi.mock("@/server/competitions/competition-access", () => ({
  isCompetitionHost: vi.fn(async () => false),
}));
vi.mock("@/server/competitions/public-winners-read", () => ({
  loadPublicWinnerLines: vi.fn(async () => ({})),
}));
vi.mock("@/server/competitions/competition-report-service", () => ({
  hasViewerReportedCompetition: vi.fn(async () => false),
}));
vi.mock("./competitions/[institutionSlug]/[slug]/detail-actions", () => ({
  DetailActions: () => null,
}));

const FUTURE_CLOSE = new Date("2099-12-01T16:59:00.000Z");

const PUBLIC_COMPETITION = {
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

const REPOST = {
  organizerLine: "Himpunan Uji",
  organizerWebsiteUrl: null,
  sourcePlatform: "instagram",
  sourcePlatformOther: null,
  sourceAccount: "@himpunanuji",
  sourceTakenOn: "2026-12-01",
  originalPostUrl: "https://instagram.com/p/uji",
  registrationUrl: "https://lomba.example/daftar/uji",
  guidebookUrl: null,
  location: "online",
  locationCity: null,
  claimedAt: null,
  awardingAt: null,
  images: [],
  contacts: [],
  categories: [],
  guidebooks: [],
};

const PROFILE = {
  username: "dimas",
  displayName: { status: "populated", value: "Dimas" },
  bio: { status: "empty", value: null },
  location: { status: "empty", value: null },
  avatarUrl: { status: "empty", value: null },
  bannerUrl: { status: "empty", value: null },
  resume: null,
  collections: {
    experiences: [],
    educations: [],
    certifications: [],
    skills: [],
    socialLinks: [],
  },
} as unknown as OwnerProfileResponse;

const PERSONAL_DATA = {
  fullName: "Dimas Pratama",
  phoneNumber: "081234567890",
  occupation: "college_student" as const,
  dateOfBirth: "2004-05-17",
};

const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString();

const DRAFT = {
  id: "comp_1",
  institutionId: "inst_1",
  slug: "lomba-1",
  title: "Lomba Contoh",
  description: "Deskripsi.",
  status: "draft",
  mode: "individual",
  registrationStartAt: daysFromNow(-30),
  registrationEndAt: daysFromNow(20),
  eventStartAt: daysFromNow(30),
  eventEndAt: daysFromNow(31),
  resultAnnouncementAt: daysFromNow(40),
  minimumParticipantEntries: null,
  participationConfirmedAt: null,
  cancelledAt: null,
  cancellationReason: null,
  publishedAt: null,
  frozenAt: null,
  dateCheckRequiredAt: null,
};

const CLAIM: ClaimQueueItem = {
  id: "claim_1",
  status: "pending",
  method: "staff_check",
  claimAction: "move",
  proofValue: null,
  emailDomainMatchesWebsite: false,
  createdAt: "2027-01-04T03:00:00.000Z",
  documentCount: 0,
  claimantName: "Rani Penyelenggara",
  claimantEmail: "rani@contoh.test",
  target: { displayName: "Himpunan Resmi", publicPath: "/institution/himpunan-resmi" },
  competition: {
    id: "comp_1",
    title: "Lomba Dasar",
    publicPath: "/competitions/lombakita/lomba-dasar",
    channel: "staff_repost",
    sourcePlatform: "other",
    sourceAccount: "@himpunanuji",
    originalPostUrl: "https://instagram.com/p/abc",
    organizerWebsiteUrl: "https://himpunan.test",
  },
  manualRepostMark: null,
  sourceChangedAfterPublishAt: null,
  staffCheck: "Pemeriksaan dasar uji.",
  approvedClaim: null,
  overturnContent: null,
};

const SESSION_ENDED = "Your session has ended. Sign in again, then try again.";

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const refusalOf = (code: string) => jsonResponse(409, { error: { code } });

// Reads answer with the body given, and every other request is refused with the code.
const stubRefusedWrites = (code: string, readBody: unknown = {}) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method && init.method !== "GET" ? refusalOf(code) : jsonResponse(200, readBody),
    ),
  );
};

const show = (element: ReactElement, language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>
          <PageTransitionProvider>{element}</PageTransitionProvider>
        </LanguageChangeQuestionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const repostForm = () => (
  <RepostForm
    heading="Repost"
    competitionId="repost-1"
    status="draft"
    initialValues={{ ...EMPTY_REPOST_FORM_VALUES, title: "Lomba Uji" }}
    apiBasePath="/api/platform-ops/reposts"
    listHref="/repost"
    editHrefBase="/repost"
    poster={null}
  />
);

beforeEach(() => {
  // jsdom has no layout, so it has no scrollIntoView, which the focus on a refused field calls.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(readRequestLanguage).mockResolvedValue("id");
});

describe("one screen of each area on an English page", () => {
  it("the public competition page", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValue("en");
    // The register bar watches its button, and jsdom has no observer.
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    stubRefusedWrites("unauthenticated");
    const page = await CompetitionDetailPage({
      params: Promise.resolve({ institutionSlug: "lombakita", slug: "lomba-uji" }),
    });
    show(page, "en");

    press("Save competition");

    expect(await screen.findByText(SESSION_ENDED)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Lomba Uji Cabang" })).toBeTruthy();
  });

  it("the profile", async () => {
    stubRefusedWrites("unauthenticated");
    show(
      <ProfileEditShell profile={PROFILE} expectedUserId="user-1" personalData={PERSONAL_DATA} />,
      "en",
    );

    press("Save");

    expect(await screen.findByText(SESSION_ENDED)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Public identity" })).toBeTruthy();
  });

  it("the organizer's competition page", async () => {
    stubRefusedWrites("unauthenticated", {
      competition: DRAFT,
      cabang: [],
      withdrawalClosesAt: DRAFT.registrationEndAt,
      hasActiveRegistrations: false,
      participation: null,
      publishReadiness: { canPublish: true, blockers: [] },
    });
    show(
      <InstitutionCompetitionDetailShell
        institutionSlug="seed-academy"
        competitionId="comp_1"
        expectedUserId="org_1"
        initialPublishReadiness={{ canPublish: true, blockers: [] }}
        freezeNotice={null}
        publicLinimasaNodes={null}
        primaryTopic={null}
        nowIso={new Date().toISOString()}
      />,
      "en",
    );
    await screen.findByRole("heading", { level: 1, name: /Lomba Contoh/ });

    press("Delete");
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await screen.findByText(SESSION_ENDED)).toBeTruthy();
  });

  it("the repost form", async () => {
    stubRefusedWrites("unauthenticated");
    show(repostForm(), "en");

    press("Save");

    await waitFor(() =>
      expect(document.getElementById("repost-form-refusal")?.textContent).toContain(SESSION_ENDED),
    );
  });

  it("a staff queue", async () => {
    stubRefusedWrites("unauthenticated", { claims: [CLAIM], total: 1 });
    show(<RepostClaimQueue />, "en");
    await screen.findByRole("heading", { level: 3, name: "Lomba Dasar" });

    press("Approve");
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));

    await waitFor(() =>
      expect(within(dialog).getByRole("alert").textContent).toContain(SESSION_ENDED),
    );
  });
});

describe("a control of its own on an English page", () => {
  it.each([
    [
      "mark as read",
      <MarkReadButton key="read" notificationId="n-1" expectedUserId="u-1" shape="text" />,
      "Mark as read",
    ],
    [
      "delete a notification",
      <DeleteNotificationButton key="remove" notificationId="n-1" expectedUserId="u-1" />,
      "Delete notification",
    ],
    [
      "open a proof of transfer",
      <DisputeProofFileButton key="proof" proofId="proof-1" />,
      "View proof of transfer",
    ],
    [
      "save a featured row",
      <FeaturedRowForm
        key="featured"
        competitionId="comp_1"
        initialIsFeatured={false}
        initialFeaturedOrder={null}
      />,
      "Save",
    ],
  ])("says the sentence of an ended session: %s", async (_name, control, button) => {
    stubRefusedWrites("unauthenticated");
    show(control, "en");

    press(button);

    expect(await screen.findByText(SESSION_ENDED)).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  const casesOf = (rows: [string, string, string][]) =>
    rows.flatMap(([code, indonesian, english]) => [
      { code, language: "id" as const, sentence: indonesian },
      { code, language: "en" as const, sentence: english },
    ]);

  // The codes that any route can send.
  it.each(
    casesOf([
      [
        "session_user_mismatch",
        "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
        "The session has changed to another account. Reload the page and try again.",
      ],
      ["unauthenticated", "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi.", SESSION_ENDED],
      [
        "account_suspended",
        "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
        "Your account is suspended by Lombakita staff.",
      ],
      [
        "account_state_unavailable",
        "Status akun Anda belum bisa diperiksa. Coba lagi beberapa saat.",
        "The status of your account cannot be checked yet. Try again in a moment.",
      ],
      [
        "forbidden",
        "Anda tidak punya akses untuk tindakan ini.",
        "You do not have access to this action.",
      ],
      [
        "mfa_enrolment_required",
        "Aktifkan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
        "Turn on two-step verification first to continue.",
      ],
      [
        "mfa_challenge_required",
        "Selesaikan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
        "Complete two-step verification first to continue.",
      ],
      [
        "rate_limited",
        "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
        "Too many requests. Try again in a few minutes.",
      ],
      [
        "code_without_a_sentence",
        "Gagal menandai notifikasi sebagai dibaca. Coba lagi.",
        "Could not mark the notification as read. Try again.",
      ],
    ]),
  )("marking as read: $code in $language", async ({ code, language, sentence }) => {
    stubRefusedWrites(code);
    show(<MarkReadButton notificationId="n-1" expectedUserId="u-1" shape="text" />, language);

    press(language === "id" ? "Tandai dibaca" : "Mark as read");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each(
    casesOf([
      [
        "competition_not_hosted",
        "Lomba ini dikelola di luar Lombakita. Pendaftaran dan pembayaran dilakukan lewat tautan penyelenggara.",
        "This competition is run outside Lombakita. Registration and payment are done through the organizer's link.",
      ],
    ]),
  )("featuring a competition: $code in $language", async ({ code, language, sentence }) => {
    stubRefusedWrites(code);
    show(
      <FeaturedRowForm
        competitionId="comp_1"
        initialIsFeatured={false}
        initialFeaturedOrder={null}
      />,
      language,
    );

    press(language === "id" ? "Simpan" : "Save");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each(
    casesOf([
      [
        "competition_host_check_pending",
        "Draf terkunci selama pemeriksaan berjalan, tarik permintaan pemeriksaan untuk mengubahnya.",
        "The draft is locked while the check runs. Withdraw the check request to change it.",
      ],
    ]),
  )("saving the contacts: $code in $language", async ({ code, language, sentence }) => {
    const reportPart = vi.fn<ReportCompetitionEditorPart>();
    stubRefusedWrites(code, {
      contacts: [{ name: "Rani", phone: "+6281234567890", roleLabel: "Panitia" }],
      isDraft: true,
      suggestion: null,
    });
    show(
      <CompetitionEditorPartsContext.Provider value={reportPart}>
        <CompetitionContactsEditor competitionId="comp_1" expectedUserId="org_1" />
      </CompetitionEditorPartsContext.Provider>,
      language,
    );
    await act(async () => {});
    const part = reportPart.mock.calls.filter(([key]) => key === "contact").at(-1)?.[1];

    let result: unknown;
    await act(async () => {
      result = await part?.save();
    });

    expect(result).toEqual({ ok: false, errorMessage: sentence });
  });

  it.each(
    casesOf([
      [
        "repost_link_exists",
        "Lomba ini sudah ada di Lombakita.",
        "This competition is already on Lombakita.",
      ],
      [
        "repost_claimed",
        "Repost ini sudah diklaim penyelenggara.",
        "This repost has already been claimed by the organizer.",
      ],
      [
        "repost_registration_closed",
        "Pendaftaran lomba ini sudah ditutup.",
        "Registration for this competition has closed.",
      ],
      ["repost_image_limit", "Maksimal 10 gambar per lomba.", "Up to 10 images per competition."],
      [
        "repost_incomplete",
        "Data lomba belum lengkap. Periksa setiap bagian.",
        "The competition details are incomplete. Check every section.",
      ],
    ]),
  )("saving a repost: $code in $language", async ({ code, language, sentence }) => {
    stubRefusedWrites(code);
    show(repostForm(), language);

    press(language === "id" ? "Simpan" : "Save");

    await waitFor(() =>
      expect(document.getElementById("repost-form-refusal")?.textContent).toContain(sentence),
    );
  });
});
