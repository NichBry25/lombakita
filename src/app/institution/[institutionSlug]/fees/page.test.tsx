// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const DB = { name: "the-database" };

const {
  mockRedirect,
  mockRequireRolePage,
  mockRequireAdminInstitutionBySlug,
  mockLoadInstitutionFeeStatement,
  mockListFeeRuleConsentsOfInstitution,
  mockLoadVerificationSummary,
  mockResolveInstitutionMediaUrl,
} = vi.hoisted(() => ({
  mockRedirect: vi.fn((): never => {
    throw new Error("NEXT_REDIRECT");
  }),
  mockRequireRolePage: vi.fn(),
  mockRequireAdminInstitutionBySlug: vi.fn(),
  mockLoadInstitutionFeeStatement: vi.fn(),
  mockListFeeRuleConsentsOfInstitution: vi.fn(),
  mockLoadVerificationSummary: vi.fn(),
  mockResolveInstitutionMediaUrl: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/db/client", () => ({ getDb: () => DB }));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: mockRequireAdminInstitutionBySlug,
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: mockLoadVerificationSummary,
}));
vi.mock("@/server/institution-workspace/institution-media-urls", () => ({
  resolveInstitutionMediaUrl: mockResolveInstitutionMediaUrl,
}));
vi.mock("@/server/finance/fee-statement", () => ({
  loadInstitutionFeeStatement: mockLoadInstitutionFeeStatement,
}));
vi.mock("@/server/finance/organiser-fee-consent", () => ({
  listFeeRuleConsentsOfInstitution: mockListFeeRuleConsentsOfInstitution,
}));

import { MotifTile } from "@/components/brand/motif-tile";
import { AccessError } from "@/server/auth/access-core";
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
  mockListFeeRuleConsentsOfInstitution.mockResolvedValue([]);
  mockLoadVerificationSummary.mockResolvedValue({ displayName: "Seed Academy" });
  mockResolveInstitutionMediaUrl.mockResolvedValue(null);
});

describe("the institution fee statement page", () => {
  it("has no subtitle under Biaya layanan tercatat", async () => {
    const html = await renderPage();

    expect(html).toContain("Biaya layanan tercatat");
    expect(html).not.toContain("Atas setiap pembayaran");
  });

  it("reads neither the summary nor the logo for a person who is not a member", async () => {
    mockRequireAdminInstitutionBySlug.mockRejectedValue(
      new AccessError("forbidden", 403, "Not a member"),
    );

    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(mockRedirect).toHaveBeenCalledWith("/");
    expect(mockLoadVerificationSummary).not.toHaveBeenCalled();
    expect(mockResolveInstitutionMediaUrl).not.toHaveBeenCalled();
  });

  it("shows the institution's logo in the header when it has one", async () => {
    mockResolveInstitutionMediaUrl.mockResolvedValue("https://files.test/logo.png");

    const html = await renderPage();

    expect(html).toContain('class="header-picture-tile"');
    expect(html).toContain('<img src="https://files.test/logo.png"');
    expect(html).not.toContain("motif-tile");
  });

  it("shows the motif tile in the header when the institution has no logo", async () => {
    const html = await renderPage();

    expect(html).toContain('class="motif-tile"');
    expect(html).not.toContain("<img");
  });

  it("turns the logo key of the summary of its own slug into the address", async () => {
    mockLoadVerificationSummary.mockResolvedValue({
      displayName: "Seed Academy",
      logoR2Key: "institutions/seed-academy/logo.png",
    });

    await renderPage();

    expect(mockLoadVerificationSummary).toHaveBeenCalledWith("seed-academy");
    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledTimes(1);
    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledWith(
      "institutions/seed-academy/logo.png",
    );
  });

  it("seeds the motif tile with the institution's name and not with the page title", async () => {
    const html = await renderPage();

    expect(html).toContain(renderToStaticMarkup(<MotifTile seedText="Seed Academy" />));
    expect(html).not.toContain(
      renderToStaticMarkup(<MotifTile seedText="Biaya layanan tercatat" />),
    );
  });

  it("lists the consents to fee rules", async () => {
    mockListFeeRuleConsentsOfInstitution.mockResolvedValue([
      {
        feeRuleId: "rule_g",
        feeBasisPoints: 250,
        feeFlatAmount: 0,
        minimumFeeAmount: null,
        maximumFeeAmount: null,
        currency: "IDR",
        effectiveFrom: new Date("2027-01-03T08:00:00.000Z"),
        consentedAt: new Date("2026-12-28T03:00:00.000Z"),
      },
    ]);

    const html = await renderPage();

    expect(mockListFeeRuleConsentsOfInstitution).toHaveBeenCalledWith("inst-1", DB);
    expect(html).toContain("Persetujuan biaya layanan");
    expect(html).toContain("2,5%");
    expect(html).toContain("3 Jan 2027, 15.00 WIB");
    expect(html).toMatch(/<time dateTime="2027-01-03T08:00:00.000Z">3 Jan 2027, 15.00 WIB<\/time>/);
  });

  it("says when there is no consent yet", async () => {
    const html = await renderPage();

    expect(html).toContain("Belum ada persetujuan biaya layanan");
  });
});
