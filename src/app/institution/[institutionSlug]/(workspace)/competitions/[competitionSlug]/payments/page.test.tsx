// @vitest-environment node

import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { notFound, redirect } from "next/navigation";

const DB = { name: "the-database" };

const {
  mockRequireRolePage,
  mockRequireAdminInstitutionBySlug,
  mockGetCompetitionIdentity,
  mockLoadOrganiserPaymentQueue,
  mockLoadHostedCategories,
  mockResolveRequestedCabang,
  mockOrganiserPaymentQueue,
  mockTileHeader,
} = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockRequireAdminInstitutionBySlug: vi.fn(),
  mockGetCompetitionIdentity: vi.fn(),
  mockLoadOrganiserPaymentQueue: vi.fn(),
  mockLoadHostedCategories: vi.fn(),
  mockResolveRequestedCabang: vi.fn(),
  mockOrganiserPaymentQueue: vi.fn(),
  mockTileHeader: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn() }),
}));
// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/db/client", () => ({ getDb: () => DB }));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: mockRequireAdminInstitutionBySlug,
}));
vi.mock("@/server/competitions/competition-service", () => ({
  getCompetitionIdentityByInstitutionAndSlug: mockGetCompetitionIdentity,
}));
vi.mock("@/server/finance/organiser-payment-review", () => ({
  loadOrganiserPaymentQueue: mockLoadOrganiserPaymentQueue,
}));
vi.mock("@/server/competitions/hosted-cabang-store", () => ({
  loadHostedCategories: mockLoadHostedCategories,
  resolveRequestedCabang: mockResolveRequestedCabang,
}));
vi.mock("@/components/finance/organiser-payment-queue", () => ({
  OrganiserPaymentQueue: (props: Record<string, unknown>) => {
    mockOrganiserPaymentQueue(props);
    return null;
  },
}));
vi.mock("@/components/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui")>()),
  TileHeader: (props: Record<string, unknown>) => {
    mockTileHeader(props);
    return null;
  },
}));

vi.mock("./payment-queue-controls", () => ({ PaymentQueueControls: () => null }));

import CompetitionPaymentsPage from "./page";

const COMPETITION_PATH = "/institution/komunitas-pena/competitions/lomba-puisi-2027";
const BIOLOGI = { id: "cat_1", title: "Biologi", position: 0, feeWaves: [] };
const FISIKA = { id: "cat_2", title: "Fisika", position: 1, feeWaves: [{ amount: 60000 }] };

const renderPage = async (searchParams: Record<string, string> = {}): Promise<string> => {
  const page = await CompetitionPaymentsPage({
    params: Promise.resolve({
      institutionSlug: "komunitas-pena",
      competitionSlug: "lomba-puisi-2027",
    }),
    searchParams: Promise.resolve(searchParams),
  });
  return renderToStaticMarkup(page);
};

const throwOnce = (mocked: unknown, message: string) => {
  vi.mocked(mocked as () => never).mockImplementationOnce(() => {
    throw new Error(message);
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireRolePage.mockResolvedValue({ user: { id: "user-7" } });
  mockRequireAdminInstitutionBySlug.mockResolvedValue({
    institutionId: "inst-1",
    actorMembershipId: "m-1",
  });
  mockGetCompetitionIdentity.mockResolvedValue({ id: "comp-1", title: "Lomba Puisi 2027" });
  mockLoadOrganiserPaymentQueue.mockResolvedValue([]);
});

describe("the organizer payments page per cabang", () => {
  it("queues the transfers of the cabang it names", async () => {
    mockLoadHostedCategories.mockResolvedValue([BIOLOGI, FISIKA]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "cabang", categoryId: "cat_2" });

    await renderPage({ cabang: "cat_2" });

    expect(mockLoadOrganiserPaymentQueue).toHaveBeenCalledWith("inst-1", "comp-1", DB, "cat_2");
    expect(mockTileHeader).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Verifikasi pembayaran",
        subLine: "Cabang Fisika di Lomba Puisi 2027",
        endLink: expect.objectContaining({
          href: `${COMPETITION_PATH}/participants?cabang=cat_2`,
        }),
      }),
    );
  });

  it("answers not found for a cabang of another competition", async () => {
    mockLoadHostedCategories.mockResolvedValue([BIOLOGI, FISIKA]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "not_found" });
    throwOnce(notFound, "NEXT_NOT_FOUND");

    await expect(renderPage({ cabang: "cat_other" })).rejects.toThrow("NEXT_NOT_FOUND");

    expect(notFound).toHaveBeenCalled();
    expect(mockLoadOrganiserPaymentQueue).not.toHaveBeenCalled();
  });

  it("sends a competition of several cabang without a cabang to its dashboard", async () => {
    mockLoadHostedCategories.mockResolvedValue([BIOLOGI, FISIKA]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "choice_required" });
    throwOnce(redirect, "NEXT_REDIRECT");

    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(redirect).toHaveBeenCalledWith(COMPETITION_PATH);
    expect(mockLoadOrganiserPaymentQueue).not.toHaveBeenCalled();
  });

  it("keeps today's header for the only cabang", async () => {
    mockLoadHostedCategories.mockResolvedValue([BIOLOGI]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "cabang", categoryId: "cat_1" });

    await renderPage();

    expect(mockLoadOrganiserPaymentQueue).toHaveBeenCalledWith("inst-1", "comp-1", DB, "cat_1");
    expect(mockTileHeader).toHaveBeenCalledWith(
      expect.objectContaining({
        subLine: "Lomba Puisi 2027",
        endLink: expect.objectContaining({ href: `${COMPETITION_PATH}/participants` }),
      }),
    );
  });
});

