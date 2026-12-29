// @vitest-environment node

// The list of payment disputes, drawn for a reader of English.

import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import { readRequestLanguage } from "@/server/language/request-language";

const { mockLoadDisputePayments } = vi.hoisted(() => ({ mockLoadDisputePayments: vi.fn() }));

vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: async () => ({ user: { id: "ops-1" } }),
}));
vi.mock("@/server/finance/dispute-view", () => ({ loadDisputePayments: mockLoadDisputePayments }));

import FinanceDisputePaymentsPage, { generateMetadata } from "./page";

const paymentOf = (overrides: Record<string, unknown> = {}) => ({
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

const drawn = (page: ReactElement): string =>
  renderToStaticMarkup(<LanguageProvider language="en">{page}</LanguageProvider>);

const drawnPage = async (): Promise<string> => drawn(await FinanceDisputePaymentsPage());

const textOf = (markup: string): string => markup.replace(/<[^>]+>/g, "").trim();

const textsOfTag = (markup: string, tag: string): string[] =>
  [...markup.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "g"))].map((match) =>
    textOf(match[1] ?? ""),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readRequestLanguage).mockResolvedValue("en");
});

describe("the list of payment disputes on an English page", () => {
  it("names the page and says that there is no proof yet", async () => {
    mockLoadDisputePayments.mockResolvedValue([]);

    const markup = await drawnPage();

    expect(textsOfTag(markup, "h1")).toEqual(["Payment disputes"]);
    expect(markup).toContain("The history of proofs of transfer across institutions. Read-only.");
    expect(markup).toContain(
      "The organizer decides on a proof of transfer, and receives the money directly in their own account. This page cannot verify or reject any payment. A proof that is on hold and not yet verified can be voided on the Payments on hold page.",
    );
    expect(markup).toContain("No proofs of transfer yet");
    expect(markup).toContain("Proofs of transfer appear here after participants upload them.");
    expect(markup).not.toContain("status-badge data-text");
  });

  it("draws the columns, the statuses, the amount and the date in English", async () => {
    mockLoadDisputePayments.mockResolvedValue([
      paymentOf(),
      paymentOf({ paymentId: "pay-2", proofStatus: "rejected" }),
    ]);

    const markup = await drawnPage();

    expect(textsOfTag(markup, "th")).toEqual([
      "Participant",
      "Competition",
      "Institution",
      "Amount",
      "Status",
      "Sent",
    ]);
    expect(markup).toContain(">2 proofs of transfer</span>");
    expect(markup).toContain('data-status="closing">Needs review</span>');
    expect(markup).toContain('data-status="cancelled">Rejected</span>');
    expect(markup).toContain("IDR\u00a0150,000");
    expect(markup).toContain("10 Dec 2026, 10:30");
    expect(markup).toContain('aria-label="Proofs of transfer"');
  });

  it("counts one proof in the singular", async () => {
    mockLoadDisputePayments.mockResolvedValue([paymentOf()]);

    const markup = await drawnPage();

    expect(markup).toContain(">1 proof of transfer</span>");
  });

  it("names the paging of the table", async () => {
    mockLoadDisputePayments.mockResolvedValue(
      Array.from({ length: 11 }, (_, index) => paymentOf({ paymentId: `pay-${index}` })),
    );

    const markup = await drawnPage();

    expect(markup).toContain('aria-label="Proof of transfer pages"');
  });

  it("names the browser tab in the language of the request", async () => {
    await expect(generateMetadata()).resolves.toEqual({
      title: "Payment disputes",
      description: "The history of proofs of transfer across institutions, for handling disputes.",
    });

    vi.mocked(readRequestLanguage).mockResolvedValue("id");

    await expect(generateMetadata()).resolves.toEqual({
      title: "Sengketa pembayaran",
      description: "Riwayat bukti transfer lintas lembaga untuk penanganan sengketa.",
    });
  });
});

describe("a deleted institution on the list of payment disputes", () => {
  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)("is named in its row in %s", async (language, shownName) => {
    vi.mocked(readRequestLanguage).mockResolvedValue(language);
    mockLoadDisputePayments.mockResolvedValue([
      paymentOf({ institutionName: "Institusi dihapus" }),
    ]);
    const page = await FinanceDisputePaymentsPage();

    const markup = renderToStaticMarkup(
      <LanguageProvider language={language}>{page}</LanguageProvider>,
    );

    expect(markup).toContain(`>${shownName}<span class="ui-table-sub data-text">acme</span>`);
  });
});
