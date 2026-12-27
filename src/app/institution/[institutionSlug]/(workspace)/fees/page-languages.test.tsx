// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";

const { mockLoadInstitutionFeeStatement, mockListFeeRuleConsentsOfInstitution } = vi.hoisted(
  () => ({
    mockLoadInstitutionFeeStatement: vi.fn(),
    mockListFeeRuleConsentsOfInstitution: vi.fn(),
  }),
);

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/institution/seed-academy/fees",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: vi.fn(async () => ({ user: { id: "user-7" } })),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: vi.fn(async () => ({ institutionId: "inst-1" })),
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: vi.fn(async () => ({ displayName: "Seed Academy" })),
}));
vi.mock("@/server/institution-workspace/institution-media-urls", () => ({
  resolveInstitutionMediaUrl: vi.fn(async () => null),
}));
vi.mock("@/server/finance/fee-statement", () => ({
  loadInstitutionFeeStatement: mockLoadInstitutionFeeStatement,
}));
vi.mock("@/server/finance/organiser-fee-consent", () => ({
  listFeeRuleConsentsOfInstitution: mockListFeeRuleConsentsOfInstitution,
}));

import InstitutionFeeStatementPage, { generateMetadata } from "./page";

const EMPTY_STATEMENT = {
  lines: [],
  outstandingAmount: 0,
  accruedAmount: 0,
  reversedAmount: 0,
  currency: null,
  acknowledgements: [],
};

const lineOf = (overrides: Record<string, unknown>) => ({
  accrualId: "accrual-1",
  recordedAt: new Date("2026-12-10T03:00:00.000Z"),
  competitionTitle: "Lomba Esai",
  entryType: "accrued",
  reason: null,
  grossAmount: 100_000,
  currency: "IDR",
  feeBasisPoints: 250,
  feeFlatAmount: 1000,
  amount: 3500,
  ...overrides,
});

const FULL_STATEMENT = {
  lines: [
    lineOf({}),
    lineOf({
      accrualId: "accrual-2",
      entryType: "reversed",
      reason: "Salah catat",
      amount: -2500,
      feeFlatAmount: 0,
    }),
  ],
  accruedAmount: 7500,
  reversedAmount: 2500,
  outstandingAmount: 5000,
  currency: "IDR",
  acknowledgements: [
    {
      competitionId: "comp-1",
      competitionTitle: "Lomba Puisi",
      acknowledgedAt: new Date("2026-12-11T03:00:00.000Z"),
      feeBasisPoints: 250,
      feeAmount: 150_000,
      feeCurrency: "IDR",
    },
  ],
};

const CONSENT = {
  feeRuleId: "rule_g",
  feeBasisPoints: 250,
  feeFlatAmount: 1000,
  minimumFeeAmount: 5000,
  maximumFeeAmount: 50000,
  currency: "IDR",
  effectiveFrom: new Date("2027-01-03T08:00:00.000Z"),
  consentedAt: new Date("2026-12-28T03:00:00.000Z"),
};

const drawPage = async (language: AppLanguage) => {
  vi.mocked(readRequestLanguage).mockResolvedValue(language);
  const page = await InstitutionFeeStatementPage({
    params: Promise.resolve({ institutionSlug: "seed-academy" }),
  });
  document.body.innerHTML = renderToStaticMarkup(
    <LanguageProvider language={language}>{page}</LanguageProvider>,
  );
};

const textOf = (element: Element | null | undefined): string =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();

const textsOf = (selector: string): string[] =>
  [...document.querySelectorAll(selector)].map(textOf);

const tableRows = (tableIndex: number): string[][] => {
  const table = document.querySelectorAll("table")[tableIndex]!;
  return [...table.querySelectorAll("tbody tr")].map((row) => [...row.children].map(textOf));
};

const headersOf = (tableIndex: number): string[] => {
  const table = document.querySelectorAll("table")[tableIndex]!;
  return [...table.querySelectorAll("thead th")].map(textOf);
};

const backLinkOf = (): Element | null => document.querySelector("a[aria-label]");

beforeEach(() => {
  document.body.innerHTML = "";
  mockLoadInstitutionFeeStatement.mockResolvedValue(FULL_STATEMENT);
  mockListFeeRuleConsentsOfInstitution.mockResolvedValue([CONSENT]);
});

