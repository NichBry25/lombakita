// @vitest-environment jsdom

import type { ComponentType } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import AuditLogLoading from "./institution/[institutionSlug]/(workspace)/audit-log/loading";
import CompetitionEditLoading from "./institution/[institutionSlug]/(workspace)/competitions/[competitionSlug]/edit/loading";
import CompetitionManageLoading from "./institution/[institutionSlug]/(workspace)/competitions/[competitionSlug]/loading";
import ParticipantReviewLoading from "./institution/[institutionSlug]/(workspace)/competitions/[competitionSlug]/participants/[registrationId]/loading";
import ParticipantsLoading from "./institution/[institutionSlug]/(workspace)/competitions/[competitionSlug]/participants/loading";
import CompetitionPaymentsLoading from "./institution/[institutionSlug]/(workspace)/competitions/[competitionSlug]/payments/loading";
import InstitutionCompetitionsLoading from "./institution/[institutionSlug]/(workspace)/competitions/loading";
import CompetitionCreateLoading from "./institution/[institutionSlug]/(workspace)/competitions/new/loading";
import FeesLoading from "./institution/[institutionSlug]/(workspace)/fees/loading";
import InstitutionSettingsLoading from "./institution/[institutionSlug]/(workspace)/settings/loading";
import InstitutionTeamLoading from "./institution/[institutionSlug]/(workspace)/team/loading";
import InstitutionVerificationLoading from "./institution/[institutionSlug]/(workspace)/verification/loading";
import InstitutionCreateLoading from "./institution/create/loading";
import RecruiterDashboardLoading from "./recruiter-dashboard/loading";

const loadingStates: Array<[string, ComponentType, string, string]> = [
  ["audit log", AuditLogLoading, "Memuat log audit", "Loading audit log"],
  [
    "competition editor",
    CompetitionEditLoading,
    "Memuat editor lomba",
    "Loading competition editor",
  ],
  ["competition", CompetitionManageLoading, "Memuat lomba", "Loading competition"],
  [
    "participant details",
    ParticipantReviewLoading,
    "Memuat detail peserta",
    "Loading participant details",
  ],
  ["participants", ParticipantsLoading, "Memuat peserta", "Loading participants"],
  [
    "payment verification",
    CompetitionPaymentsLoading,
    "Memuat bukti transfer",
    "Loading payment verification",
  ],
  [
    "competitions",
    InstitutionCompetitionsLoading,
    "Memuat lomba institusi",
    "Loading competitions",
  ],
  [
    "competition form",
    CompetitionCreateLoading,
    "Memuat formulir lomba",
    "Loading the competition form",
  ],
  ["service fees", FeesLoading, "Memuat tagihan biaya layanan", "Loading recorded service fees"],
  [
    "settings",
    InstitutionSettingsLoading,
    "Memuat pengaturan institusi",
    "Loading institution settings",
  ],
  ["team", InstitutionTeamLoading, "Memuat anggota institusi", "Loading institution members"],
  [
    "verification",
    InstitutionVerificationLoading,
    "Memuat verifikasi institusi",
    "Loading verified checkmark",
  ],
  [
    "create institution",
    InstitutionCreateLoading,
    "Memuat formulir institusi",
    "Loading institution form",
  ],
  [
    "organizer dashboard",
    RecruiterDashboardLoading,
    "Memuat dasbor perekrut",
    "Loading Organizer Dashboard",
  ],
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

describe("the names of the institution loading states", () => {
  it.each(loadingStates)(
    "names the %s loading state in the language of the page",
    (_state, Loading, indonesianName, englishName) => {
      expect(mainNameOfRendered(Loading, "id")).toBe(indonesianName);
      expect(mainNameOfRendered(Loading, "en")).toBe(englishName);
    },
  );
});
