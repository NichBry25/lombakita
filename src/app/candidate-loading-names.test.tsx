// @vitest-environment jsdom

import type { ComponentType } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import RegistrationDetailLoading from "./candidate-dashboard/registrations/[registrationId]/loading";
import CandidateDashboardLoading from "./candidate-dashboard/loading";
import CandidateResultsLoading from "./candidate-dashboard/results/loading";
import RegistrationFormLoading from "./competitions/[institutionSlug]/[slug]/registration/loading";
import InboxLoading from "./inbox/loading";
import ProfileEditLoading from "./profile/edit/loading";
import ProfileLoading from "./profile/loading";
import SavedLoading from "./saved/loading";

const loadingStates: Array<[string, ComponentType, string, string]> = [
  ["inbox", InboxLoading, "Memuat kotak masuk", "Loading inbox"],
  [
    "candidate-dashboard",
    CandidateDashboardLoading,
    "Memuat dasbor kandidat",
    "Loading candidate dashboard",
  ],
  ["registration", RegistrationDetailLoading, "Memuat pendaftaran", "Loading registration"],
  ["results", CandidateResultsLoading, "Memuat hasil", "Loading results"],
  [
    "registration form",
    RegistrationFormLoading,
    "Memuat formulir pendaftaran",
    "Loading registration form",
  ],
  ["profile", ProfileLoading, "Memuat profil", "Loading profile"],
  ["profile editor", ProfileEditLoading, "Memuat editor profil", "Loading profile editor"],
  ["saved", SavedLoading, "Memuat lomba tersimpan", "Loading saved competitions"],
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

describe("the names of the candidate loading states", () => {
  it.each(loadingStates)(
    "names the %s loading state in the language of the page",
    (_route, Loading, indonesianName, englishName) => {
      expect(mainNameOfRendered(Loading, "id")).toBe(indonesianName);
      expect(mainNameOfRendered(Loading, "en")).toBe(englishName);
    },
  );
});
