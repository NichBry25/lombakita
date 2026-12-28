// @vitest-environment jsdom
//
// One payment dispute and the button that opens its proof, in English. fetch is the only stub of
// the button.

import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { PAYMENT_DISPUTE_WORDS } from "@/lib/language/words/payment-dispute-words";
import { readRequestLanguage } from "@/server/language/request-language";

const mocks = vi.hoisted(() => ({
  loadDisputeLedgerState: vi.fn(),
  loadDisputePaymentDetail: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: vi.fn() }));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: async () => ({ user: { id: "ops-1" } }),
}));
vi.mock("@/server/finance/dispute-view", () => ({
  loadDisputeLedgerState: mocks.loadDisputeLedgerState,
  loadDisputePaymentDetail: mocks.loadDisputePaymentDetail,
}));

import { DisputeProofFileButton } from "./dispute-proof-file-button";
import FinanceDisputePaymentDetailPage, { generateMetadata } from "./page";

const SENT_AT = new Date("2026-12-10T03:30:00.000Z");
const REVIEWED_AT = new Date("2026-12-11T04:00:00.000Z");

const detailOf = (overrides: Record<string, unknown> = {}) => ({
  paymentId: "pay-1",
  proofId: "proof-1",
  payerDisplayName: "Dimas Pratama",
  sentByDisplayName: null,
  competitionTitle: "Lomba Desain Poster",
  institutionName: "Acme Studio",
  institutionSlug: "acme",
  owedAmount: 150_000,
  currency: "IDR",
  proofStatus: "pending_review",
  submittedAt: SENT_AT,
  dueAt: null,
  originalFileName: "bukti3.jpg",
  fileSizeBytes: 2048,
  rejectionReason: null,
  resubmissionCount: 0,
  history: [],
  ...overrides,
});

const attemptOf = (attemptNumber: number, verdictReason: string | null) => ({
  attemptNumber,
  originalFileName: `bukti${attemptNumber + 1}.jpg`,
  fileSizeBytes: 1024,
  verdict: "rejected",
  verdictReason,
  submittedAt: SENT_AT,
  reviewedAt: REVIEWED_AT,
});

const ledgerOf = (status: string, netRecordedAmount = 0) => ({
  status,
  netRecordedAmount,
  currency: "IDR",
});

const drawn = (page: ReactElement, language: AppLanguage = "en"): string =>
  renderToStaticMarkup(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>{page}</UIPrimitivesProvider>
    </LanguageProvider>,
  );

const drawnPage = async (language: AppLanguage = "en"): Promise<string> => {
  vi.mocked(readRequestLanguage).mockResolvedValue(language);
  const page = await FinanceDisputePaymentDetailPage({
    params: Promise.resolve({ paymentId: "pay-1" }),
  });
  return drawn(page, language);
};

const textOf = (markup: string): string => markup.replace(/<[^>]+>/g, "").trim();

const textsOfTag = (markup: string, tag: string): string[] =>
  [...markup.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "g"))].map((match) =>
    textOf(match[1] ?? ""),
  );

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadDisputeLedgerState.mockResolvedValue(ledgerOf("pending"));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("one payment dispute on an English page", () => {
  it("draws a payment with no proof", async () => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(
      detailOf({ proofId: null, proofStatus: null, submittedAt: null }),
    );

    const markup = await drawnPage();

    expect(markup).toContain('aria-label="Back to Payment disputes"');
    expect(markup).toContain(
      "The money of this payment goes to the account of the organizing institution, not to Lombakita. Only the organizer can verify or reject a proof of transfer.",
    );
    expect(textsOfTag(markup, "h2")).toEqual(["Payment", "Attempt history"]);
    expect(textsOfTag(markup, "dt")).toEqual([
      "Amount",
      "Recorded as received",
      "Ledger status",
      "Institution",
    ]);
    expect(markup).toContain(
      "This participant has never sent a proof of transfer for this payment.",
    );
    expect(markup).toContain("No attempt has been closed yet.");
  });

  it("draws the current proof with its amounts, its deadline and who sent it", async () => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(
      detailOf({ dueAt: SENT_AT, sentByDisplayName: "Sari", rejectionReason: "Buram" }),
    );
    mocks.loadDisputeLedgerState.mockResolvedValue(ledgerOf("succeeded", 150_000));

    const markup = await drawnPage();

    expect(textsOfTag(markup, "h2")).toEqual([
      "Payment",
      "Current proof of transfer",
      "Attempt history",
    ]);
    expect(textsOfTag(markup, "h3")).toEqual(["Attempt 1"]);
    expect(textsOfTag(markup, "dd").slice(0, 2)).toEqual(["IDR\u00a0150,000", "IDR\u00a0150,000"]);
    expect(textsOfTag(markup, "dt")).toEqual([
      "Amount",
      "Recorded as received",
      "Ledger status",
      "Institution",
      "Deadline",
      "Sent by",
      "Sent",
    ]);
    expect(markup).toContain('data-status="closing">Needs review</span>');
    expect(markup).toContain("View proof of transfer");
    expect(markup).toContain("Recorded reason: Buram");
    expect(markup).toContain("10 Dec 2026");
    expect(markup).toContain("at 10:30");
  });

  it("numbers several attempts and keeps the typed reason as it is", async () => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(
      detailOf({
        resubmissionCount: 2,
        history: [attemptOf(0, "Nominal salah"), attemptOf(1, null)],
      }),
    );

    const markup = await drawnPage();

    expect(textsOfTag(markup, "h3")).toEqual(["Attempt 3", "Attempt 1", "Attempt 2"]);
    expect(markup).toContain('data-status="cancelled">Rejected</span>');
    expect(markup).toContain("<dt>Decided</dt>");
    expect(markup).toContain("<dt>Reason</dt><dd>Nominal salah</dd>");
  });

  it.each([
    ["pending", "Menunggu", "Pending"],
    ["succeeded", "Berhasil", "Succeeded"],
    ["failed", "Gagal", "Failed"],
    ["expired", "Kedaluwarsa", "Expired"],
    ["refunded", "Dikembalikan", "Refunded"],
  ])("names the ledger state %s in both languages", async (status, indonesian, english) => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(detailOf());
    mocks.loadDisputeLedgerState.mockResolvedValue(ledgerOf(status));

    expect(await drawnPage("id")).toContain(`<dd>${indonesian}</dd>`);
    expect(await drawnPage("en")).toContain(`<dd>${english}</dd>`);
  });

  it("names the browser tab in the language of the request", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValue("en");

    await expect(generateMetadata()).resolves.toEqual({
      title: "Payment record",
      description: "The full history of one proof of transfer, for handling disputes.",
    });
  });
});

