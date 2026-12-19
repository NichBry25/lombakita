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

describe("the detail poster with posters", () => {
  const TITLE = "Lomba Esai Nasional";
  const BLURRED_ALT = `Poster ${TITLE}, disamarkan sampai Anda masuk`;

  it("shows a blurred first poster with its own alt text and no full-size viewer", () => {
    render(
      <UIPrimitivesProvider>
        <DetailHeroPoster
          title={TITLE}
          posters={[{ id: "p1", url: "/api/v1/competitions/c1/blurred-poster/p1", number: 1 }]}
          tintSourcePath={null}
          blurredPosterAlt={BLURRED_ALT}
        />
      </UIPrimitivesProvider>,
    );

    expect(screen.getByRole("img").getAttribute("alt")).toBe(BLURRED_ALT);
    expect(screen.queryByRole("button", { name: "Lihat poster" })).toBeNull();
  });

  it("keeps the viewer button, the count and the numbered alt without a blurred alt", () => {
    render(
      <UIPrimitivesProvider>
        <DetailHeroPoster
          title={TITLE}
          posters={[
            { id: "p1", url: "https://files.test/p1.png", number: 1 },
            { id: "p2", url: "https://files.test/p2.png", number: 2 },
          ]}
          tintSourcePath={null}
        />
      </UIPrimitivesProvider>,
    );

    expect(screen.getByRole("img").getAttribute("alt")).toBe(`Poster ${TITLE} 1`);
    expect(screen.getByRole("button", { name: "Lihat poster" })).toBeTruthy();
    expect(screen.getByText("2 poster")).toBeTruthy();
  });
});
