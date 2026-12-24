// @vitest-environment node

import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const {
  mockRequireRolePage,
  mockLoadBlocked,
  mockLoadBarred,
  mockCountBlocked,
  mockCountBarred,
  mockRedirect,
} = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockLoadBlocked: vi.fn(),
  mockLoadBarred: vi.fn(),
  mockCountBlocked: vi.fn(),
  mockCountBarred: vi.fn(),
  mockRedirect: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  redirect: mockRedirect,
}));
// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/finance/ops-payment-review", () => ({
  OPS_LIST_PAGE_SIZE: 20,
  loadOpsBlockedCompetitions: mockLoadBlocked,
  loadOpsBarredProofs: mockLoadBarred,
  countOpsBlockedCompetitions: mockCountBlocked,
  countOpsBarredProofs: mockCountBarred,
}));
vi.mock("./ops-payment-search", () => ({ OpsPaymentSearch: () => null }));
vi.mock("./ops-payment-actions", () => ({
  OpsPaymentActions: ({
    blockedPager,
    barredPager,
    clearSearchHref,
  }: {
    blockedPager: ReactNode;
    barredPager: ReactNode;
    clearSearchHref: string;
  }) => (
    <div data-clear-search-href={clearSearchHref}>
      <section data-list="blocked">{blockedPager}</section>
      <section data-list="barred">{barredPager}</section>
    </div>
  ),
}));

import FinanceHeldPaymentsPage from "./page";

const PATH = "/finance/payments/tertahan";

const renderPage = async (searchParams: Record<string, string> = {}): Promise<string> => {
  const page = await FinanceHeldPaymentsPage({ searchParams: Promise.resolve(searchParams) });
  return renderToStaticMarkup(page);
};

const listOf = (html: string, list: "blocked" | "barred"): string => {
  const start = html.indexOf(`data-list="${list}"`);
  const end = html.indexOf("</section>", start);
  return html.slice(start, end);
};

const blockedOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ competitionId: `comp-${index}`, proofs: [] }));

const barredOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    proofId: `proof-${index}`,
    paymentId: `payment-${index}`,
    submittedAt: new Date("2026-12-01T03:00:00.000Z"),
    attempt: 1,
    rejectionReason: null,
    owedAmount: 150000,
    currency: "IDR",
    dueAt: null,
    payerDisplayName: "Rina",
    sentByDisplayName: "Rina",
    competitionTitle: "Lomba Uji",
    institutionName: "Acme",
    institutionSlug: "acme",
  }));

beforeEach(() => {
  mockRequireRolePage.mockResolvedValue(undefined);
  mockLoadBlocked.mockResolvedValue([]);
  mockLoadBarred.mockResolvedValue([]);
  mockCountBlocked.mockResolvedValue({ competitions: 0, proofs: 0 });
  mockCountBarred.mockResolvedValue(0);
});
afterEach(() => vi.clearAllMocks());

describe("the held payments page paging", () => {
  it("shows the range pill, the arrows and the rows choice of each list, and the next page of one keeps the other's rows", async () => {
    mockLoadBlocked.mockResolvedValue(blockedOf(5));
    mockCountBlocked.mockResolvedValue({ competitions: 12, proofs: 12 });
    mockLoadBarred.mockResolvedValue(barredOf(10));
    mockCountBarred.mockResolvedValue(25);

    const html = await renderPage({ baris: "5", barredBaris: "10" });

    const blocked = listOf(html, "blocked");
    const barred = listOf(html, "barred");
    expect(blocked).toContain("1–5 dari 12");
    expect(blocked).toContain("Halaman 1 dari 3");
    expect(blocked).toContain("5 baris");
    expect(blocked).toContain(`href="${PATH}?barredBaris=10&amp;baris=5&amp;page=2"`);
    expect(barred).toContain("1–10 dari 25");
    expect(barred).toContain("Halaman 1 dari 3");
    expect(barred).toContain("10 baris");
    expect(barred).toContain(`href="${PATH}?baris=5&amp;barredBaris=10&amp;barredPage=2"`);
  });

  it("reads each list with its own rows, 20 when it names none, and 20 for a number that is not one of the four choices", async () => {
    await renderPage({ baris: "5", barredBaris: "100000" });
    await renderPage();

    expect(mockLoadBlocked.mock.calls.map((call) => call[1].pageSize)).toEqual([5, 20]);
    expect(mockLoadBarred.mock.calls.map((call) => call[1].pageSize)).toEqual([20, 20]);
  });

  it("shows no paging for a list with no rows", async () => {
    const html = await renderPage();

    expect(html).not.toContain("Baris per halaman");
  });

  it("sends a page of the blocked list past the end to its last page, keeping the search and both numbers of rows", async () => {
    mockCountBlocked.mockResolvedValue({ competitions: 12, proofs: 12 });

    await renderPage({ q: "rina", baris: "5", barredBaris: "10", page: "9" });

    expect(mockRedirect).toHaveBeenCalledWith(`${PATH}?q=rina&barredBaris=10&baris=5&page=3`);
  });

  it("sends a page of the barred list past the end to its last page, keeping the other list", async () => {
    mockCountBarred.mockResolvedValue(12);

    await renderPage({ page: "2", baris: "5", barredBaris: "5", barredPage: "9" });

    expect(mockRedirect).toHaveBeenCalledWith(`${PATH}?page=2&baris=5&barredBaris=5&barredPage=3`);
  });

  it("does not redirect a list on its last page, nor an empty list", async () => {
    mockCountBlocked.mockResolvedValue({ competitions: 12, proofs: 12 });
    await renderPage({ baris: "5", page: "3" });
    await renderPage({ barredPage: "4" });

    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("opens page 1 of a list for a page number of twenty digits", async () => {
    await renderPage({ page: "12345678901234567890", barredPage: "12345678901234567890" });

    expect(mockLoadBlocked.mock.calls[0]?.[1].page).toBe(1);
    expect(mockLoadBarred.mock.calls[0]?.[1].page).toBe(1);
  });
});

describe("the held payments page clearing the search", () => {
  const hrefOfLink = (html: string, text: string): string | undefined => {
    const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
    const anchor = anchors.find((candidate) => candidate.includes(text));
    return anchor?.match(/href="([^"]*)"/)?.[1]?.replaceAll("&amp;", "&");
  };

  const clearSearchHrefOf = (html: string): string | undefined =>
    html.match(/data-clear-search-href="([^"]*)"/)?.[1]?.replaceAll("&amp;", "&");

  it("keeps both numbers of rows and opens both lists at page 1 from Tampilkan semua and from the empty state", async () => {
    const html = await renderPage({
      q: "rina",
      baris: "5",
      barredBaris: "10",
      page: "2",
      barredPage: "3",
    });

    expect(hrefOfLink(html, "Tampilkan semua")).toBe(`${PATH}?baris=5&barredBaris=10`);
    expect(clearSearchHrefOf(html)).toBe(`${PATH}?baris=5&barredBaris=10`);
  });

  it("keeps only the rows the address names", async () => {
    const html = await renderPage({ q: "rina", barredBaris: "50" });

    expect(hrefOfLink(html, "Tampilkan semua")).toBe(`${PATH}?barredBaris=50`);
    expect(clearSearchHrefOf(html)).toBe(`${PATH}?barredBaris=50`);
  });

  it("clears to the bare page when the address names no rows", async () => {
    const html = await renderPage({ q: "rina", baris: "7" });

    expect(hrefOfLink(html, "Tampilkan semua")).toBe(PATH);
    expect(clearSearchHrefOf(html)).toBe(PATH);
  });
});