const buttonIn = (language: AppLanguage) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <DisputeProofFileButton proofId="proof-1" />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const refused = (code: string) =>
  new Response(JSON.stringify({ error: { code, message: "server prose" } }), { status: 409 });

const pressViewButton = (language: AppLanguage) =>
  fireEvent.click(
    screen.getByRole("button", { name: PAYMENT_DISPUTE_WORDS[language].proofFile.viewButton }),
  );

const REFUSALS: [string, string, string][] = [
  [
    "manual_proof_upload_unavailable",
    "Penyimpanan berkas tidak tersedia, jadi bukti transfer belum dapat dibuka. Coba lagi nanti.",
    "File storage is not available, so the proof of transfer cannot be opened right now. Try again later.",
  ],
  [
    "manual_proof_not_found",
    "Bukti transfer tidak ditemukan. Muat ulang halaman lalu coba lagi.",
    "The proof of transfer was not found. Reload the page, then try again.",
  ],
  [
    "operator_actor_is_target",
    "Anda tidak dapat membuka bukti transfer dari pembayaran Anda sendiri.",
    "You cannot open the proof of transfer of a payment that you made or sent a proof for.",
  ],
  [
    "operator_actor_conflicted",
    "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.",
    "You cannot act on this institution because your account has requested its verification, been invited to it or been a member of it.",
  ],
  [
    "operator_actor_not_found",
    "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
    "Your account was not found. Sign in again to continue.",
  ],
  [
    "operator_actor_not_platform_ops",
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
    "Your account no longer has the role that this action needs.",
  ],
  [
    "operator_actor_suspended",
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
];

describe("every refusal in both languages", () => {
  const driveInBothLanguages = async (code: string, indonesian: string, english: string) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      fetchMock.mockResolvedValueOnce(refused(code));
      render(buttonIn(language));
      pressViewButton(language);
      expect(await screen.findByText(sentence)).toBeTruthy();
      cleanup();
    }
  };

  it("covers every code that has a sentence", () => {
    expect(REFUSALS.map(([code]) => code).sort()).toEqual(
      Object.keys(PAYMENT_DISPUTE_WORDS.id.proofFile.refusals).sort(),
    );
  });

  it.each(REFUSALS)("%s", async (code, indonesian, english) => {
    await driveInBothLanguages(code, indonesian, english);
  });

  it("a code without a sentence", async () => {
    await driveInBothLanguages(
      "unlisted_code",
      "Bukti transfer tidak dapat dibuka. Coba lagi.",
      "Could not open the proof of transfer. Try again.",
    );
  });

  it("a broken connection", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    render(buttonIn("en"));

    pressViewButton("en");

    expect(
      await screen.findByText(
        "Could not open the proof of transfer because of a connection problem.",
      ),
    ).toBeTruthy();
  });
});

describe("a change of the language while the proof is asked for", () => {
  it("answers in the new language and asks no second time", async () => {
    let answer: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    const view = render(buttonIn("id"));
    pressViewButton("id");

    view.rerender(buttonIn("en"));
    answer(refused("manual_proof_not_found"));

    expect(
      await screen.findByText(
        "The proof of transfer was not found. Reload the page, then try again.",
      ),
    ).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});

describe("a deleted institution on one payment dispute", () => {
  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)("is named beside its address in %s", async (language, shownName) => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(
      detailOf({ institutionName: "Institusi dihapus" }),
    );

    const markup = await drawnPage(language);

    expect(markup).toContain(`<dd>${shownName}<p class="record-meta">acme</p></dd>`);
  });
});
