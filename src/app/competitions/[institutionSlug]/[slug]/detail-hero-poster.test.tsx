// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { DetailHeroPoster } from "./detail-hero-poster";

// Records what each link was given, because prefetch leaves no attribute in the page.
const linkCalls = vi.hoisted(() => [] as { href: unknown; prefetch: unknown }[]);

vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({
      children,
      href,
      prefetch,
      ...rest
    }: {
      children: unknown;
      href: string;
      prefetch?: boolean;
    }) => {
      linkCalls.push({ href, prefetch });
      return React.createElement("a", { href, ...rest }, children);
    },
    useLinkStatus: () => ({ pending: false }),
  };
});

afterEach(() => {
  cleanup();
  linkCalls.length = 0;
  vi.restoreAllMocks();
});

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

  const TWO_POSTERS = [
    {
      id: "p1",
      url: "https://files.test/p1.png",
      number: 1,
      viewPath: "/api/v1/competitions/c1/poster/p1",
    },
    {
      id: "p2",
      url: "https://files.test/p2.png",
      number: 2,
      viewPath: "/api/v1/competitions/c1/poster/p2",
    },
  ];

  it("shows a blurred first poster with its own alt text and no full-size viewer", () => {
    const { container } = render(
      <UIPrimitivesProvider>
        <DetailHeroPoster
          title={TITLE}
          posters={[
            {
              id: "p1",
              url: "/api/v1/competitions/c1/blurred-poster/p1",
              number: 1,
              viewPath: null,
            },
          ]}
          tintSourcePath={null}
          blurredPosterAlt={BLURRED_ALT}
        />
      </UIPrimitivesProvider>,
    );

    expect(screen.getByRole("img").getAttribute("alt")).toBe(BLURRED_ALT);
    expect(container.querySelector('[aria-label="Lihat poster"]')).toBeNull();
    expect(container.innerHTML).not.toContain("/poster/");
  });

  it("lists every poster in a menu that opens each one in a new tab inside the click", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(
      <UIPrimitivesProvider>
        <DetailHeroPoster title={TITLE} posters={TWO_POSTERS} tintSourcePath={null} />
      </UIPrimitivesProvider>,
    );

    expect(screen.getByRole("img").getAttribute("alt")).toBe(`Poster ${TITLE} 1`);
    expect(screen.getByText("2 poster")).toBeTruthy();
    const trigger = screen.getByRole("button", { name: "Lihat poster" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("data-variant")).toBe("fill");

    fireEvent.click(trigger);
    const items = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toEqual(["Poster 1", "Poster 2"]);

    fireEvent.click(screen.getByRole("menuitem", { name: "Poster 2" }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(
      "/api/v1/competitions/c1/poster/p2",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("opens the only poster in a new tab through a link that is not prefetched", () => {
    render(
      <UIPrimitivesProvider>
        <DetailHeroPoster title={TITLE} posters={[TWO_POSTERS[0]!]} tintSourcePath={null} />
      </UIPrimitivesProvider>,
    );

    const link = screen.getByRole("link", { name: "Lihat poster" });
    expect(link.getAttribute("href")).toBe("/api/v1/competitions/c1/poster/p1");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(linkCalls).toContainEqual({
      href: "/api/v1/competitions/c1/poster/p1",
      prefetch: false,
    });
    expect(screen.queryByText("1 poster")).toBeNull();
  });

  it("shows no poster control when a poster that is not blurred has no view path", () => {
    const { container } = render(
      <UIPrimitivesProvider>
        <DetailHeroPoster
          title={TITLE}
          posters={[TWO_POSTERS[0]!, { ...TWO_POSTERS[1]!, viewPath: null }]}
          tintSourcePath={null}
        />
      </UIPrimitivesProvider>,
    );

    expect(container.querySelector('[aria-label="Lihat poster"]')).toBeNull();
    expect(screen.getByText("2 poster")).toBeTruthy();
  });
});
