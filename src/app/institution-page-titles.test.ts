// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";

// A page title reads nothing but the language, so the server modules the pages import stay unloaded.
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: vi.fn() }));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: vi.fn(),
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: vi.fn(),
}));
vi.mock("@/server/institution-workspace/institution-media-urls", () => ({
  resolveInstitutionMediaUrl: vi.fn(),
}));
vi.mock("@/server/finance/fee-statement", () => ({ loadInstitutionFeeStatement: vi.fn() }));
vi.mock("@/server/finance/organiser-fee-consent", () => ({
  listFeeRuleConsentsOfInstitution: vi.fn(),
}));
vi.mock("@/server/finance/organiser-payment-review", () => ({
  loadOrganiserPaymentQueue: vi.fn(),
}));
vi.mock("@/server/competitions/competition-service", () => ({
  getCompetitionIdentityByInstitutionAndSlug: vi.fn(),
}));
vi.mock("@/server/competitions/hosted-cabang-store", () => ({
  loadHostedCategories: vi.fn(),
  resolveRequestedCabang: vi.fn(),
}));

import { generateMetadata as paymentsMetadata } from "./institution/[institutionSlug]/(workspace)/competitions/[competitionSlug]/payments/page";
import { generateMetadata as serviceFeesMetadata } from "./institution/[institutionSlug]/(workspace)/fees/page";

const pageTitles: Array<[string, AppLanguage, () => Promise<unknown>, string, string]> = [
  [
    "service fees",
    "id",
    serviceFeesMetadata,
    "Biaya layanan tercatat",
    "Rincian biaya layanan Lombakita yang tercatat atas lembaga Anda.",
  ],
  [
    "service fees",
    "en",
    serviceFeesMetadata,
    "Recorded service fees",
    "Details of the Lombakita service fees recorded for your institution.",
  ],
  [
    "payment verification",
    "id",
    paymentsMetadata,
    "Verifikasi pembayaran",
    "Tinjau bukti transfer peserta untuk lomba berbayar.",
  ],
  [
    "payment verification",
    "en",
    paymentsMetadata,
    "Payment verification",
    "Review the participants' proofs of transfer for a paid competition.",
  ],
];

describe("the tab titles of the institution pages", () => {
  it.each(pageTitles)(
    "titles the %s page in %s",
    async (_page, language, readMetadata, title, description) => {
      vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);

      await expect(readMetadata()).resolves.toEqual({ title, description });
    },
  );
});
