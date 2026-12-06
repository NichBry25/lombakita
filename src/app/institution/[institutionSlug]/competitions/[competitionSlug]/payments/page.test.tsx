// @vitest-environment node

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
  mockPageHeader,
} = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockRequireAdminInstitutionBySlug: vi.fn(),
  mockGetCompetitionIdentity: vi.fn(),
  mockLoadOrganiserPaymentQueue: vi.fn(),
  mockLoadHostedCategories: vi.fn(),
  mockResolveRequestedCabang: vi.fn(),
  mockOrganiserPaymentQueue: vi.fn(),
  mockPageHeader: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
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
  PageHeader: (props: Record<string, unknown>) => {
    mockPageHeader(props);
    return null;
  },
}));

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
    expect(mockPageHeader).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Verifikasi pembayaran",
        description: "Cabang Fisika di Lomba Puisi 2027",
        action: expect.objectContaining({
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
    expect(mockPageHeader).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "Lomba Puisi 2027",
        action: expect.objectContaining({ href: `${COMPETITION_PATH}/participants` }),
      }),
    );
  });
});
