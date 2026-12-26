// @vitest-environment jsdom

import type { ComponentType } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import FeaturedLoading from "./admin/featured/loading";
import HostChecksLoading from "./admin/host-checks/loading";
import InstitutionsLoading from "./admin/institutions/loading";
import AdminLoading from "./admin/loading";
import ModerationLoading from "./admin/moderation/loading";
import RepostLoading from "./admin/reposts/[competitionId]/loading";
import IncompleteDraftsLoading from "./admin/reposts/kurang-lengkap/loading";
import RepostsLoading from "./admin/reposts/loading";
import DraftsToReviewLoading from "./admin/reposts/perlu-ditinjau/loading";
import VerificationLoading from "./admin/verification/loading";
import FeeRulesLoading from "./finance/fee-rules/loading";
import FinanceLoading from "./finance/loading";
import PaymentLoading from "./finance/payments/[paymentId]/loading";
import PaymentsLoading from "./finance/payments/loading";
import HeldPaymentsLoading from "./finance/payments/tertahan/loading";

const loadingStates: Array<[string, ComponentType, string, string]> = [
  ["featured", FeaturedLoading, "Memuat penempatan unggulan", "Loading featured placement"],
  [
    "organizer checks",
    HostChecksLoading,
    "Memuat pemeriksaan penyelenggara",
    "Loading organizer checks",
  ],
  ["institutions", InstitutionsLoading, "Memuat institusi", "Loading institutions"],
  ["admin", AdminLoading, "Memuat Platform Operations", "Loading Platform Operations"],
  ["moderation", ModerationLoading, "Memuat moderasi", "Loading moderation"],
  ["repost", RepostLoading, "Memuat repost", "Loading repost"],
  [
    "incomplete drafts",
    IncompleteDraftsLoading,
    "Memuat draf yang kurang lengkap",
    "Loading incomplete drafts",
  ],
  ["reposts", RepostsLoading, "Memuat daftar repost", "Loading repost list"],
  [
    "drafts to review",
    DraftsToReviewLoading,
    "Memuat draf yang perlu ditinjau",
    "Loading drafts to review",
  ],
  [
    "verification queue",
    VerificationLoading,
    "Memuat antrean verifikasi institusi",
    "Loading institution verification queue",
  ],
  ["fee rules", FeeRulesLoading, "Memuat aturan biaya platform", "Loading platform fee rules"],
  ["finance", FinanceLoading, "Memuat Finance Operations", "Loading Finance Operations"],
  ["payment", PaymentLoading, "Memuat rincian pembayaran", "Loading payment details"],
  ["payments", PaymentsLoading, "Memuat sengketa pembayaran", "Loading payment disputes"],
  ["held payments", HeldPaymentsLoading, "Memuat pembayaran tertahan", "Loading payments on hold"],
];

const mainNameOfRendered = (Loading: ComponentType, language: AppLanguage): string | null => {
  const { unmount } = render(
    <LanguageProvider language={language}>
      <Loading />
    </LanguageProvider>,
  );
  const name = screen.getByRole("main").getAttribute("aria-label");
  unmount();
  return name;
};

describe("the names of the staff loading states", () => {
  it.each(loadingStates)(
    "names the %s loading state in the language of the page",
    (_state, Loading, indonesianName, englishName) => {
      expect(mainNameOfRendered(Loading, "id")).toBe(indonesianName);
      expect(mainNameOfRendered(Loading, "en")).toBe(englishName);
    },
  );
});
