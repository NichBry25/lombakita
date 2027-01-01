// @vitest-environment node

// The registration-detail page of a participant: its tabs, and the notice and the paused panels of
// a competition under staff review. The page is rendered for real. The services it reads, the
// panels, the registration cards, the tab bar and the page header are doubles. Each double prints
// the value the page handed it, and the tab bar double prints every panel under its tab's id.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  COMPETITION_UNDER_REVIEW_BODY,
  COMPETITION_UNDER_REVIEW_TITLE,
} from "@/lib/competitions/competition-freeze-copy";
import { logger } from "@/lib/logger";

const mocks = vi.hoisted(() => ({
  requireRolePage: vi.fn(),
  getView: vi.fn(),
  listDocumentRequests: vi.fn(),
  loadPayment: vi.fn(),
  findOpenRemovalReason: vi.fn(),
  getGroupLinks: vi.fn(),
  markSeen: vi.fn(),
  notFound: vi.fn(),
  getPublicDetail: vi.fn(),
  loadCards: vi.fn(),
  // The registration the candidate holds now, as the registration cards read it.
  held: { registrationId: "reg-1" as string | null },
  getPublishedResult: vi.fn(),
  // What the page hands the Submission card.
  shellSubmission: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/server/candidate-registrations/registration-seen-service", () => ({
  markOwnRegistrationSeen: mocks.markSeen,
}));
vi.mock("@/server/registrations/group-link-service", () => ({
  getGroupLinksForRegistration: mocks.getGroupLinks,
}));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/participants/participant-removal-service", () => ({
  findOpenRemovalReason: mocks.findOpenRemovalReason,
}));
vi.mock("@/components/ui", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  PageHeader: ({
    title,
    description,
    action,
    backName,
    language,
  }: {
    title: string;
    description?: string;
    action?: { href: string; label: string };
    backName?: string;
    language?: string;
  }) => (
    <>
      <p>{`TITLE:${title}`}</p>
      <p>{`BACK:${backName}`}</p>
      <p>{`HEADER-LANGUAGE:${language}`}</p>
      <p>{`HEADER:${description}`}</p>
      <p>{`ACTION:${action ? `${action.label}=${action.href}` : "none"}`}</p>
    </>
  ),
  Tabs: ({
    tabs,
    selectedId,
    queryKey,
  }: {
    tabs: { id: string; label: string; panel: ReactNode }[];
    selectedId: string;
    queryKey?: string;
  }) => (
    <div>
      <p>{`TABS:${tabs.map((tab) => `${tab.id}=${tab.label}`).join("|")}`}</p>
      <p>{`OPEN:${selectedId} KEY:${queryKey}`}</p>
      {tabs.map((tab) => (
        <div key={tab.id}>
          <p>{`PANEL:${tab.id}`}</p>
          {tab.panel}
          <p>{`END:${tab.id}`}</p>
        </div>
      ))}
    </div>
  ),
}));
vi.mock("@/server/competitions/competition-public-service", () => ({
  getPublicCompetitionDetail: mocks.getPublicDetail,
}));
vi.mock("@/server/participants/result-service", () => ({
  getPublishedResultForCandidate: mocks.getPublishedResult,
}));
vi.mock("@/app/competitions/[institutionSlug]/[slug]/registration/registration-cards", () => ({
  loadRegistrationCardsState: mocks.loadCards,
  RegistrationWindowNotice: ({ language }: { language: string }) => (
    <>
      <div>WINDOW-NOTICE</div>
      <p>{`NOTICE-LANGUAGE:${language}`}</p>
    </>
  ),
  RegistrationAdvisories: ({ language }: { language: string }) => (
    <>
      <div>ADVISORIES</div>
      <p>{`ADVISORIES-LANGUAGE:${language}`}</p>
    </>
  ),
  RegistrationSections: ({ state, language }: { state: { marker: string }; language: string }) => (
    <>
      <div>{`CARDS:${state.marker}`}</div>
      <p>{`CARDS-LANGUAGE:${language}`}</p>
    </>
  ),
}));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mocks.requireRolePage }));
vi.mock("@/server/submissions/submission-service", () => ({
  getSubmissionViewForRegistration: mocks.getView,
}));
vi.mock("@/server/registration-documents/registration-document-service", () => ({
  listDocumentRequestsForRegistration: mocks.listDocumentRequests,
}));
vi.mock("@/server/finance/candidate-payment-view", () => ({
  loadCandidatePaymentView: mocks.loadPayment,
}));
vi.mock("@/components/finance/candidate-payment-panel", () => ({
  CandidatePaymentPanel: ({ payment }: { payment: { competitionUnderReview: boolean } }) => (
    <div>{`PAY:${payment.competitionUnderReview}`}</div>
  ),
}));
vi.mock("@/components/registration-documents/candidate-document-request-panel", () => ({
  CandidateDocumentRequestPanel: ({ uploadsPaused }: { uploadsPaused: boolean }) => (
    <div>{`DOCS:${uploadsPaused}`}</div>
  ),
}));
vi.mock("@/components/submissions/submission-shell", () => ({
  SubmissionShell: ({
    uploadsPaused,
    windowClosedMessage,
    initialSubmission,
  }: {
    uploadsPaused: boolean;
    windowClosedMessage: string | null;
    initialSubmission: unknown;
  }) => (
    <>
      {mocks.shellSubmission(initialSubmission)}
      <div>{`SHELL:${uploadsPaused}`}</div>
      <div>{`MESSAGE:${windowClosedMessage}`}</div>
    </>
  ),
}));

