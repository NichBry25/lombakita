// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusFirstInvalidField } from "@/components/ui/invalid-fields";

const scrollIntoViewMock = vi.fn();

beforeEach(() => {
  Element.prototype.scrollIntoView = scrollIntoViewMock;
});

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

const containerWith = (...children: HTMLElement[]): HTMLElement => {
  const container = document.createElement("form");
  container.append(...children);
  document.body.append(container);
  return container;
};

const elementWith = (tag: string, attributes: Record<string, string>): HTMLElement => {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
};

const scrolledElements = (): unknown[] => scrollIntoViewMock.mock.contexts;

describe("focusFirstInvalidField", () => {
  it("focuses an invalid field that can take focus itself", () => {
    const input = elementWith("input", { type: "text", "aria-invalid": "true" });
    const container = containerWith(input);

    focusFirstInvalidField(container);

    expect(document.activeElement).toBe(input);
    expect(scrolledElements()).toEqual([input]);
    expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: "center" });
  });

  it("focuses the first control inside an invalid group that cannot take focus", () => {
    const first = elementWith("input", { type: "checkbox" });
    const second = elementWith("input", { type: "checkbox" });
    const group = elementWith("div", { "aria-invalid": "true" });
    group.append(first, second);
    const container = containerWith(group);

    focusFirstInvalidField(container);

    expect(document.activeElement).toBe(first);
    expect(scrolledElements()).toEqual([group]);
  });

  it("focuses an invalid element with tabindex -1 itself and not a control inside it", () => {
    const checkbox = elementWith("input", { type: "checkbox" });
    const group = elementWith("div", { tabindex: "-1", "aria-invalid": "true" });
    group.append(checkbox);
    const container = containerWith(group);

    focusFirstInvalidField(container);

    expect(document.activeElement).toBe(group);
  });

  it("moves no focus for an invalid group with no control, and still scrolls to it", () => {
    const group = elementWith("div", { "aria-invalid": "true" });
    group.textContent = "Tidak ada kontrol";
    const container = containerWith(group);

    focusFirstInvalidField(container);

    expect(document.activeElement).toBe(document.body);
    expect(scrolledElements()).toEqual([group]);
  });
});
