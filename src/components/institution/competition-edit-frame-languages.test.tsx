// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  DraftStepNav,
  DraftStepSubLine,
  PublishedSectionNav,
  UnsavedDraftStepNav,
  type EditStepLink,
} from "./competition-edit-frame";
import type { CompetitionStep } from "./competition-steps";

const SECTIONS = [
  { id: "satu", label: "Satu", isMissing: true },
  { id: "dua", label: "Dua", isMissing: false },
];

const STEPS: EditStepLink[] = ([1, 2, 3, 4, 5] as CompetitionStep[]).map((step) => ({
  step,
  href: `/edit?langkah=${step}`,
  isMissing: step === 2,
}));

const draw = (language: AppLanguage, children: React.ReactNode) =>
  render(<LanguageProvider language={language}>{children}</LanguageProvider>);

const stepNames = () =>
  [...document.querySelectorAll(".competition-edit-nav-step .competition-edit-nav-label")].map(
    (label) => label.textContent,
  );

const NAMES = {
  id: [
    "Informasi dasar",
    "Detail dan peserta",
    "Jadwal",
    "Pembayaran dan pembatalan",
    "Tinjau dan terbitkan",
  ],
  en: [
    "Basic information",
    "Details and participants",
    "Schedule",
    "Payment and cancellation",
    "Review and publish",
  ],
};

const WORDS = {
  id: {
    steps: "Langkah lomba",
    sections: "Bagian lomba",
    dot: "ada isian wajib yang kosong",
    sentence: "Ada isian wajib yang kosong.",
    line: "Langkah 2 dari 5 · Detail dan peserta · * wajib diisi · Ada isian wajib yang kosong.",
  },
  en: {
    steps: "Competition steps",
    sections: "Competition sections",
    dot: "a required field is empty",
    sentence: "A required field is empty.",
    line: "Step 2 of 5 · Details and participants · * required · A required field is empty.",
  },
};

describe.each(["id", "en"] as const)("the edit frame in %s", (language) => {
  const words = WORDS[language];

  it("reads the line under the title", () => {
    const { container } = draw(
      language,
      <DraftStepSubLine step={2} hasRequiredFields hasMissingRequiredField />,
    );

    expect(container.textContent).toBe(words.line);
  });

  it.each([
    ["draft", DraftStepNav, words.steps],
    ["published", PublishedSectionNav, words.sections],
  ] as const)("names the steps of a %s competition", (_name, StepNav, navName) => {
    draw(
      language,
      <StepNav steps={STEPS} currentStep={1} sections={SECTIONS} onStepLinkClick={vi.fn()} />,
    );

    expect(screen.getByRole("navigation", { name: navName })).toBeTruthy();
    expect(stepNames()).toEqual(NAMES[language]);
    expect(screen.getAllByRole("img", { name: words.dot })).toHaveLength(2);
    expect(screen.getByTitle(words.sentence)).toBeTruthy();
    cleanup();
  });

  it("names the steps before the draft exists", () => {
    draw(language, <UnsavedDraftStepNav sections={SECTIONS} />);

    expect(screen.getByRole("navigation", { name: words.steps })).toBeTruthy();
    expect(stepNames()).toEqual(NAMES[language]);
  });
});
