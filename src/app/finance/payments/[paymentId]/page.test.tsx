// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ShortDateWithTime } from "@/components/ui/local-date";

const mocks = vi.hoisted(() => ({
  requireRolePage: vi.fn(),
  loadDisputeLedgerState: vi.fn(),
  loadDisputePaymentDetail: vi.fn(),
  notFound: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mocks.requireRolePage }));
vi.mock("@/server/finance/dispute-view", () => ({
  loadDisputeLedgerState: mocks.loadDisputeLedgerState,
  loadDisputePaymentDetail: mocks.loadDisputePaymentDetail,
}));
vi.mock("./dispute-proof-file-button", () => ({
  DisputeProofFileButton: () => <button type="button">Lihat bukti transfer</button>,
}));

import FinanceDisputePaymentDetailPage from "./page";

const SENT_AT = new Date("2026-12-10T03:30:00.000Z");

const detailOf = (overrides: Record<string, unknown>) => ({
  paymentId: "pay-1",
  payerUserId: "user-1",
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
  resubmissionAllowed: true,
  resubmissionCount: 0,
  history: [],
  ...overrides,
});

const renderPage = async (): Promise<string> => {
  const element = await FinanceDisputePaymentDetailPage({
    params: Promise.resolve({ paymentId: "pay-1" }),
  });
  return renderToStaticMarkup(element);
};

const currentProofCardOf = (markup: string): string => {
  const start = markup.indexOf("Bukti transfer terkini");
  const end = markup.indexOf("Riwayat percobaan");
  return markup.slice(start, end);
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireRolePage.mockResolvedValue({ user: { id: "ops-1" } });
  mocks.loadDisputeLedgerState.mockResolvedValue({
    status: "pending",
    netRecordedAmount: 0,
    currency: "IDR",
  });
});

describe("the header of the finance payment page", () => {
  const headerOf = (markup: string): string =>
    markup.slice(markup.indexOf("<header"), markup.indexOf("</header>"));

  it("is the plain header with no tile", async () => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(detailOf({}));

    const header = headerOf(await renderPage());

    expect(header).toContain('class="page-heading"');
    expect(header).not.toContain("tile-header");
    expect(header).not.toContain("motif-tile");
  });

  it("keeps the arrow to the dispute list and puts the competition in the description", async () => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(detailOf({}));

    const header = headerOf(await renderPage());

    expect(header).toContain('href="/finance/payments"');
    expect(header).toContain("Kembali ke Sengketa pembayaran");
    expect(header).toContain(">Dimas Pratama</h1>");
    expect(header).toContain('<p class="page-heading-description">Lomba Desain Poster</p>');
  });
});

describe("the payment facts of the finance payment page", () => {
  it("shows the institution name with its address under it", async () => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(detailOf({}));

    const markup = await renderPage();

    expect(markup).toContain('<dt>Lembaga</dt><dd>Acme Studio<p class="record-meta">acme</p></dd>');
  });

  it("names the ledger row Status pencatatan and not Status buku besar", async () => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(detailOf({}));

    const markup = await renderPage();

    expect(markup).toContain("<dt>Status pencatatan</dt>");
    expect(markup).not.toContain("Status buku besar");
  });
});

describe("the current proof card of the finance payment page", () => {
  it("shows the attempt number and the sent time of the current proof", async () => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(detailOf({ resubmissionCount: 2 }));

    const card = currentProofCardOf(await renderPage());

    const sentTime = renderToStaticMarkup(<ShortDateWithTime value={SENT_AT} />);
    expect(card).toContain("Percobaan ke-3");
    expect(card).toContain(`<dt>Dikirim</dt><dd>${sentTime}</dd>`);
  });

  it("puts the file name and the view action in the same file row", async () => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(detailOf({}));

    const card = currentProofCardOf(await renderPage());

    expect(card).toMatch(/class="file-row-name">bukti3\.jpg<\/p>/);
    expect(card).toMatch(
      /class="file-row-actions"><button type="button">Lihat bukti transfer<\/button>/,
    );
  });

  it("numbers a first attempt as the first", async () => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(detailOf({ resubmissionCount: 0 }));

    expect(currentProofCardOf(await renderPage())).toContain("Percobaan ke-1");
  });

  it("keeps the warning for a payment with no proof", async () => {
    mocks.loadDisputePaymentDetail.mockResolvedValue(
      detailOf({
        proofId: null,
        proofStatus: null,
        submittedAt: null,
        originalFileName: null,
        fileSizeBytes: null,
        resubmissionCount: 0,
      }),
    );

    const markup = await renderPage();

    expect(markup).toContain(
      "Peserta ini belum pernah mengirim bukti transfer untuk pembayaran tersebut.",
    );
    expect(markup).not.toContain("Percobaan ke-1</h3>");
    expect(markup).not.toContain("Bukti transfer terkini");
  });
});
