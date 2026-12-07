// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { EmptyValue } from "./empty-value";

describe("EmptyValue", () => {
  it("shows a hyphen and hides the words for the eye", () => {
    const { container } = render(<EmptyValue />);

    const hyphen = container.querySelector("[aria-hidden='true']");
    expect(hyphen?.textContent).toBe("-");
    const words = container.querySelector(".sr-only");
    expect(words?.textContent).toBe("Belum diisi");
  });

  it("is hidden from assistive technology as a dash", () => {
    const { container } = render(<EmptyValue />);

    const hyphen = Array.from(container.querySelectorAll("span")).find(
      (element) => element.textContent === "-",
    );
    expect(hyphen?.getAttribute("aria-hidden")).toBe("true");
  });
});
