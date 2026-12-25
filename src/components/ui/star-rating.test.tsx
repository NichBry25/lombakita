// @vitest-environment jsdom

import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { StarRating } from "./star-rating";
import { StarRatingInput, starsAtPointer, starsForKey } from "./star-rating-input";

afterEach(cleanup);

function Harness({ start }: { start: number }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <span id="rating-label">Penilaian</span>
      <StarRatingInput id="rating" labelledBy="rating-label" value={value} onChange={setValue} />
    </>
  );
}

const picker = () => screen.getByRole("slider", { name: "Penilaian" });

describe("starsAtPointer", () => {
  it("picks the half star under the pointer on a 100 px row", () => {
    expect(starsAtPointer(5, 100)).toBe(0.5);
    expect(starsAtPointer(10, 100)).toBe(0.5);
    expect(starsAtPointer(11, 100)).toBe(1);
    expect(starsAtPointer(65, 100)).toBe(3.5);
    expect(starsAtPointer(100, 100)).toBe(5);
  });

  it("keeps the pick between 0.5 and 5 outside the row", () => {
    expect(starsAtPointer(-20, 100)).toBe(0.5);
    expect(starsAtPointer(0, 100)).toBe(0.5);
    expect(starsAtPointer(140, 100)).toBe(5);
  });
});

describe("starsForKey", () => {
  it("steps by half a star and stops at the ends", () => {
    expect(starsForKey("ArrowRight", 3)).toBe(3.5);
    expect(starsForKey("ArrowLeft", 3)).toBe(2.5);
    expect(starsForKey("ArrowRight", 5)).toBe(5);
    expect(starsForKey("ArrowLeft", 0.5)).toBe(0.5);
    expect(starsForKey("Home", 4)).toBe(0.5);
    expect(starsForKey("End", 1)).toBe(5);
    expect(starsForKey("a", 3)).toBeNull();
  });
});

describe("StarRatingInput", () => {
  it("names its value in half stars and moves with the arrow keys", () => {
    render(<Harness start={4} />);

    expect(picker().getAttribute("aria-valuetext")).toBe("4.0 dari 5 bintang");
    fireEvent.keyDown(picker(), { key: "ArrowLeft" });
    expect(picker().getAttribute("aria-valuenow")).toBe("3.5");
    expect(picker().getAttribute("aria-valuetext")).toBe("3.5 dari 5 bintang");
  });
});

describe("StarRating", () => {
  it("fills the stars to the rating and names it", () => {
    const { container } = render(<StarRating stars={3.5} />);

    expect(screen.getByRole("img", { name: "3.5 dari 5 bintang" })).toBeTruthy();
    const filled = container.querySelector<HTMLElement>(".ui-star-rating-filled");
    expect(filled?.style.width).toBe("70%");
  });
});

describe("the star label by language", () => {
  it.each([
    ["no language", undefined, "4.5 dari 5 bintang"],
    ["en", "en", "4.5 out of 5 stars"],
  ] as const)("names the rating with %s", (_case, language, ratingName) => {
    render(<StarRating stars={4.5} language={language} />);

    expect(screen.getByRole("img", { name: ratingName })).toBeTruthy();
  });
});
