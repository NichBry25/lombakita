// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { SideScrollRow, useSideScrollEdges } from "./side-scroll";

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  observed: Element[] = [];
  isDisconnected = false;

  constructor(readonly callback: () => void) {
    FakeResizeObserver.instances.push(this);
  }

  observe(target: Element) {
    this.observed.push(target);
  }

  disconnect() {
    this.isDisconnected = true;
  }
}

afterEach(() => {
  cleanup();
  FakeResizeObserver.instances = [];
  vi.unstubAllGlobals();
});

const stubResizeObserver = () => vi.stubGlobal("ResizeObserver", FakeResizeObserver);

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

describe("SideScrollRow when what it holds changes width", () => {
  it("marks more after once the content grows, without a window resize", () => {
    stubResizeObserver();
    const row = renderRow();
    measure(row, { scrollWidth: 300, clientWidth: 300 });
    act(() => FakeResizeObserver.instances[0]?.callback());
    expect(row.hasAttribute("data-more-after")).toBe(false);

    measure(row, { scrollWidth: 600, clientWidth: 300 });
    act(() => FakeResizeObserver.instances[0]?.callback());

    expect(row.getAttribute("data-more-after")).toBe("true");
  });

  it("watches the row and each of its items", () => {
    stubResizeObserver();
    const row = renderRow();

    expect(FakeResizeObserver.instances[0]?.observed).toEqual([row, ...Array.from(row.children)]);
  });

  it("watches an item that is added later", async () => {
    stubResizeObserver();
    const row = renderRow();
    const added = document.createElement("button");

    row.append(added);

    await waitFor(() => expect(FakeResizeObserver.instances[0]?.observed).toContain(added));
  });

  it("stops watching when the row goes away", () => {
    stubResizeObserver();
    const { unmount } = render(
      <SideScrollRow>
        <button type="button">Satu</button>
      </SideScrollRow>,
    );
    const resizeObserver = FakeResizeObserver.instances[0];

    unmount();

    expect(resizeObserver?.isDisconnected).toBe(true);
  });

  it("removes its scroll listener when the row goes away", () => {
    const row = document.createElement("div");
    const removeListener = vi.spyOn(row, "removeEventListener");
    const { unmount } = renderHook(() => useSideScrollEdges({ current: row }));

    unmount();

    expect(removeListener).toHaveBeenCalledWith("scroll", expect.any(Function));
  });

  it("hears a window resize where ResizeObserver is missing, and no longer after unmount", () => {
    const addListener = vi.spyOn(window, "addEventListener");
    const removeListener = vi.spyOn(window, "removeEventListener");
    const row = document.createElement("div");
    const { unmount } = renderHook(() => useSideScrollEdges({ current: row }));
    expect(addListener).toHaveBeenCalledWith("resize", expect.any(Function));

    unmount();

    expect(removeListener).toHaveBeenCalledWith("resize", expect.any(Function));
  });
});

describe("useSideScrollEdges tolerance", () => {
  const edgesAt = (scrollLeft: number, tolerancePx?: number) => {
    const row = document.createElement("div");
    Object.defineProperty(row, "scrollWidth", { value: 600 });
    Object.defineProperty(row, "clientWidth", { value: 300 });
    Object.defineProperty(row, "scrollLeft", { value: scrollLeft });
    return renderHook(() => useSideScrollEdges({ current: row }, tolerancePx)).result.current;
  };

  it("keeps 12 px when the caller gives none: 12 is still the start, 13 is not", () => {
    expect(edgesAt(12).atStart).toBe(true);
    expect(edgesAt(13).atStart).toBe(false);
  });

  it("keeps 12 px at the end: 288 is the end, 287 is not", () => {
    expect(edgesAt(288).atEnd).toBe(true);
    expect(edgesAt(287).atEnd).toBe(false);
  });

  it("takes the tolerance the caller gives: 1 px at the start", () => {
    expect(edgesAt(1, 1).atStart).toBe(true);
    expect(edgesAt(2, 1).atStart).toBe(false);
  });

  it("takes the tolerance the caller gives: 1 px at the end", () => {
    expect(edgesAt(299, 1).atEnd).toBe(true);
    expect(edgesAt(298, 1).atEnd).toBe(false);
  });
});
