// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { InfoHint } from "./info-hint";

const TEXT = "Gunakan huruf kecil, angka, dan tanda hubung.";

const isOpen = () => document.querySelector(".info-hint")?.getAttribute("data-open") === "true";

afterEach(cleanup);

describe("InfoHint", () => {
  it("links the button to its words and starts closed", () => {
    render(<InfoHint text={TEXT} />);

    const button = screen.getByRole("button", { name: "Info" });
    const bubble = document.getElementById(button.getAttribute("aria-describedby") ?? "");
    expect({ bubble: bubble?.textContent, open: isOpen() }).toEqual({ bubble: TEXT, open: false });
  });

  it("opens on keyboard focus and closes with Escape", () => {
    render(<InfoHint text={TEXT} />);

    const button = screen.getByRole("button", { name: "Info" });
    fireEvent.focus(button);
    expect(isOpen()).toBe(true);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(isOpen()).toBe(false);
  });

  it("slides an open bubble back inside a phone screen from either edge", () => {
    Object.defineProperty(document.documentElement, "clientWidth", {
      configurable: true,
      value: 360,
    });
    const placeBubble = (left: number) =>
      vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockReturnValue({ left, right: left + 224 } as DOMRect);
    const shiftOnOpen = () => {
      render(<InfoHint text={TEXT} />);
      fireEvent.click(screen.getByRole("button", { name: "Info" }));
      const shift = document
        .querySelector<HTMLElement>(".info-hint-bubble")
        ?.style.getPropertyValue("--info-hint-shift");
      cleanup();
      return shift;
    };

    placeBubble(201);
    const nearRightEdge = shiftOnOpen();
    placeBubble(-28);
    const nearLeftEdge = shiftOnOpen();
    placeBubble(60);
    const inside = shiftOnOpen();
    vi.restoreAllMocks();

    expect({ nearRightEdge, nearLeftEdge, inside }).toEqual({
      nearRightEdge: "-81px",
      nearLeftEdge: "44px",
      inside: "0px",
    });
  });

  it("opens on a tap and closes on a press anywhere else", () => {
    render(
      <>
        <InfoHint text={TEXT} />
        <p>Di luar</p>
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Info" }));
    expect(isOpen()).toBe(true);
    fireEvent.pointerDown(screen.getByText("Di luar"));
    expect(isOpen()).toBe(false);
  });
});
