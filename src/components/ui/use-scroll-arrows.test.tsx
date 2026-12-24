// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useScrollArrows } from "./use-scroll-arrows";

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  isDisconnected = false;

  constructor(readonly callback: () => void) {
    FakeResizeObserver.instances.push(this);
  }

  observe() {}

  disconnect() {
    this.isDisconnected = true;
  }
}

const layout = { scrollWidth: 600, clientWidth: 300 };
const originalOffsetLeft = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetLeft");

// jsdom does no layout, so the sizes and the offset of an item come from the test.
const stubLayout = () => {
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get: () => layout.scrollWidth,
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => layout.clientWidth,
  });
  Object.defineProperty(HTMLElement.prototype, "offsetLeft", {
    configurable: true,
    get(this: HTMLElement) {
      return Number(this.dataset.left ?? 0);
    },
  });
};

afterEach(() => {
  cleanup();
  FakeResizeObserver.instances = [];
  layout.scrollWidth = 600;
  layout.clientWidth = 300;
  Reflect.deleteProperty(HTMLElement.prototype, "scrollWidth");
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
  if (originalOffsetLeft)
    Object.defineProperty(HTMLElement.prototype, "offsetLeft", originalOffsetLeft);
  vi.unstubAllGlobals();
});

function Arrows({ startSelector }: { startSelector?: string }) {
  const { trackRef, canGoBack, canGoOn, shift } = useScrollArrows<HTMLDivElement>(
    startSelector
      ? (track) => track.querySelector(startSelector)?.previousElementSibling
      : undefined,
  );
  return (
    <>
      <div ref={trackRef} data-testid="track">
        <span data-left="0" />
        <span data-left="250" />
        <span data-left="500" id="named" />
      </div>
      <output data-testid="state">{`${canGoBack} ${canGoOn}`}</output>
      <button type="button" onClick={() => shift(1)}>
        maju
      </button>
      <button type="button" onClick={() => shift(-1)}>
        mundur
      </button>
    </>
  );
}

const stateText = () => screen.getByTestId("state").textContent;

const scrollTrackTo = (scrollLeft: number) => {
  const track = screen.getByTestId("track");
  track.scrollLeft = scrollLeft;
  fireEvent.scroll(track);
};

describe("useScrollArrows", () => {
  it("can only go on at the start of a track that overflows", () => {
    stubLayout();
    render(<Arrows />);

    expect(stateText()).toBe("false true");
  });

  it("can go neither way when the track fits", () => {
    stubLayout();
    layout.scrollWidth = 300;
    render(<Arrows />);

    expect(stateText()).toBe("false false");
  });

  it("holds a tolerance of 1 px: a rest of 1 px is the start, 2 px is not", () => {
    stubLayout();
    render(<Arrows />);

    scrollTrackTo(1);
    expect(stateText()).toBe("false true");

    scrollTrackTo(2);
    expect(stateText()).toBe("true true");
  });

  it("holds a tolerance of 1 px at the end: 299 is the end, 298 is not", () => {
    stubLayout();
    render(<Arrows />);

    scrollTrackTo(299);
    expect(stateText()).toBe("true false");

    scrollTrackTo(298);
    expect(stateText()).toBe("true true");
  });

  it("opens on the element before the one it names", () => {
    stubLayout();
    render(<Arrows startSelector="#named" />);

    expect(screen.getByTestId("track").scrollLeft).toBe(250);
    expect(stateText()).toBe("true true");
  });

  it("shifts by three quarters of the track, each way", () => {
    stubLayout();
    render(<Arrows />);
    const scrollBy = vi.fn();
    screen.getByTestId("track").scrollBy = scrollBy;

    fireEvent.click(screen.getByRole("button", { name: "maju" }));
    fireEvent.click(screen.getByRole("button", { name: "mundur" }));

    expect(scrollBy).toHaveBeenNthCalledWith(1, { left: 225, behavior: "smooth" });
    expect(scrollBy).toHaveBeenNthCalledWith(2, { left: -225, behavior: "smooth" });
  });

  it("follows the content when it grows without a window resize", () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    stubLayout();
    layout.scrollWidth = 300;
    render(<Arrows />);
    expect(stateText()).toBe("false false");

    layout.scrollWidth = 600;
    act(() => FakeResizeObserver.instances[0]?.callback());

    expect(stateText()).toBe("false true");
  });

  it("stops observing when the track goes away", () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    stubLayout();
    const { unmount } = render(<Arrows />);

    unmount();

    expect(FakeResizeObserver.instances.every((observer) => observer.isDisconnected)).toBe(true);
  });
});
