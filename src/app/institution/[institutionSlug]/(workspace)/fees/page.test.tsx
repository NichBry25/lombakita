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

describe("the paging of the fee statement tables", () => {
  const countOf = <Row,>(count: number, build: (index: number) => Row): Row[] =>
    Array.from({ length: count }, (_, index) => build(index + 1));

  const lineOf = (index: number) => ({
    accrualId: `accrual-${index}`,
    recordedAt: new Date("2026-12-10T03:00:00.000Z"),
    competitionTitle: `Lomba rincian ${index}`,
    entryType: "accrued",
    reason: null,
    grossAmount: 100_000,
    currency: "IDR",
    feeBasisPoints: 250,
    feeFlatAmount: 0,
    amount: 2_500,
  });

  const acknowledgementOf = (index: number) => ({
    competitionId: `comp-${index}`,
    competitionTitle: `Lomba persetujuan ${index}`,
    acknowledgedAt: new Date("2026-12-11T03:00:00.000Z"),
    feeBasisPoints: 250,
    feeAmount: 2_500,
    feeCurrency: "IDR",
  });

  const consentOf = (index: number) => ({
    feeRuleId: `rule-${index}`,
    feeBasisPoints: 100 + index,
    feeFlatAmount: 0,
    minimumFeeAmount: null,
    maximumFeeAmount: null,
    currency: "IDR",
    effectiveFrom: new Date("2027-01-03T08:00:00.000Z"),
    consentedAt: new Date("2026-12-28T03:00:00.000Z"),
  });

  it("shows 10 of 11 rows in each of the three tables, each with its paging label", async () => {
    mockLoadInstitutionFeeStatement.mockResolvedValue({
      ...EMPTY_STATEMENT,
      lines: countOf(11, lineOf),
      acknowledgements: countOf(11, acknowledgementOf),
    });
    mockListFeeRuleConsentsOfInstitution.mockResolvedValue(countOf(11, consentOf));

    const html = await renderPage();

    expect(html).toContain("Lomba rincian 10");
    expect(html).not.toContain("Lomba rincian 11");
    expect(html).toContain("Lomba persetujuan 10");
    expect(html).not.toContain("Lomba persetujuan 11");
    expect(html.match(/1–10 dari 11/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Halaman rincian biaya layanan"');
    expect(html).toContain('aria-label="Halaman persetujuan tarif"');
    expect(html).toContain('aria-label="Halaman persetujuan biaya layanan"');
  });

  it("stands each of the three tables on the page under its heading, with no card", async () => {
    mockLoadInstitutionFeeStatement.mockResolvedValue({
      ...EMPTY_STATEMENT,
      lines: countOf(1, lineOf),
      acknowledgements: countOf(1, acknowledgementOf),
    });
    mockListFeeRuleConsentsOfInstitution.mockResolvedValue(countOf(1, consentOf));

    const html = await renderPage();

    for (const heading of ["Rincian", "Persetujuan tarif", "Persetujuan biaya layanan"]) {
      expect(html).toContain(
        `<section class="ui-page-section"><div class="page-card-head"><h2>${heading}</h2>`,
      );
    }
    expect(html.match(/ui-table-frame/g)).toHaveLength(3);
    expect(html).not.toContain('class="page-card"');
  });

  it("shows no paging when the three tables have no rows", async () => {
    const html = await renderPage();

    expect(html).not.toContain("registration-table-paging");
  });
});
