// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CompetitionImageSection } from "./competition-image-section";

afterEach(() => {
  cleanup();
});

const renderSectionWithOneImage = () =>
  render(
    <UIPrimitivesProvider>
      <CompetitionImageSection
        competitionId="competition-1"
        apiBasePath="/api/v1/reposts"
        heading="Gambar"
        helpText="Poster lomba."
        initialImages={[{ id: "image-1", previewUrl: null }]}
        expectedUserId="user-1"
      />
    </UIPrimitivesProvider>,
  );

describe("removing an image of a competition", () => {
  it("opens from a red icon-only button", () => {
    renderSectionWithOneImage();

    const trash = screen.getByRole("button", { name: "Hapus gambar 1" });

    expect(trash.getAttribute("data-tone")).toBe("danger");
  });

  it("ends in a red main button", () => {
    renderSectionWithOneImage();
    fireEvent.click(screen.getByRole("button", { name: "Hapus gambar 1" }));

    const dialog = screen.getByRole("alertdialog");
    const mainButton = within(dialog).getByRole("button", { name: "Hapus gambar" });

    expect(mainButton.getAttribute("data-tone")).toBe("danger");
  });
});
