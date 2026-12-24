// @vitest-environment jsdom

import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MotifTile } from "@/components/brand/motif-tile";
import { HeaderPictureTile } from "./header-picture-tile";

const PICTURE_URL = "https://files.test/picture.png";

const motifTileHtml = (seedText: string): string => {
  const { container, unmount } = render(<MotifTile seedText={seedText} />);
  const html = container.querySelector(".motif-tile")!.outerHTML;
  unmount();
  return html;
};

describe("HeaderPictureTile", () => {
  it("draws the picture in the tile square and no motif tile", () => {
    const { container } = render(
      <HeaderPictureTile pictureUrl={PICTURE_URL} motifSeedText="Seed Academy" />,
    );

    const picture = container.querySelector(".header-picture-tile img");
    expect(picture?.getAttribute("src")).toBe(PICTURE_URL);
    expect(container.querySelector(".motif-tile")).toBeNull();
  });

  it("draws the motif tile seeded by the given text when there is no picture", () => {
    const { container } = render(
      <HeaderPictureTile pictureUrl={null} motifSeedText="Seed Academy" />,
    );

    expect(container.querySelector(".motif-tile")!.outerHTML).toBe(motifTileHtml("Seed Academy"));
    expect(container.querySelector(".motif-tile")!.outerHTML).not.toBe(motifTileHtml("Other text"));
    expect(container.querySelector("img")).toBeNull();
  });

  it("gives way to the motif tile when the picture fails to load", () => {
    const { container } = render(
      <HeaderPictureTile pictureUrl={PICTURE_URL} motifSeedText="Seed Academy" />,
    );

    fireEvent.error(container.querySelector("img")!);

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".motif-tile")!.outerHTML).toBe(motifTileHtml("Seed Academy"));
  });

  it("gives a new picture address its own chance after one failed", () => {
    const { container, rerender } = render(
      <HeaderPictureTile pictureUrl={PICTURE_URL} motifSeedText="Seed Academy" />,
    );
    fireEvent.error(container.querySelector("img")!);

    rerender(
      <HeaderPictureTile
        pictureUrl="https://files.test/renewed.png"
        motifSeedText="Seed Academy"
      />,
    );

    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "https://files.test/renewed.png",
    );
  });
});
