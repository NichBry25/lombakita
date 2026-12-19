// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const DB = { name: "the-database" };

const { mockRequireRolePage, mockRequireAdminInstitutionBySlug, mockLoadInstitutionFeeStatement } =
  vi.hoisted(() => ({
    mockRequireRolePage: vi.fn(),
    mockRequireAdminInstitutionBySlug: vi.fn(),
    mockLoadInstitutionFeeStatement: vi.fn(),
  }));

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/db/client", () => ({ getDb: () => DB }));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: mockRequireAdminInstitutionBySlug,
}));
vi.mock("@/server/finance/fee-statement", () => ({
  loadInstitutionFeeStatement: mockLoadInstitutionFeeStatement,
}));

import InstitutionFeeStatementPage from "./page";

const EMPTY_STATEMENT = {
  lines: [],
  outstandingAmount: 0,
  accruedAmount: 0,
  reversedAmount: 0,
  currency: null,
  acknowledgements: [],
};

const renderPage = async (): Promise<string> => {
  const page = await InstitutionFeeStatementPage({
    params: Promise.resolve({ institutionSlug: "seed-academy" }),
  });
  return renderToStaticMarkup(page);
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireRolePage.mockResolvedValue({ user: { id: "user-7" } });
  mockRequireAdminInstitutionBySlug.mockResolvedValue({ institutionId: "inst-1" });
  mockLoadInstitutionFeeStatement.mockResolvedValue(EMPTY_STATEMENT);
});

describe("the institution fee statement page", () => {
  it("has no subtitle under Biaya layanan tercatat", async () => {
    const html = await renderPage();

    expect(html).toContain("Biaya layanan tercatat");
    expect(html).not.toContain("Atas setiap pembayaran");
  });
});
