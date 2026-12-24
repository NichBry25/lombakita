import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { LanguageProvider } from "./language-context";
import { LanguageSwitch } from "./language-switch";

const radio = (name: string) => screen.getByRole("radio", { name });

const textsOfRadios = () => screen.getAllByRole("radio").map((option) => option.textContent);

afterEach(() => {
  router.refresh.mockClear();
  vi.restoreAllMocks();
});

describe("LanguageSwitch", () => {
  it("draws ID and EN with ID marked on an Indonesian page", () => {
    render(<LanguageSwitch />);

    expect(textsOfRadios()).toEqual(["ID", "EN"]);
    expect(screen.getByRole("radiogroup", { name: "Bahasa" })).not.toBeNull();
    expect(radio("Bahasa Indonesia").textContent).toBe("ID");
    expect(radio("Bahasa Indonesia").getAttribute("aria-checked")).toBe("true");
    expect(radio("English").textContent).toBe("EN");
    expect(radio("English").getAttribute("aria-checked")).toBe("false");
  });

  it("marks EN and speaks English inside an English page", () => {
    render(
      <LanguageProvider language="en">
        <LanguageSwitch />
      </LanguageProvider>,
    );

    expect(screen.getByRole("radiogroup", { name: "Language" })).not.toBeNull();
    expect(radio("Indonesian").textContent).toBe("ID");
    expect(radio("Indonesian").getAttribute("aria-checked")).toBe("false");
    expect(radio("English").textContent).toBe("EN");
    expect(radio("English").getAttribute("aria-checked")).toBe("true");
  });

  it("choosing EN saves the choice and builds the page again", () => {
    const writtenCookie = vi.spyOn(document, "cookie", "set");
    render(<LanguageSwitch />);

    fireEvent.click(radio("English"));

    expect(writtenCookie.mock.calls).toEqual([
      ["lombakita-language=en; path=/; max-age=31536000; SameSite=Lax"],
    ]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("choosing the marked option does nothing", () => {
    const writtenCookie = vi.spyOn(document, "cookie", "set");
    render(<LanguageSwitch />);

    fireEvent.click(radio("Bahasa Indonesia"));

    expect(writtenCookie).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });
});
