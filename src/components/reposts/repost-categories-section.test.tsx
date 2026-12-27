// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { RepostCategoriesSection } from "@/components/reposts/repost-categories-section";
import { emptyRepostCabang } from "@/components/reposts/repost-form-values";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/klaim/competition-1",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
});

const renderSectionWithTwoCabang = () =>
  render(
    <UIPrimitivesProvider>
      <RepostCategoriesSection
        categories={[emptyRepostCabang("Cabang satu"), emptyRepostCabang("Cabang dua")]}
        errors={{}}
        checkNotes={{}}
        today="2026-12-24"
        isPublished={false}
        onStructureChange={() => {}}
        onCategoryChange={() => {}}
        guidebookUploadRoute={{
          apiBasePath: "/api/v1/reposts",
          expectedUserId: null,
          resolveCompetitionId: async () => null,
        }}
        onGuidebookFileChange={() => {}}
      />
    </UIPrimitivesProvider>,
  );

describe("removing a cabang of a repost", () => {
  it("opens from a red icon-only button", () => {
    renderSectionWithTwoCabang();

    const trash = screen.getByRole("button", { name: "Hapus cabang 1" });

    expect(trash.getAttribute("data-tone")).toBe("danger");
  });
});
