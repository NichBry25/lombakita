// @vitest-environment node

import { describe, expect, it } from "vitest";
import { dominantColorOf } from "./poster-tint";

const pixelsOf = (colors: [number, number, number, number][]): Uint8ClampedArray =>
  new Uint8ClampedArray(colors.flat());

describe("dominantColorOf", () => {
  it("returns the colour of the hue that covers the most strongly coloured area", () => {
    const blue: [number, number, number, number] = [40, 90, 220, 255];
    const orange: [number, number, number, number] = [240, 120, 30, 255];

    const color = dominantColorOf(pixelsOf([blue, blue, blue, orange]));

    expect(color).toBe("rgb(40 90 220)");
  });

  it("leaves out paper, ink and see-through pixels", () => {
    const white: [number, number, number, number] = [255, 255, 255, 255];
    const black: [number, number, number, number] = [10, 10, 10, 255];
    const grey: [number, number, number, number] = [128, 128, 128, 255];
    const clearRed: [number, number, number, number] = [230, 20, 20, 0];
    const green: [number, number, number, number] = [30, 180, 60, 255];

    const color = dominantColorOf(pixelsOf([white, white, black, grey, clearRed, green]));

    expect(color).toBe("rgb(30 180 60)");
  });

  it("returns null for an image with no colour", () => {
    const white: [number, number, number, number] = [255, 255, 255, 255];
    const grey: [number, number, number, number] = [100, 100, 100, 255];

    expect(dominantColorOf(pixelsOf([white, grey]))).toBeNull();
  });
});