import RegistrationPage from "./page";
import { formatWib } from "@/lib/dates/date-format";
import { readRequestLanguage } from "@/server/language/request-language";

type SubmissionDates = { eventStartAt: Date | null; submissionClosesAt: Date | null };

const viewOf = (competitionUnderReview: boolean, dates: Partial<SubmissionDates> = {}) => ({
  competitionId: "comp-1",
  competitionTitle: "Lomba Desain Poster",
  competitionSlug: "lomba-desain-poster",
  institutionSlug: "acme" as string | null,
  cabangId: null as string | null,
  cabangTitle: null as string | null,
  registrationStatus: "confirmed",
  registrationType: "individual",
  eventStartAt: null as Date | null,
  eventEndAt: null,
  submissionClosesAt: null as Date | null,
  windowOpen: true,
  competitionUnderReview,
  submission: null,
  ...dates,
});

const documentRequestFixture = () => ({
  id: "request-1",
  title: "Kartu pelajar",
  instructions: null,
  dueAt: new Date("2026-12-31T00:00:00.000Z"),
  status: "open",
  scope: "registration",
  display: { status: "open", isOverdue: false, isLate: false },
  uploadsClosedAtStart: false,
  reviewNote: null,
  files: [],
});

const paymentViewOf = (competitionUnderReview: boolean) => ({
  competitionId: "comp-1",
  currency: "IDR",
  owedAmount: 150_000,
  priceNow: null,
  dueAt: null,
  deadlineSuspended: false,
  competitionUnderReview,
  status: "pending",
  registrationStatus: "confirmed",
  registrationCancellationReason: null,
  instructions: null,
  proof: null,
  isPayer: true,
  canSubmitProof: false,
  canResubmitProof: false,
});

const renderPage = async (tab?: string): Promise<string> => {
  const element = await RegistrationPage({
    params: Promise.resolve({ registrationId: "reg-1" }),
    searchParams: Promise.resolve(tab === undefined ? {} : { tab }),
  });
  return renderToStaticMarkup(element);
};

// What the page put in one tab, or null when the page shows no such tab.
const panelOf = (html: string, tabId: string): string | null => {
  const start = html.indexOf(`<p>PANEL:${tabId}</p>`);
  if (start === -1) return null;
  return html.slice(start, html.indexOf(`<p>END:${tabId}</p>`));
};

const lineOf = (html: string, prefix: string): string | undefined =>
  html.match(new RegExp(`<p>${prefix}:([^<]*)</p>`))?.[1];

