import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IconButton, IconButtonLink } from "@/components/ui/button";

vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

const SHOWN = "data-tooltip-shown";

// jsdom builds a pointer event without pointerType, so the type is set on the event itself.
const pointerUp = (element: Element, pointerType: string) => {
  const event = createEvent.pointerUp(element);
  Object.defineProperty(event, "pointerType", { value: pointerType });
  fireEvent(element, event);
};

const renderIconButton = () =>
  render(<IconButton label="Urutkan" icon="arrow-up-down" variant="plain" />);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the icon button tooltip on a touch screen", () => {
  it("shows the tooltip after a touch tap and hides it after 1500 ms", () => {
    renderIconButton();
    const button = screen.getByRole("button", { name: "Urutkan" });

    pointerUp(button, "touch");
    expect(button.getAttribute(SHOWN)).toBe("true");

    act(() => {
      vi.advanceTimersByTime(1499);
    });
    expect(button.getAttribute(SHOWN)).toBe("true");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(button.hasAttribute(SHOWN)).toBe(false);
  });

  it("shows no tooltip after a mouse click", () => {
    renderIconButton();
    const button = screen.getByRole("button", { name: "Urutkan" });

    pointerUp(button, "mouse");

    expect(button.hasAttribute(SHOWN)).toBe(false);
  });

  it("hides the touch tooltip at the next pointerdown", () => {
    renderIconButton();
    const button = screen.getByRole("button", { name: "Urutkan" });

    pointerUp(button, "touch");
    fireEvent.pointerDown(document.body);

    expect(button.hasAttribute(SHOWN)).toBe(false);
  });

  it("opens the tap label towards the left when the button is in the right third of the screen", () => {
    window.innerWidth = 390;
    renderIconButton();
    const button = screen.getByRole("button", { name: "Urutkan" });
    button.getBoundingClientRect = () => new DOMRect(330, 100, 44, 44);

    pointerUp(button, "touch");

    expect(button.getAttribute("data-tooltip-align")).toBe("end");
  });

  it("opens the tap label towards the right when the button is in the left third of the screen", () => {
    window.innerWidth = 390;
    renderIconButton();
    const button = screen.getByRole("button", { name: "Urutkan" });
    button.getBoundingClientRect = () => new DOMRect(16, 100, 44, 44);

    pointerUp(button, "touch");

    expect(button.getAttribute("data-tooltip-align")).toBe("start");
  });

  it("shows the tooltip of an IconButtonLink after a touch tap", () => {
    render(<IconButtonLink label="Urutkan" href="/x" icon="arrow-up-down" variant="plain" />);
    const link = screen.getByRole("link", { name: "Urutkan" });

    pointerUp(link, "touch");

    expect(link.getAttribute(SHOWN)).toBe("true");
  });
});
