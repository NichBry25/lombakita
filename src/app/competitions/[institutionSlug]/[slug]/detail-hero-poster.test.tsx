// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { DetailHeroPoster } from "./detail-hero-poster";

afterEach(cleanup);

const renderPoster = (title: string) =>
  render(
    <UIPrimitivesProvider>
      <DetailHeroPoster title={title} posters={[]} tintSourcePath={null} />
    </UIPrimitivesProvider>,
  );

const tileLayoutOf = (container: HTMLElement): string[] =>
  [...container.querySelectorAll<HTMLElement>(".detail-poster-art .home-memphis-tile")].map(
    (tile) => `${tile.style.gridColumn}|${tile.style.gridRow}`,
  );

describe("the detail poster without a poster", () => {
  it("fills the card with still motif tiles, hidden from screen readers, over the note", () => {
    const { container } = renderPoster("Lomba Esai Nasional");

    const art = container.querySelector(".detail-poster-art");
    expect(art?.getAttribute("aria-hidden")).toBe("true");
    expect(tileLayoutOf(container).length).toBeGreaterThan(0);
    expect(
      [...container.querySelectorAll(".detail-poster-art .home-memphis-fill")].every(
        (fill) => fill.getAttribute("data-active") === "true",
      ),
    ).toBe(true);
    expect(screen.getByText("Penyelenggara belum mengunggah poster.")).toBeTruthy();
  });

  it("draws the same tiles for the same title", () => {
    const first = tileLayoutOf(renderPoster("Lomba Esai Nasional").container);
    cleanup();
    const second = tileLayoutOf(renderPoster("Lomba Esai Nasional").container);

    expect(second).toEqual(first);
  });
});