// The notice of one tone: from its data-tone attribute to the end of its body.
const noticesOfTone = (html: string, tone: string): string[] =>
  html
    .split(`data-tone="${tone}"`)
    .slice(1)
    .map((rest) => rest.slice(0, rest.indexOf("</div></div>")));

beforeEach(() => {
  mocks.requireRolePage.mockResolvedValue({ user: { id: "user-7" } });
  mocks.listDocumentRequests.mockResolvedValue([]);
  mocks.findOpenRemovalReason.mockResolvedValue(null);
  mocks.getGroupLinks.mockReset();
  mocks.getGroupLinks.mockResolvedValue([]);
  mocks.markSeen.mockReset();
  mocks.markSeen.mockResolvedValue(undefined);
  mocks.notFound.mockReset();
  mocks.getPublicDetail.mockReset();
  mocks.getPublicDetail.mockResolvedValue({ id: "comp-1", cabang: [{ id: "cat-1" }] });
  mocks.loadCards.mockReset();
  mocks.held.registrationId = "reg-1";
  mocks.loadCards.mockImplementation(async (input: { cabang: { id: string } | null }) => ({
    marker: `cabang=${input.cabang?.id ?? "none"}`,
    heldRegistrationId: mocks.held.registrationId,
  }));
  mocks.getPublishedResult.mockReset();
  mocks.getPublishedResult.mockResolvedValue(null);
});

describe("the registration-detail page marks the registration seen", () => {
  it("marks the registration in the address seen for the signed-in user", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    await renderPage();

    expect(mocks.markSeen.mock.calls).toEqual([["reg-1", "user-7"]]);
  });

  it("renders the page when the seen mark fails", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);
    mocks.markSeen.mockRejectedValue(new Error("database down"));
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    try {
      const html = await renderPage();

      expect(html).toContain("SHELL:false");
      expect(mocks.markSeen).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls).toEqual([
        [
          "registration.seen_mark.failed",
          { registrationId: "reg-1", userId: "user-7", error: "database down" },
        ],
      ]);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("marks nothing when the caller cannot open the registration", async () => {
    mocks.getView.mockResolvedValue(null);
    mocks.notFound.mockImplementation(() => {
      throw new Error("NEXT_NOT_FOUND");
    });

    const rendered = await renderPage().then(
      () => null,
      (error: unknown) => error,
    );

    expect(mocks.markSeen).not.toHaveBeenCalled();
    expect((rendered as Error).message).toBe("NEXT_NOT_FOUND");
  });
});

