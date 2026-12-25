// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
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
              viewPath: "/api/v1/competitions/c1/poster/p1",
            },
            TWO_POSTERS[1]!,
          ]}
          tintSourcePath={null}
          blurredPosterAlt={BLURRED_ALT}
        />
      </UIPrimitivesProvider>,
    );

    expect(screen.getByRole("img").getAttribute("alt")).toBe(BLURRED_ALT);
    expect(container.querySelector('[aria-label="Lihat poster di tab baru"]')).toBeNull();
    expect(container.innerHTML).not.toContain("/poster/");
    expect(container.querySelector(".detail-poster-links")).toBeNull();
    expect(screen.queryByText("2 poster")).toBeNull();
  });

  it("opens the poster in view from the card and follows the slider to the next poster", () => {
    const { container } = render(
      <UIPrimitivesProvider>
        <DetailHeroPoster title={TITLE} posters={TWO_POSTERS} tintSourcePath={null} />
      </UIPrimitivesProvider>,
    );

    expect(screen.getAllByRole("img").map((image) => image.getAttribute("alt"))).toEqual([
      `Poster ${TITLE} 1`,
      `Poster ${TITLE} 2`,
    ]);
    expect(screen.getByText("1/2")).toBeTruthy();
    const cardLink = screen.getByRole("link", { name: "Lihat poster di tab baru" });
    expect(cardLink.getAttribute("href")).toBe("/api/v1/competitions/c1/poster/p1");
    expect(cardLink.getAttribute("data-tooltip")).toBe("Lihat poster");
    expect(cardLink.getAttribute("target")).toBe("_blank");
    expect(cardLink.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByRole("link", { name: "Poster 1, buka di tab baru" })).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();

    const track = container.querySelector(".detail-poster-track") as HTMLElement;
    Object.defineProperty(track, "clientWidth", { configurable: true, value: 300 });
    track.scrollLeft = 300;
    fireEvent.scroll(track);

    expect(screen.getByText("2/2")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Lihat poster di tab baru" }).getAttribute("href"),
    ).toBe("/api/v1/competitions/c1/poster/p2");
    expect(linkCalls.every((call) => call.prefetch === false)).toBe(true);
  });

  it("opens the only poster in a new tab through a link that is not prefetched", () => {
    const { container } = render(
      <UIPrimitivesProvider>
        <DetailHeroPoster title={TITLE} posters={[TWO_POSTERS[0]!]} tintSourcePath={null} />
      </UIPrimitivesProvider>,
    );

    const link = screen.getByRole("link", { name: "Lihat poster di tab baru" });
    expect(link.getAttribute("href")).toBe("/api/v1/competitions/c1/poster/p1");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(linkCalls).toContainEqual({
      href: "/api/v1/competitions/c1/poster/p1",
      prefetch: false,
    });
    expect(screen.queryByText("1 poster")).toBeNull();
    expect(container.querySelector(".detail-poster-links")).toBeNull();
  });

  const THREE_POSTERS = [
    ...TWO_POSTERS,
    {
      id: "p3",
      url: "https://files.test/p3.png",
      number: 3,
      viewPath: "/api/v1/competitions/c1/poster/p3",
    },
  ];

  it("shows a slider for three posters", () => {
    render(
      <UIPrimitivesProvider>
        <DetailHeroPoster title={TITLE} posters={THREE_POSTERS} tintSourcePath={null} />
      </UIPrimitivesProvider>,
    );

    expect(screen.getByRole("button", { name: "Poster sebelumnya" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Poster berikutnya" })).toBeTruthy();
    expect(screen.getByText("1/3")).toBeTruthy();
    expect(screen.getAllByRole("img")).toHaveLength(3);
    expect(screen.queryByRole("link", { name: "Poster 1, buka di tab baru" })).toBeNull();
  });

  it("keeps one poster without slider controls", () => {
    render(
      <UIPrimitivesProvider>
        <DetailHeroPoster title={TITLE} posters={[TWO_POSTERS[0]!]} tintSourcePath={null} />
      </UIPrimitivesProvider>,
    );

    expect(screen.queryByRole("button", { name: "Poster berikutnya" })).toBeNull();
    expect(screen.queryByText("1/1")).toBeNull();
  });

  it("shows no slider on a blurred poster", () => {
    render(
      <UIPrimitivesProvider>
        <DetailHeroPoster
          title={TITLE}
          posters={THREE_POSTERS}
          tintSourcePath={null}
          blurredPosterAlt={BLURRED_ALT}
        />
      </UIPrimitivesProvider>,
    );

    expect(screen.queryByRole("button", { name: "Poster berikutnya" })).toBeNull();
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

    expect(container.querySelector('[aria-label="Lihat poster di tab baru"]')).toBeNull();
    expect(container.innerHTML).not.toContain(TWO_POSTERS[0]!.viewPath!);
    expect(screen.getByText("1/2")).toBeTruthy();
  });
});

describe("the poster in English", () => {
  const posters = [1, 2].map((number) => ({
    id: `p${number}`,
    url: `https://files.test/p${number}.png`,
    number,
    viewPath: `/api/v1/competitions/c1/poster/p${number}`,
  }));

  it("names its view link and its next arrow in English", () => {
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <DetailHeroPoster title="Lomba Esai" posters={posters} tintSourcePath={null} />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    const link = screen.getByRole("link", { name: "View poster in a new tab" });
    expect(link.getAttribute("data-tooltip")).toBe("View poster");
    expect(screen.getByRole("button", { name: "Next poster" })).toBeTruthy();
  });
});
