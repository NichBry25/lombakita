// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";

const { mockLoadOrganiserPaymentQueue, mockLoadHostedCategories } = vi.hoisted(() => ({
  mockLoadOrganiserPaymentQueue: vi.fn(),
  mockLoadHostedCategories: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/institution/komunitas-pena/competitions/lomba-puisi/payments",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: vi.fn(async () => ({ user: { id: "user-7" } })),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: vi.fn(async () => ({ institutionId: "inst-1" })),
}));
vi.mock("@/server/competitions/competition-service", () => ({
  getCompetitionIdentityByInstitutionAndSlug: vi.fn(async () => ({
    id: "comp-1",
    title: "Lomba Puisi",
    primaryTopic: null,
  })),
}));
vi.mock("@/server/finance/organiser-payment-review", () => ({
  loadOrganiserPaymentQueue: mockLoadOrganiserPaymentQueue,
}));
vi.mock("@/server/competitions/hosted-cabang-store", () => ({
  loadHostedCategories: mockLoadHostedCategories,
  resolveRequestedCabang: vi.fn(async () => ({ kind: "cabang", categoryId: "cat_2" })),
}));

import CompetitionPaymentsPage, { generateMetadata } from "./page";

const BIOLOGI = { id: "cat_1", title: "Biologi" };
const FISIKA = { id: "cat_2", title: "Fisika" };

const queued = (index: number, status = "pending_review") => ({
  proofId: `p${index}`,
  status,
  submittedAt: new Date("2026-11-29T02:43:00Z"),
  originalFileName: `p${index}.jpg`,
  fileSizeBytes: 1000,
  owedAmount: 150000,
  currency: "IDR",
  dueAt: null,
  payer: { displayName: `Peserta ${index}` },
  sentBy: { displayName: `Peserta ${index}` },
  priorAttempts: 0,
  rejectionReason: null,
  resubmissionAllowed: true,
});

const drawPage = async (language: AppLanguage, searchParams: Record<string, string> = {}) => {
  vi.mocked(readRequestLanguage).mockResolvedValue(language);
  const page = await CompetitionPaymentsPage({
    params: Promise.resolve({
      institutionSlug: "komunitas-pena",
      competitionSlug: "lomba-puisi",
    }),
    searchParams: Promise.resolve(searchParams),
  });
  return render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>{page}</UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

const textOf = (element: Element | null | undefined): string =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();

beforeEach(() => {
  mockLoadHostedCategories.mockResolvedValue([BIOLOGI, FISIKA]);
  mockLoadOrganiserPaymentQueue.mockResolvedValue([queued(1), queued(2)]);
});

describe("the payment verification page in English", () => {
  it("reads the header of a branch", async () => {
    await drawPage("en");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Payment verification");
    expect(screen.getByText("Branch Fisika in Lomba Puisi")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Lomba Puisi" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Participants" })).toBeTruthy();
  });

  it.each([
    [1, "1 proof of transfer is waiting for your decision."],
    [2, "2 proofs of transfer are waiting for your decision."],
  ])("counts %i waiting proofs", async (count, sentence) => {
    mockLoadOrganiserPaymentQueue.mockResolvedValue(
      Array.from({ length: count }, (_, index) => queued(index)),
    );

    await drawPage("en");

    const summary = screen.getByLabelText("Proof of transfer summary");
    expect(textOf(summary.querySelector(".payments-summary-count"))).toBe(sentence);
    expect(textOf(summary.querySelector(".payments-summary-instruction"))).toBe(
      "Compare each proof of transfer with your account statement before you decide.",
    );
  });

  it("reads the search, the status choice and the queue under it", async () => {
    await drawPage("en");

    expect(screen.getByRole("searchbox", { name: "Search participants" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Search participant name…")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Search" })).toBeTruthy();
    expect(document.body.textContent).toContain("Status");
    expect(screen.getAllByRole("button", { name: "Verify" })).toHaveLength(2);
  });

  it.each([
    ["andi", "0 matching proofs of transfer"],
    ["peserta 1", "1 matching proof of transfer"],
    ["peserta", "2 matching proofs of transfer"],
  ])("counts the matches of %s", async (q, sentence) => {
    await drawPage("en", { q });

    expect(screen.getByText(sentence).getAttribute("role")).toBe("status");
  });

  it("says that nothing matched and offers to clear the filters", async () => {
    await drawPage("en", { q: "zzz" });

    expect(screen.getByText("No matching proofs of transfer")).toBeTruthy();
    expect(screen.getByText("Try another name or choose another status.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Clear filters" })).toBeTruthy();
  });

  it("names the paging", async () => {
    mockLoadOrganiserPaymentQueue.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) => queued(index)),
    );

    await drawPage("en", { baris: "5" });

    expect(document.querySelector('[aria-label="Proof of transfer pages"]')).not.toBeNull();
  });

  it.each([
    [
      "en",
      "Payment verification",
      "Review the participants' proofs of transfer for a paid competition.",
    ],
    ["id", "Verifikasi pembayaran", "Tinjau bukti transfer peserta untuk lomba berbayar."],
  ] as const)("titles the tab in %s", async (language, title, description) => {
    vi.mocked(readRequestLanguage).mockResolvedValue(language);

    await expect(generateMetadata()).resolves.toEqual({ title, description });
  });
});

describe("the status choices of the queue", () => {
  it.each([
    ["en", ["All", "Needs review", "Verified", "Rejected", "Voided by Lombakita staff"]],
    ["id", ["Semua", "Perlu ditinjau", "Diverifikasi", "Ditolak", "Dibatalkan platform"]],
  ] as const)("are named in %s", async (language, names) => {
    await drawPage(language);

    fireEvent.click(screen.getByRole("button", { name: /Status/ }));

    const options = await screen.findAllByRole("option");
    expect(options.map(textOf)).toEqual(names);
  });
});
