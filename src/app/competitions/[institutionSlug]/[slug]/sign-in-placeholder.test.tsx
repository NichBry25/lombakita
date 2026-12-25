// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { SIGN_IN_PLACEHOLDER_FILLER, SignInPlaceholder } from "./sign-in-placeholder";

afterEach(cleanup);

describe("the sign-in placeholder", () => {
  it("draws fixed filler text hidden from screen readers and no link", () => {
    const { container } = render(<SignInPlaceholder language="id" />);

    const filler = container.querySelector(".sign-in-placeholder-filler");
    expect(filler?.textContent).toBe(SIGN_IN_PLACEHOLDER_FILLER);
    expect(filler?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toBe(SIGN_IN_PLACEHOLDER_FILLER);
  });

  it("takes no value to hide", () => {
    const { container } = render(
      // @ts-expect-error the placeholder takes no value prop, so no value can reach it
      <SignInPlaceholder language="id" value="https://hidden.example" />,
    );

    expect(container.textContent).toBe(SIGN_IN_PLACEHOLDER_FILLER);
  });
});
