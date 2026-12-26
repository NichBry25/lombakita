// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { DetailActions } from "./detail-actions";

// jsdom has no object URLs, and the download itself is not what these tests read.
const createObjectURL = vi.fn(() => "blob:lomba");
vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
// jsdom cannot follow the download link it clicks.
vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

afterEach(() => {
  cleanup();
  createObjectURL.mockClear();
});

const renderActions = (withCalendar = true) =>
  render(
    <UIPrimitivesProvider>
      <DetailActions
        withCalendar={withCalendar}
        competitionId="comp_1"
        title="Lomba Uji"
        eventStartAt="2027-01-10T02:00:00.000Z"
        eventEndAt={null}
        description="Uji"
      />
    </UIPrimitivesProvider>,
  );

describe("the calendar action in the side card", () => {
  it("offers Google Calendar and a file, then shrinks to a tick that offers them again", () => {
    renderActions();

    fireEvent.click(screen.getByRole("button", { name: "Tambahkan ke kalender" }));
    expect(screen.getByRole("menuitem", { name: "Google Calendar" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Apple / Outlook (.ics)" }));

    const tick = screen.getByRole("button", {
      name: "Sudah ditambahkan ke kalender. Tambahkan lagi",
    });
    expect(tick.textContent).toBe("");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    fireEvent.click(tick);
    fireEvent.click(screen.getByRole("menuitem", { name: "Apple / Outlook (.ics)" }));
    expect(createObjectURL).toHaveBeenCalledTimes(2);
  });

  it("opens Google Calendar with the competition filled in", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    renderActions();

    fireEvent.click(screen.getByRole("button", { name: "Tambahkan ke kalender" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Google Calendar" }));

    const url = new URL(String(open.mock.calls[0]?.[0]));
    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(url.searchParams.get("text")).toBe("Lomba Uji");
    expect(url.searchParams.get("dates")).toBe("20270110T020000Z/20270110T020000Z");
    open.mockRestore();
  });

  it("leaves the calendar cell out when the full-width calendar button is the main action", () => {
    renderActions(false);

    expect(screen.queryByRole("button", { name: "Tambahkan ke kalender" })).toBeNull();
    expect(screen.getByRole("button", { name: "Bagikan" })).not.toBeNull();
  });
});

describe("share and calendar in English", () => {
  it("names both actions", () => {
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <DetailActions
            withCalendar
            competitionId="comp_1"
            title="Lomba Uji"
            eventStartAt="2027-01-10T02:00:00.000Z"
            eventEndAt={null}
            description="Uji"
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add to calendar" })).toBeTruthy();
  });
});
