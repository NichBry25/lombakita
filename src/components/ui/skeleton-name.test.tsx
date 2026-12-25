import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";
import { ListPageSkeleton, PageShellSkeleton } from "./page-skeletons";

const nameOfSkeletonIn = (language: AppLanguage, skeleton: React.ReactNode): string | null => {
  const view = render(<LanguageProvider language={language}>{skeleton}</LanguageProvider>);
  const name = screen.getByRole("main").getAttribute("aria-label");
  view.unmount();
  return name;
};

describe("the name of a loading page", () => {
  it.each(["id", "en"] as const)("shows a string name as it is with %s", (language) => {
    const skeleton = <PageShellSkeleton label="Mengalihkan" />;

    expect(nameOfSkeletonIn(language, skeleton)).toBe("Mengalihkan");
  });

  it.each([
    ["id", "Memuat halaman"],
    ["en", "Loading page"],
  ] as const)("shows the %s name of a pair", (language, name) => {
    const skeleton = <PageShellSkeleton label={loadingNamePairOf("page")} />;

    expect(nameOfSkeletonIn(language, skeleton)).toBe(name);
  });

  it.each([
    ["id", "Memuat daftar"],
    ["en", "Loading list"],
  ] as const)("names the list skeleton by default with %s", (language, name) => {
    expect(nameOfSkeletonIn(language, <ListPageSkeleton />)).toBe(name);
  });
});