describe("the organizer payments page filters", () => {
  const queued = (proofId: string, name: string, status: string) => ({
    proofId,
    status,
    submittedAt: new Date("2026-11-29T02:43:00Z"),
    originalFileName: `${proofId}.jpg`,
    fileSizeBytes: 1000,
    owedAmount: 150000,
    currency: "IDR",
    dueAt: null,
    payer: { displayName: name },
    sentBy: { displayName: name },
    priorAttempts: 0,
    rejectionReason: null,
    resubmissionAllowed: true,
  });

  beforeEach(() => {
    mockLoadHostedCategories.mockResolvedValue([BIOLOGI]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "cabang", categoryId: "cat_1" });
    mockLoadOrganiserPaymentQueue.mockResolvedValue([
      queued("p1", "Bela Rahma", "pending_review"),
      queued("p2", "Dewi Anggraini", "pending_review"),
      queued("p3", "Andi Saputra", "rejected"),
    ]);
  });

  const shownProofIds = (): string[] => {
    const props = mockOrganiserPaymentQueue.mock.calls.at(-1)?.[0] as
      | { proofs: { proofId: string }[] }
      | undefined;
    return props?.proofs.map((proof) => proof.proofId) ?? [];
  };

  it("hands the card the time of the first proof and whether an earlier proof was rejected", async () => {
    mockLoadOrganiserPaymentQueue.mockResolvedValue([
      {
        ...queued("p1", "Bela Rahma", "pending_review"),
        firstProofSubmittedAt: new Date("2026-11-27T02:43:00Z"),
        wasRejectedBefore: true,
      },
      {
        ...queued("p2", "Dewi Anggraini", "pending_review"),
        firstProofSubmittedAt: null,
        wasRejectedBefore: false,
      },
    ]);

    await renderPage();

    const props = mockOrganiserPaymentQueue.mock.calls.at(-1)?.[0] as { proofs: unknown[] };
    expect(props.proofs).toMatchObject([
      { firstProofSubmittedAt: "2026-11-27T02:43:00.000Z", wasRejectedBefore: true },
      { firstProofSubmittedAt: null, wasRejectedBefore: false },
    ]);
  });

  it("narrows the cards by name and status while the waiting count stays the whole queue", async () => {
    const html = await renderPage({ q: "andi", status: "rejected" });

    expect(shownProofIds()).toEqual(["p3"]);
    expect(html).toContain('<span class="data-text">2</span> bukti transfer menunggu keputusan');
  });

  it("says nothing matched, apart from an empty queue, when the filters leave no card", async () => {
    const html = await renderPage({ q: "zzz" });

    expect(mockOrganiserPaymentQueue).not.toHaveBeenCalled();
    expect(html).toContain("Tidak ada bukti transfer yang cocok");
    expect(html).not.toContain("Belum ada bukti transfer");
  });

  const clearLinkOf = (html: string): string | undefined => {
    const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
    const clearAnchor = anchors.find((anchor) => anchor.includes("Bersihkan filter"));
    return clearAnchor?.match(/href="([^"]*)"/)?.[1]?.replaceAll("&amp;", "&");
  };

  it("clears the search and the status from the empty state, keeps the rows and opens page 1", async () => {
    const html = await renderPage({ q: "zzz", status: "rejected", baris: "5", page: "2" });

    expect(clearLinkOf(html)).toBe(`${COMPETITION_PATH}/payments?baris=5`);
  });

  it("clears to the bare page when the address names no rows", async () => {
    const html = await renderPage({ q: "zzz" });

    expect(clearLinkOf(html)).toBe(`${COMPETITION_PATH}/payments`);
  });
});

describe("the organizer payments paging", () => {
  const proofOf = (index: number) => ({
    proofId: `p${index}`,
    status: "pending_review",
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

  const shownProofCount = (): number => {
    const props = mockOrganiserPaymentQueue.mock.calls.at(-1)?.[0] as
      | { proofs: unknown[] }
      | undefined;
    return props?.proofs.length ?? 0;
  };

  beforeEach(() => {
    mockLoadHostedCategories.mockResolvedValue([BIOLOGI]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "cabang", categoryId: "cat_1" });
    mockLoadOrganiserPaymentQueue.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) => proofOf(index)),
    );
  });

  it("shows the range pill, the arrows and the rows choice, and the next page keeps the rows", async () => {
    const html = await renderPage({ baris: "5" });

    expect(shownProofCount()).toBe(5);
    expect(html).toContain("1–5 dari 12");
    expect(html).toContain("Halaman 1 dari 3");
    expect(html).toContain("5 baris");
    expect(html).toContain(`href="${COMPETITION_PATH}/payments?baris=5&amp;page=2"`);
  });

  it("shows 20 rows when the address names none, and for a number that is not one of the four choices", async () => {
    await renderPage();
    const withNoChoice = shownProofCount();
    await renderPage({ baris: "100000" });

    expect([withNoChoice, shownProofCount()]).toEqual([12, 12]);
  });

  it("shows no paging when the queue is empty", async () => {
    mockLoadOrganiserPaymentQueue.mockResolvedValue([]);

    const html = await renderPage();

    expect(html).not.toContain("Baris per halaman");
  });
});
