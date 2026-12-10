// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { DetailActions } from "./detail-actions";

// jsdom has no object URLs, and the download itself is not what these tests read.
const createObjectURL = vi.fn(() => "blob:kompetisi");
vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
// jsdom cannot follow the download link it clicks.
vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

afterEach(() => {
  cleanup();
  createObjectURL.mockClear();
});

const renderActions = () =>
  render(
    <UIPrimitivesProvider>
      <DetailActions
        competitionId="comp_1"
        title="Lomba Uji"
        eventStartAt="2027-01-10T02:00:00.000Z"
        eventEndAt={null}
        description="Uji"
      />
    </UIPrimitivesProvider>,
  );

describe("the calendar action in the side card", () => {
  it("shrinks to a tick after the download and downloads again when pressed", () => {
    renderActions();

    fireEvent.click(screen.getByRole("button", { name: "Tambahkan ke kalender" }));

    const tick = screen.getByRole("button", { name: "Sudah ditambahkan ke kalender. Unduh lagi" });
    expect(tick.textContent).toBe("");
    expect(screen.queryByText("Kalender")).toBeNull();
    fireEvent.click(tick);
    expect(createObjectURL).toHaveBeenCalledTimes(2);
  });
});