describe("the recorded service fees in English", () => {
  it("reads the heading, the notice and the way back", async () => {
    await drawPage("en");

    expect(textsOf("h1")).toEqual(["Recorded service fees"]);
    expect(document.body.textContent).toContain(
      "The service fee is not taken out of the participants' transfers.",
    );
    expect(document.body.textContent).toContain(
      "The numbers below are a record of what is owed, not a balance that we hold, and nothing is being collected yet.",
    );
    expect(backLinkOf()?.getAttribute("href")).toBe("/en/institution/seed-academy");
    expect(backLinkOf()?.getAttribute("aria-label")).toBe("Back");
  });

  it("reads the summary with its amounts", async () => {
    await drawPage("en");

    expect(textsOf("h2")).toEqual([
      "Summary",
      "Details",
      "Rate approvals",
      "Service fee approvals",
    ]);
    expect(textsOf(".stat-columns dt")).toEqual(["Total recorded", "Correction", "Not billed yet"]);
    expect(textsOf(".stat-columns dd")).toEqual(["Rp 7,500", "−Rp 2,500", "Rp 5,000"]);
  });

  it("reads each line with its rate at the time", async () => {
    await drawPage("en");

    expect(headersOf(0)).toEqual([
      "Date",
      "Competition",
      "Registration fee",
      "Rate at the time",
      "Service fee",
    ]);
    const [accrued, reversed] = tableRows(0);
    expect(accrued!.slice(1)).toEqual(["Lomba Esai", "Rp 100,000", "2.5% + Rp 1,000", "Rp 3,500"]);
    expect(reversed!.slice(1)).toEqual([
      "Lomba EsaiCorrectionSalah catat",
      "Rp 100,000",
      "2.5%",
      "−Rp 2,500",
    ]);
  });

  it("reads the rate approvals", async () => {
    await drawPage("en");

    expect(headersOf(1)).toEqual(["Name", "Approved rate", "For a fee of", "Approved on"]);
    expect(tableRows(1)[0]!.slice(0, 3)).toEqual(["Lomba Puisi", "2.5%", "Rp 150,000"]);
    expect(document.body.textContent).toContain(
      "The rates you approved before you turned on paid registration, kept exactly as they were.",
    );
  });

  it("reads the service fee approvals with the line of a rate and its start", async () => {
    await drawPage("en");

    expect(headersOf(2)).toEqual(["Approved rate", "Applies from", "Approved on"]);
    expect(tableRows(2)[0]!.slice(0, 2)).toEqual([
      "2.5% + Rp 1,000, minimum Rp 5,000, maximum Rp 50,000",
      "3 Jan 2027, 15:00 WIB",
    ]);
    expect(document.body.textContent).toContain(
      "The new service fees you approved for all competitions of your institution, kept exactly as they were.",
    );
  });

  it("names the paging of each table", async () => {
    mockLoadInstitutionFeeStatement.mockResolvedValue({
      ...FULL_STATEMENT,
      lines: Array.from({ length: 11 }, (_, index) => lineOf({ accrualId: `line-${index}` })),
      acknowledgements: Array.from({ length: 11 }, (_, index) => ({
        ...FULL_STATEMENT.acknowledgements[0]!,
        competitionId: `comp-${index}`,
      })),
    });
    mockListFeeRuleConsentsOfInstitution.mockResolvedValue(
      Array.from({ length: 11 }, (_, index) => ({ ...CONSENT, feeRuleId: `rule-${index}` })),
    );

    await drawPage("en");

    expect(document.querySelector('[aria-label="Service fee detail pages"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Rate approval pages"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Service fee approval pages"]')).not.toBeNull();
  });

  it("reads the three empty tables", async () => {
    mockLoadInstitutionFeeStatement.mockResolvedValue(EMPTY_STATEMENT);
    mockListFeeRuleConsentsOfInstitution.mockResolvedValue([]);

    await drawPage("en");

    const text = document.body.textContent;
    expect(text).toContain("No service fees yet");
    expect(text).toContain("They are recorded when you verify the first payment of a participant.");
    expect(text).toContain("No rate approvals yet");
    expect(text).toContain(
      "They are recorded when you turn on paid registration for a competition.",
    );
    expect(text).toContain("No service fee approvals yet");
    expect(text).toContain(
      "They are recorded when you approve a change to the Lombakita service fee.",
    );
  });

  it.each([
    [
      "en",
      "Recorded service fees",
      "Details of the Lombakita service fees recorded for your institution.",
    ],
    [
      "id",
      "Biaya layanan tercatat",
      "Rincian biaya layanan Lombakita yang tercatat atas lembaga Anda.",
    ],
  ] as const)("titles the tab in %s", async (language, title, description) => {
    vi.mocked(readRequestLanguage).mockResolvedValue(language);

    await expect(generateMetadata()).resolves.toEqual({ title, description });
  });
});