describe("the registration-detail page group row", () => {
  const LINK = "https://chat.whatsapp.com/ABC123";

  it("shows the group row with the link written out", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);
    mocks.getGroupLinks.mockResolvedValue([{ url: LINK, description: null }]);

    const html = await renderPage();

    expect(html).toContain("Grup peserta");
    expect(html).toMatch(new RegExp(`>${LINK}(</span>)*</a>`));
    expect(html).toContain(`href="${LINK}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("lists each link in order with its description before it", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);
    mocks.getGroupLinks.mockResolvedValue([
      { url: "https://chat.whatsapp.com/ABC123", description: "Grup WhatsApp" },
      { url: "https://t.me/Pengumuman", description: null },
    ]);

    const html = await renderPage();

    const descriptionAt = html.indexOf("Grup WhatsApp");
    const firstLinkAt = html.indexOf('href="https://chat.whatsapp.com/ABC123"');
    const secondLinkAt = html.indexOf('href="https://t.me/Pengumuman"');
    expect(html).toContain("Grup peserta");
    expect(descriptionAt).toBeGreaterThan(-1);
    expect(descriptionAt).toBeLessThan(firstLinkAt);
    expect(firstLinkAt).toBeLessThan(secondLinkAt);
  });

  it("shows no group row when there is no link", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    expect(html).not.toContain("Grup peserta");
  });

  it("reads the link for the registration in the address and the signed-in user", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    await renderPage();

    expect(mocks.getGroupLinks.mock.calls).toEqual([["reg-1", "user-7"]]);
  });

  it("keeps the group row while the competition is under review", async () => {
    mocks.getView.mockResolvedValue(viewOf(true));
    mocks.loadPayment.mockResolvedValue(null);
    mocks.getGroupLinks.mockResolvedValue([{ url: LINK, description: null }]);

    const html = await renderPage();

    expect(html).toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(html).toMatch(new RegExp(`>${LINK}(</span>)*</a>`));
  });

  it("lets a description take the direction of its text and writes an address left to right", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);
    mocks.getGroupLinks.mockResolvedValue([{ url: LINK, description: "Grup WhatsApp" }]);

    const html = await renderPage();

    const descriptionTag = html.match(/<span [^>]*class="step-card-group-description"[^>]*>/)?.[0];
    const addressTag = html.match(new RegExp(`<a [^>]*href="${LINK}"[^>]*>`))?.[0];
    expect(descriptionTag).toContain('dir="auto"');
    expect(addressTag).toContain('dir="ltr"');
  });
});

describe("the registration-detail page of a participant the host removed", () => {
  it("says the host removed them, with the reason word for word", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), registrationStatus: "cancelled" });
    mocks.loadPayment.mockResolvedValue(null);
    mocks.findOpenRemovalReason.mockResolvedValue("Karya bukan buatan sendiri");

    const html = await renderPage();

    expect(noticesOfTone(html, "warning").join(" ")).toContain(
      "Anda dihapus dari lomba ini oleh penyelenggara. Alasan: Karya bukan buatan sendiri",
    );
    expect(mocks.findOpenRemovalReason).toHaveBeenCalledWith({}, "user-7", "comp-1");
  });

  it("says nothing about a removal when the host removed no one", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    expect(html).not.toContain("Anda dihapus dari lomba ini");
  });
});

describe("the registration-detail page of a competition under staff review", () => {
  it("shows the under-review banner and pauses the panels of a frozen competition", async () => {
    mocks.getView.mockResolvedValue(viewOf(true));
    mocks.loadPayment.mockResolvedValue(paymentViewOf(true));

    const html = await renderPage();

    const warnings = noticesOfTone(html, "warning").join(" ");
    expect(warnings).toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(warnings).toContain(COMPETITION_UNDER_REVIEW_BODY);
    expect(html).toContain("PAY:true");
    expect(html).toContain("DOCS:true");
    expect(html).toContain("SHELL:true");
  });

  it("shows no banner and pauses nothing on a live competition", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(paymentViewOf(false));

    const html = await renderPage();

    expect(html).not.toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(html).toContain("PAY:false");
    expect(html).toContain("DOCS:false");
    expect(html).toContain("SHELL:false");
  });

  // The upload sentence lives in the submission card now, so the header names only the cabang.
  it("names the cabang in the header", async () => {
    mocks.loadPayment.mockResolvedValue(null);

    mocks.getView.mockResolvedValue({ ...viewOf(false), cabangTitle: "Fisika" });
    expect(await renderPage()).toContain("HEADER:Cabang Fisika.</p>");

    mocks.getView.mockResolvedValue(viewOf(false));
    expect(await renderPage()).toContain("HEADER:undefined</p>");
  });

  it("shows the banner on a free competition, which has no payment panel", async () => {
    mocks.getView.mockResolvedValue(viewOf(true));
    mocks.loadPayment.mockResolvedValue(null);
    mocks.listDocumentRequests.mockResolvedValue([documentRequestFixture()]);

    const html = await renderPage();

    expect(html).toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(html).not.toContain("PAY:");
    expect(html).toContain("DOCS:true");
    expect(html).toContain("SHELL:true");
  });
});

const ALL_TABS =
  "pendaftaran=Pendaftaran|pembayaran-dokumen=Pembayaran dan dokumen|karya=Karya|hasil=Hasil";

describe("the tabs of the registration page", () => {
  it("is titled by the lomba and links the lomba's public page", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    expect(lineOf(html, "TITLE")).toBe("Pendaftaran Lomba Desain Poster");
    expect(lineOf(html, "ACTION")).toBe("Lihat lomba=/competitions/acme/lomba-desain-poster");
  });

  it("shows every tab of a free lomba with nothing asked and no result, each empty one saying so", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    expect(lineOf(html, "TABS")).toBe(ALL_TABS);
    expect(lineOf(html, "OPEN")).toBe("pendaftaran KEY:tab");
    expect(panelOf(html, "karya")).toContain("SHELL:false");
    expect(panelOf(html, "pembayaran-dokumen")).toContain("Belum ada pembayaran atau dokumen");
    expect(panelOf(html, "hasil")).toContain("Belum ada hasil");
    expect(html).not.toContain("DOCS:");
  });

  it("shows the group link under the registration, and not with the payment", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(paymentViewOf(false));
    mocks.getGroupLinks.mockResolvedValue([
      { url: "https://chat.whatsapp.com/ABC123", description: null },
    ]);

    const html = await renderPage();

    expect(panelOf(html, "pendaftaran")).toContain("Grup peserta");
    expect(panelOf(html, "pembayaran-dokumen")).not.toContain("Grup peserta");
  });

  it.each([
    ["a payment", { payment: true, requests: 0 }],
    ["a document request", { payment: false, requests: 1 }],
  ])("fills Pembayaran dan dokumen once it holds %s", async (_name, held) => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(held.payment ? paymentViewOf(false) : null);
    mocks.listDocumentRequests.mockResolvedValue(
      Array.from({ length: held.requests }, documentRequestFixture),
    );

    const html = await renderPage();

    expect(lineOf(html, "TABS")).toBe(ALL_TABS);
    const panel = panelOf(html, "pembayaran-dokumen") ?? "";
    expect(panel.includes("PAY:false")).toBe(held.payment);
    expect(panel).toContain("DOCS:false");
    expect(panel).not.toContain("Belum ada pembayaran atau dokumen");
    expect(panelOf(html, "karya")).not.toContain("PAY:");
  });

  it("shows Hasil last once the organizer published a result, read for this registration and this user", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);
    mocks.getPublishedResult.mockResolvedValue({
      resultLabel: "Juara 1",
      resultNotes: "Karya yang rapi.",
    });

    const html = await renderPage("hasil");

    expect(lineOf(html, "TABS")).toBe(ALL_TABS);
    expect(lineOf(html, "OPEN")).toBe("hasil KEY:tab");
    expect(panelOf(html, "hasil")).toContain("Karya yang rapi.");
    expect(panelOf(html, "hasil")).toContain('<span class="result-hero-rank">1</span>');
    expect(mocks.getPublishedResult.mock.calls).toEqual([["user-7", "comp-1", "reg-1"]]);
  });

  it("opens the payment first while it is still owed, unless the address names another tab", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), registrationStatus: "pending_payment" });
    mocks.loadPayment.mockResolvedValue(paymentViewOf(false));

    expect(lineOf(await renderPage(), "OPEN")).toBe("pembayaran-dokumen KEY:tab");
    expect(lineOf(await renderPage("pendaftaran"), "OPEN")).toBe("pendaftaran KEY:tab");
    expect(lineOf(await renderPage("hasil"), "OPEN")).toBe("hasil KEY:tab");
  });

  it("opens Pendaftaran first once the payment is settled", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(paymentViewOf(false));

    expect(lineOf(await renderPage(), "OPEN")).toBe("pendaftaran KEY:tab");
  });

  it("opens Pendaftaran when the address names no tab of the page", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    expect(lineOf(await renderPage("hasil"), "OPEN")).toBe("hasil KEY:tab");
    expect(lineOf(await renderPage("pembayaran-dokumen"), "OPEN")).toBe(
      "pembayaran-dokumen KEY:tab",
    );
    expect(lineOf(await renderPage("lain"), "OPEN")).toBe("pendaftaran KEY:tab");
    expect(lineOf(await renderPage("karya"), "OPEN")).toBe("karya KEY:tab");
  });
});

describe("the Pendaftaran tab", () => {
  it("shows the registration cards of this registration's lomba and cabang", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), cabangId: "cat-1", cabangTitle: "Fisika" });
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    const panel = panelOf(html, "pendaftaran");
    expect(panel).toContain("CARDS:cabang=cat-1");
    expect(panel).toContain("WINDOW-NOTICE");
    expect(panel).toContain("ADVISORIES");
    expect(mocks.getPublicDetail.mock.calls).toEqual([["acme", "lomba-desain-poster"]]);
    expect(mocks.loadCards.mock.calls[0]?.[0]).toMatchObject({
      institutionSlug: "acme",
      userId: "user-7",
    });
  });

  it("does not repeat the under-review notice the page shows above its tabs", async () => {
    mocks.getView.mockResolvedValue(viewOf(true));
    mocks.loadPayment.mockResolvedValue(null);

    const panel = panelOf(await renderPage(), "pendaftaran");

    expect(panel).toContain("CARDS:cabang=none");
    expect(panel).not.toContain("WINDOW-NOTICE");
  });

  it.each([
    ["the lomba is no longer public", () => mocks.getPublicDetail.mockResolvedValue(null)],
    [
      "the registration's cabang is gone from the lomba",
      () => mocks.getView.mockResolvedValue({ ...viewOf(false), cabangId: "cat-gone" }),
    ],
    [
      "the institution cannot be read",
      () => mocks.getView.mockResolvedValue({ ...viewOf(false), institutionSlug: null }),
    ],
  ])("shows one sentence and no cards when %s", async (_name, arrange) => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);
    arrange();

    const html = await renderPage();

    const panel = panelOf(html, "pendaftaran");
    expect(panel).toContain(
      "Lomba ini sudah tidak tayang, jadi pendaftaran tidak dapat diubah dari sini.",
    );
    expect(panel).not.toContain("CARDS:");
    expect(mocks.loadCards).not.toHaveBeenCalled();
  });

  it("points to the registration the candidate holds now from the page of an older one", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), registrationStatus: "cancelled" });
    mocks.loadPayment.mockResolvedValue(null);
    mocks.held.registrationId = "reg-2";

    const panel = panelOf(await renderPage(), "pendaftaran");

    expect(panel).toContain(
      "Pendaftaran ini sudah dibatalkan, dan Anda sudah mendaftar lagi ke lomba ini.",
    );
    expect(panel).toContain('href="/candidate-dashboard/registrations/reg-2"');
    expect(panel).not.toContain("CARDS:");
  });

  it("shows the cards on the page of a cancelled registration with no newer one", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), registrationStatus: "cancelled" });
    mocks.loadPayment.mockResolvedValue(null);
    mocks.held.registrationId = null;

    expect(panelOf(await renderPage(), "pendaftaran")).toContain("CARDS:cabang=none");
  });

  it("shows the cards to a teammate, whose own row of the same team is another one", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), registrationType: "team" });
    mocks.loadPayment.mockResolvedValue(null);
    mocks.held.registrationId = "reg-of-the-viewer";

    const panel = panelOf(await renderPage(), "pendaftaran");

    expect(panel).toContain("CARDS:cabang=none");
    expect(panel).not.toContain("Pendaftaran ini sudah dibatalkan");
  });
});

describe("the next-step line of the registration page", () => {
  const NEXT_STEP_LINE = "Cek tab Pembayaran dan dokumen dan Karya untuk melihat aksi selanjutnya.";
  const timesIn = (html: string, text: string): number => html.split(text).length - 1;

  it("shows the next-step line on a confirmed registration", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    expect(timesIn(await renderPage(), NEXT_STEP_LINE)).toBe(1);
  });

  it("shows the next-step line on a registration waiting for payment", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), registrationStatus: "pending_payment" });
    mocks.loadPayment.mockResolvedValue(null);

    expect(timesIn(await renderPage(), NEXT_STEP_LINE)).toBe(1);
  });

  it("shows the next-step line again on a second visit", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    const firstVisit = await renderPage();
    const secondVisit = await renderPage();

    expect([timesIn(firstVisit, NEXT_STEP_LINE), timesIn(secondVisit, NEXT_STEP_LINE)]).toEqual([
      1, 1,
    ]);
  });

  it("shows no next-step line on a cancelled registration", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), registrationStatus: "cancelled" });
    mocks.loadPayment.mockResolvedValue(null);

    expect(timesIn(await renderPage(), NEXT_STEP_LINE)).toBe(0);
  });
});

describe("the closed-window sentence the registration page hands the Karya card", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  it("hands the shell the opens sentence before the window opens", async () => {
    const eventStartAt = new Date(Date.now() + DAY_MS);
    mocks.getView.mockResolvedValue({ ...viewOf(false, { eventStartAt }), windowOpen: false });
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    expect(html).toContain(
      `MESSAGE:Pengumpulan karya dibuka pada ${formatWib(eventStartAt, "longDateTime")}.`,
    );
  });

  it("hands the shell the closes sentence after the window closed", async () => {
    const eventStartAt = new Date(Date.now() - 7 * DAY_MS);
    const submissionClosesAt = new Date(Date.now() - DAY_MS);
    mocks.getView.mockResolvedValue(viewOf(false, { eventStartAt, submissionClosesAt }));
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    expect(html).toContain(
      `MESSAGE:Pengumpulan karya ditutup pada ${formatWib(submissionClosesAt, "longDateTime")}.`,
    );
  });

  it("hands the shell no sentence when no dates are known", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    expect(html).toContain("MESSAGE:null");
  });
});

const HANDED_LANGUAGE_PREFIXES = [
  "HEADER-LANGUAGE",
  "NOTICE-LANGUAGE",
  "ADVISORIES-LANGUAGE",
  "CARDS-LANGUAGE",
];

const handedLanguagesOf = (html: string) =>
  HANDED_LANGUAGE_PREFIXES.map((prefix) => lineOf(html, prefix));

describe("the registration-detail page in English", () => {
  beforeEach(() => {
    vi.mocked(readRequestLanguage).mockResolvedValue("en");
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.mocked(readRequestLanguage).mockResolvedValue("id");
  });

  it("is titled by the competition and links its English public page", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), cabangTitle: "Fisika" });

    const html = await renderPage();

    expect(lineOf(html, "TITLE")).toBe("Registration for Lomba Desain Poster");
    expect(lineOf(html, "HEADER")).toBe("Branch Fisika.");
    expect(lineOf(html, "BACK")).toBe("Candidate Dashboard");
    expect(lineOf(html, "ACTION")).toBe(
      "View competition=/en/competitions/acme/lomba-desain-poster",
    );
  });

  it("names the four tabs and opens the one the address names as before", async () => {
    const html = await renderPage("karya");

    expect(lineOf(html, "TABS")).toBe(
      "pendaftaran=Registration|pembayaran-dokumen=Payment and documents|karya=Submission|hasil=Result",
    );
    expect(lineOf(html, "OPEN")).toBe("karya KEY:tab");
  });

  it("says in both empty tabs what will come there", async () => {
    const html = await renderPage();

    const paymentPanel = panelOf(html, "pembayaran-dokumen");
    expect(paymentPanel).toContain("No payments or documents yet");
    expect(paymentPanel).toContain(
      "Payments and document requests from the organizer will appear here.",
    );
    const resultPanel = panelOf(html, "hasil");
    expect(resultPanel).toContain("No result yet");
    expect(resultPanel).toContain(
      "The result of this competition will appear here after the organizer publishes it.",
    );
  });

  it("writes a published result in English", async () => {
    mocks.getPublishedResult.mockResolvedValue({ resultLabel: "Juara 1", resultNotes: "Rapi." });

    const resultPanel = panelOf(await renderPage(), "hasil");

    expect(resultPanel).toContain(">Result</p>");
    expect(resultPanel).toContain(">Notes from the organizer</p>");
  });

  it("says what to do next", async () => {
    const html = await renderPage();

    expect(noticesOfTone(html, "info").join(" ")).toContain(
      "Check the &quot;Payment and documents&quot; tab and the &quot;Submission&quot; tab to see what to do next.",
    );
  });

  it("says that the competition is not published", async () => {
    mocks.getPublicDetail.mockResolvedValue(null);

    const panel = panelOf(await renderPage(), "pendaftaran");

    expect(panel).toContain(
      "This competition is no longer published, so the registration cannot be changed from here.",
    );
  });

  it("points to the newer registration", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), registrationStatus: "cancelled" });
    mocks.held.registrationId = "reg-2";

    const panel = panelOf(await renderPage(), "pendaftaran");

    expect(panel).toContain(
      "This registration has been canceled, and you have registered for this competition again.",
    );
    expect(panel).toContain("Open the active registration");
    expect(panel).toContain('href="/candidate-dashboard/registrations/reg-2"');
  });

  it("titles the group card", async () => {
    mocks.getGroupLinks.mockResolvedValue([{ url: "https://t.me/Pengumuman", description: null }]);

    expect(panelOf(await renderPage(), "pendaftaran")).toContain("Participant group");
  });

  it("says that the organizer removed the participant, with the reason as typed", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), registrationStatus: "cancelled" });
    mocks.findOpenRemovalReason.mockResolvedValue("Karya bukan buatan sendiri");

    const html = await renderPage();

    expect(noticesOfTone(html, "warning").join(" ")).toContain(
      "You were removed from this competition by the organizer. Reason: Karya bukan buatan sendiri",
    );
  });

  it("says that the competition is under review", async () => {
    mocks.getView.mockResolvedValue(viewOf(true));

    const warnings = noticesOfTone(await renderPage(), "warning").join(" ");

    expect(warnings).toContain("Under review");
    expect(warnings).toContain(
      "Lombakita staff are checking this competition. New registrations are closed for now. We recommend that you do not transfer until the check is finished.",
    );
  });

  it("hands the Submission card the five fields it reads", async () => {
    const submission = {
      id: "sub-1",
      registrationId: "reg-2",
      submittedById: "user-8",
      fileKey: "submissions/comp-1/reg-2/abc",
      fileName: "karya.pdf",
      fileSizeBytes: 100,
      fileMimeType: "application/pdf",
      description: "Catatan",
      descriptionById: "user-9",
      version: 2,
      submittedAt: new Date("2026-11-02T10:00:00.000Z"),
      updatedAt: new Date("2026-11-03T10:00:00.000Z"),
    };
    mocks.shellSubmission.mockClear();
    mocks.getView.mockResolvedValue({ ...viewOf(false), submission });

    await renderPage();

    expect(mocks.shellSubmission).toHaveBeenLastCalledWith({
      fileName: "karya.pdf",
      fileErased: false,
      version: 2,
      submittedAt: "2026-11-02T10:00:00.000Z",
      description: "Catatan",
    });
  });

  it("hands the Submission card the sentence of a closed window", async () => {
    mocks.getView.mockResolvedValue(
      viewOf(false, {
        eventStartAt: new Date("2026-11-02T10:00:00.000Z"),
        submissionClosesAt: new Date("2026-11-20T16:30:00.000Z"),
      }),
    );

    const html = await renderPage();

    expect(html).toContain("MESSAGE:Submissions closed on 20 November 2026 at 23:30.");
  });

  it("hands its language to the header and to the registration cards", async () => {
    const html = await renderPage();

    expect(handedLanguagesOf(html)).toEqual(["en", "en", "en", "en"]);
  });
});

describe("the language the registration-detail page hands on an Indonesian page", () => {
  it("is Indonesian for the header and for the registration cards", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    expect(handedLanguagesOf(html)).toEqual(["id", "id", "id", "id"]);
  });
});
