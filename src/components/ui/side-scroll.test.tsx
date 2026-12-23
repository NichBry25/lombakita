// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SideScrollRow } from "./side-scroll";

afterEach(cleanup);

const renderRow = () => {
  render(
    <SideScrollRow data-testid="row">
      <button type="button">Satu</button>
      <button type="button">Dua</button>
    </SideScrollRow>,
  );
  return screen.getByTestId("row");
};

const measure = (row: HTMLElement, sizes: { scrollWidth: number; clientWidth: number }) => {
  Object.defineProperty(row, "scrollWidth", { configurable: true, value: sizes.scrollWidth });
  Object.defineProperty(row, "clientWidth", { configurable: true, value: sizes.clientWidth });
};

describe("SideScrollRow", () => {
  it("marks more after when the row overflows at its start", () => {
    const row = renderRow();
    measure(row, { scrollWidth: 600, clientWidth: 300 });
    row.scrollLeft = 0;

    fireEvent(window, new Event("resize"));

    expect(row.getAttribute("data-more-after")).toBe("true");
    expect(row.hasAttribute("data-more-before")).toBe(false);
  });

  it("marks more before at the end", () => {
    const row = renderRow();
    measure(row, { scrollWidth: 600, clientWidth: 300 });
    row.scrollLeft = 300;

    fireEvent.scroll(row);

    expect(row.getAttribute("data-more-before")).toBe("true");
    expect(row.hasAttribute("data-more-after")).toBe(false);
  });

  it("marks nothing when the row fits", () => {
    const row = renderRow();
    measure(row, { scrollWidth: 300, clientWidth: 300 });

    fireEvent(window, new Event("resize"));

    expect(row.hasAttribute("data-more-after")).toBe(false);
    expect(row.hasAttribute("data-more-before")).toBe(false);
  });
});
