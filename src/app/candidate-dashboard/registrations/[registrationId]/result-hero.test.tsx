// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ResultHero } from "./result-hero";

const textsOf = (selector: string) =>
  Array.from(document.querySelectorAll(selector), (element) => element.textContent);

describe("the published result in English", () => {
  it("heads the result and the notes of the organizer, and leaves both as typed", () => {
    render(<ResultHero resultLabel="Finalis" resultNotes="Karya yang rapi." language="en" />);

    expect(textsOf(".result-hero-caption")).toEqual(["Result", "Notes from the organizer"]);
    expect(textsOf(".result-hero-label")).toEqual(["Finalis"]);
    expect(textsOf(".result-notes")).toEqual(["Karya yang rapi."]);
  });

  it("heads the result alone where the organizer wrote no notes", () => {
    render(<ResultHero resultLabel="Finalis" resultNotes={null} language="en" />);

    expect(textsOf(".result-hero-caption")).toEqual(["Result"]);
    expect(textsOf(".result-notes")).toEqual([]);
  });

  it("marks the number at the end of a label", () => {
    render(<ResultHero resultLabel="Juara 1" resultNotes={null} language="en" />);

    expect(textsOf(".result-hero-label")).toEqual(["Juara 1"]);
    expect(textsOf(".result-hero-rank")).toEqual(["1"]);
  });
});
