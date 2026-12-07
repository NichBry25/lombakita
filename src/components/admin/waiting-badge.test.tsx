// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { WaitingBadge } from "./waiting-badge";

describe("WaitingBadge", () => {
  it("writes the waiting label and the awaiting status", () => {
    render(<WaitingBadge overdue={false} label="Menunggu 8 hari" />);

    const badge = screen.getByText("Menunggu 8 hari");
    expect(badge.getAttribute("data-status")).toBe("awaiting");
  });

  it("writes the overdue status", () => {
    render(<WaitingBadge overdue label="Terlambat 11 hari" />);

    const badge = screen.getByText("Terlambat 11 hari");
    expect(badge.getAttribute("data-status")).toBe("overdue");
  });
});
