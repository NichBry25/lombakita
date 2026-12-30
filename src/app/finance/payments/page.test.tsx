// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { mockRequireRolePage, mockLoadDisputePayments } = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockLoadDisputePayments: vi.fn(),
}));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/finance/dispute-view", () => ({ loadDisputePayments: mockLoadDisputePayments }));

import FinanceDisputePaymentsPage from "./page";

const paymentOf = (overrides: Record<string, unknown>) => ({
  paymentId: "pay-1",
  proofId: "proof-1",
  payerDisplayName: "Dimas Pratama",
  competitionTitle: "Lomba Desain Poster",
  institutionName: "Acme Studio",
  institutionSlug: "acme",
  owedAmount: 150_000,
  currency: "IDR",
  proofStatus: "pending_review",
  submittedAt: new Date("2026-12-10T03:30:00.000Z"),
  dueAt: null,
  ...overrides,
});

const renderPage = async (): Promise<string> =>
  renderToStaticMarkup(await FinanceDisputePaymentsPage());

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireRolePage.mockResolvedValue({ user: { id: "ops-1" } });
});

describe("the finance payments list", () => {
  it("shows the institution name with its address as a second line", async () => {
    mockLoadDisputePayments.mockResolvedValue([paymentOf({})]);

    const markup = await renderPage();

    expect(markup).toContain('Acme Studio<span class="ui-table-sub data-text">acme</span>');
  });

  it("writes the amount with its currency code", async () => {
    mockLoadDisputePayments.mockResolvedValue([paymentOf({})]);

    const markup = await renderPage();

    expect(markup).toContain("IDR\u00a0150.000");
  });

  it("draws a rejected and a waiting proof in different tones", async () => {
    mockLoadDisputePayments.mockResolvedValue([
      paymentOf({ paymentId: "pay-1", proofStatus: "pending_review" }),
      paymentOf({ paymentId: "pay-2", proofStatus: "rejected" }),
    ]);

    const markup = await renderPage();

    const toneOf = (label: string): string | undefined =>
      new RegExp(`data-status="([^"]+)">${label}</span>`).exec(markup)?.[1];
    expect(toneOf("Perlu ditinjau")).toBe("closing");
    expect(toneOf("Ditolak")).toBe("cancelled");
  });
});

describe("the finance payments table on a phone", () => {
  it("shows the payments table as cards on a phone", async () => {
    mockLoadDisputePayments.mockResolvedValue([paymentOf({})]);

    const markup = await renderPage();

    expect(markup).toContain('class="ui-table-frame" data-stacked="true"');
  });
});

describe("the finance payments paging", () => {
  const paymentsOf = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      paymentOf({ paymentId: `pay-${index + 1}`, payerDisplayName: `Peserta ${index + 1}` }),
    );

  it("shows 10 of 11 payments with a paging control that has its label", async () => {
    mockLoadDisputePayments.mockResolvedValue(paymentsOf(11));

    const markup = await renderPage();

    expect(markup).toContain("Peserta 10");
    expect(markup).not.toContain("Peserta 11");
    expect(markup).toContain('aria-label="Halaman bukti transfer"');
  });

  it("shows no paging when there are no payments", async () => {
    mockLoadDisputePayments.mockResolvedValue([]);

    const markup = await renderPage();

    expect(markup).not.toContain("Halaman bukti transfer");
  });
});
