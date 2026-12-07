// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { DeadlineBar } from "./deadline-bar";

const STARTED_AT = "2026-11-29T00:00:00.000Z";
const DUE_AT = "2026-12-09T00:00:00.000Z";

const renderBar = (now: string) =>
  render(<DeadlineBar startedAt={STARTED_AT} dueAt={DUE_AT} now={new Date(now)} />);

const barOf = (container: HTMLElement): Element => {
  const bar = container.querySelector("[data-progress]");
  if (bar === null) throw new Error("No bar");
  return bar;
};

describe("DeadlineBar", () => {
  it("shows the start and due dates in order", () => {
    const { container } = renderBar("2026-12-04T00:00:00.000Z");
    const text = container.textContent ?? "";
    const times = Array.from(container.querySelectorAll("time")).map((element) =>
      element.getAttribute("datetime"),
    );

    expect(times).toEqual([STARTED_AT, DUE_AT]);
    const frozenAt = text.indexOf("Dibekukan");
    const deadlineAt = text.indexOf("batas keputusan");
    expect(frozenAt).toBeGreaterThanOrEqual(0);
    expect(deadlineAt).toBeGreaterThan(frozenAt);
  });

  it("fills half the bar at the midpoint", () => {
    const { container } = renderBar("2026-12-04T00:00:00.000Z");

    expect(barOf(container).getAttribute("data-progress")).toBe("50");
  });

  it("fills nothing before the start", () => {
    const { container } = renderBar("2026-11-28T00:00:00.000Z");

    expect(barOf(container).getAttribute("data-progress")).toBe("0");
  });

  it("stops at full after the due moment", () => {
    const { container } = renderBar("2026-12-12T00:00:00.000Z");

    expect(barOf(container).getAttribute("data-progress")).toBe("100");
  });

  it("hides the bar from assistive technology", () => {
    const { container } = renderBar("2026-12-04T00:00:00.000Z");

    expect(barOf(container).getAttribute("aria-hidden")).toBe("true");
  });
});
