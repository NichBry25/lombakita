import { fireEvent, render, screen } from "@testing-library/react";
import { act, startTransition } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { LanguageProvider } from "./language-context";
import { LanguageSwitch } from "./language-switch";

const radio = (name: string) => screen.getByRole("radio", { name });

const textsOfRadios = () => screen.getAllByRole("radio").map((option) => option.textContent);

// A page with one address, so that a choice rebuilds it where it is.
beforeEach(() => {
  window.history.replaceState(null, "", "/inbox");
});

afterEach(() => {
  router.refresh.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

// Holds the rebuild open as a page that has not arrived does: React keeps every transition pending
// while an asynchronous one is running.
function holdThePageRebuild() {
  let finishRebuild = () => {};
  const rebuild = new Promise<void>((resolve) => {
    finishRebuild = resolve;
  });
  router.refresh.mockImplementation(() => startTransition(() => rebuild));
  return () => act(async () => finishRebuild());
}

const iconCountOf = (name: string) => radio(name).querySelectorAll("svg").length;

const spinnerCountOf = (name: string) => radio(name).querySelectorAll(".spinner").length;

const isChecked = (name: string) => radio(name).getAttribute("aria-checked") === "true";

describe("LanguageSwitch mark", () => {
  afterEach(() => {
    router.refresh.mockReset();
  });

  it("draws the check on the marked option only", () => {
    render(<LanguageSwitch />);

    expect(iconCountOf("Bahasa Indonesia")).toBe(1);
    expect(iconCountOf("English")).toBe(0);
  });

  it("a press on the marked option writes no cookie", async () => {
    const finishRebuild = holdThePageRebuild();
    const writtenCookie = vi.spyOn(document, "cookie", "set");
    render(<LanguageSwitch />);

    fireEvent.click(radio("Bahasa Indonesia"));

    expect(writtenCookie).not.toHaveBeenCalled();

    fireEvent.click(radio("English"));
    writtenCookie.mockClear();
    fireEvent.click(radio("English"));

    expect(writtenCookie).not.toHaveBeenCalled();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    await finishRebuild();
  });

  it("shows the pressed option as chosen with a spinner while the page is built", async () => {
    const finishRebuild = holdThePageRebuild();
    render(<LanguageSwitch />);

    fireEvent.click(radio("English"));

    expect(isChecked("English")).toBe(true);
    expect(isChecked("Bahasa Indonesia")).toBe(false);
    expect(radio("English").getAttribute("aria-busy")).toBe("true");
    expect(radio("Bahasa Indonesia").getAttribute("aria-busy")).toBeNull();
    expect(spinnerCountOf("English")).toBe(1);
    expect(spinnerCountOf("Bahasa Indonesia")).toBe(0);
    expect(iconCountOf("English")).toBe(0);
    expect(iconCountOf("Bahasa Indonesia")).toBe(0);
    await finishRebuild();
  });

  it("takes a press back during the wait, and the last press wins", async () => {
    const finishRebuild = holdThePageRebuild();
    const writtenCookie = vi.spyOn(document, "cookie", "set");
    render(<LanguageSwitch />);

    fireEvent.click(radio("English"));
    fireEvent.click(radio("Bahasa Indonesia"));

    expect(writtenCookie.mock.calls).toEqual([
      ["lombakita-language=en; path=/; max-age=31536000; SameSite=Lax"],
      ["lombakita-language=id; path=/; max-age=31536000; SameSite=Lax"],
    ]);
    expect(router.refresh).toHaveBeenCalledTimes(2);
    expect(isChecked("Bahasa Indonesia")).toBe(true);
    expect(isChecked("English")).toBe(false);
    expect(spinnerCountOf("Bahasa Indonesia")).toBe(1);
    await finishRebuild();
  });

  it("marks the language of the page when the wait ends", async () => {
    const finishRebuild = holdThePageRebuild();
    render(<LanguageSwitch />);
    fireEvent.click(radio("English"));

    await finishRebuild();

    expect(isChecked("Bahasa Indonesia")).toBe(true);
    expect(iconCountOf("Bahasa Indonesia")).toBe(1);
    expect(spinnerCountOf("English")).toBe(0);
    expect(radio("English").getAttribute("aria-busy")).toBeNull();
  });
});

describe("LanguageSwitch on a page with an English address", () => {
  const assign = vi.fn();
  const reload = vi.fn();

  function openAddress(pathname: string) {
    vi.stubGlobal("location", { pathname, search: "?q=robot", hash: "#daftar", assign, reload });
  }

  function holdCookie(cookieText: string) {
    vi.spyOn(document, "cookie", "get").mockReturnValue(cookieText);
  }

  const showPage = ({ fromMemory }: { fromMemory: boolean }) =>
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: fromMemory }));

  afterEach(() => {
    assign.mockReset();
    reload.mockReset();
  });

  it("choosing EN saves the choice and loads the English address", () => {
    openAddress("/competitions");
    const writtenCookie = vi.spyOn(document, "cookie", "set");
    render(<LanguageSwitch />);

    fireEvent.click(radio("English"));

    expect(writtenCookie.mock.calls).toEqual([
      ["lombakita-language=en; path=/; max-age=31536000; SameSite=Lax"],
    ]);
    expect(assign.mock.calls).toEqual([["/en/competitions?q=robot#daftar"]]);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("choosing ID saves the choice and loads the plain address", () => {
    openAddress("/en/competitions");
    const writtenCookie = vi.spyOn(document, "cookie", "set");
    render(
      <LanguageProvider language="en">
        <LanguageSwitch />
      </LanguageProvider>,
    );

    fireEvent.click(radio("Indonesian"));

    expect(writtenCookie.mock.calls).toEqual([
      ["lombakita-language=id; path=/; max-age=31536000; SameSite=Lax"],
    ]);
    expect(assign.mock.calls).toEqual([["/competitions?q=robot#daftar"]]);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("choosing EN on a page with one address rebuilds it where it is", () => {
    openAddress("/inbox");
    render(<LanguageSwitch />);

    fireEvent.click(radio("English"));

    expect(assign).not.toHaveBeenCalled();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("shows the pressed option with a spinner while the other address loads", () => {
    openAddress("/competitions");
    render(<LanguageSwitch />);

    fireEvent.click(radio("English"));

    expect(isChecked("English")).toBe(true);
    expect(radio("English").getAttribute("aria-busy")).toBe("true");
    expect(spinnerCountOf("English")).toBe(1);
  });

  it("ends the wait when the browser shows the page again", () => {
    openAddress("/competitions");
    render(<LanguageSwitch />);
    fireEvent.click(radio("English"));
    holdCookie("");

    showPage({ fromMemory: true });

    expect(isChecked("Bahasa Indonesia")).toBe(true);
    expect(iconCountOf("Bahasa Indonesia")).toBe(1);
    expect(spinnerCountOf("English")).toBe(0);
  });

  it("loads a page from memory again when the cookie names another language", () => {
    openAddress("/competitions");
    holdCookie("lombakita-language=en");
    render(<LanguageSwitch />);

    showPage({ fromMemory: true });

    expect(reload.mock.calls).toEqual([[]]);
  });

  it("keeps a page from memory, and ends its wait, when the cookie names its language", () => {
    openAddress("/competitions");
    render(<LanguageSwitch />);
    fireEvent.click(radio("English"));
    holdCookie("lombakita-language=id");

    showPage({ fromMemory: true });

    expect(reload).not.toHaveBeenCalled();
    expect(isChecked("Bahasa Indonesia")).toBe(true);
    expect(spinnerCountOf("English")).toBe(0);
  });

  it("does not end the wait on the page show of a first load", () => {
    openAddress("/competitions");
    render(<LanguageSwitch />);
    fireEvent.click(radio("English"));

    showPage({ fromMemory: false });

    expect(reload).not.toHaveBeenCalled();
    expect(isChecked("English")).toBe(true);
    expect(spinnerCountOf("English")).toBe(1);
  });

  it("reloads the guide when ID is pressed before the English address arrives", () => {
    openAddress("/panduan");
    render(<LanguageSwitch />);

    fireEvent.click(radio("English"));
    fireEvent.click(radio("Bahasa Indonesia"));

    expect(assign.mock.calls).toEqual([["/en/panduan?q=robot#daftar"]]);
    expect(reload.mock.calls).toEqual([[]]);
  });
});
