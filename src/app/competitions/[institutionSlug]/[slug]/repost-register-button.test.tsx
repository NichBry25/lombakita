// @vitest-environment jsdom

import fs from "node:fs";
import path from "node:path";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { RepostRegisterButton } from "./repost-register-button";

const POST_LINK = "https://www.instagram.com/p/unggahan-uji/";
const FORM_LINK = "https://lomba.example/daftar/uji";
const TEXT = "Ikuti akun penyelenggara.\nLalu kirim bukti ke https://lomba.example/bukti";

type ButtonProps = Partial<Parameters<typeof RepostRegisterButton>[0]> & {
  language?: AppLanguage;
};

const renderButton = ({ language = "id", ...props }: ButtonProps = {}) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <RepostRegisterButton
          registrationUrl={POST_LINK}
          registrationInstructions={TEXT}
          cabangName={null}
          look="main"
          {...props}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const registerButton = (name = "Daftar di Penyelenggara") => screen.getByRole("button", { name });

const openDialog = (name?: string) => {
  const button = registerButton(name);
  act(() => button.focus());
  act(() => button.click());
  return screen.getByRole("dialog");
};

const expectLeavesInNewTab = (link: HTMLElement, href: string) => {
  expect(link.getAttribute("href")).toBe(href);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
};

afterEach(cleanup);

describe("the register button of a repost with a link and no text", () => {
  it("leaves at once in a new tab, with the arrow and no pop-up", () => {
    const { container } = renderButton({
      registrationUrl: FORM_LINK,
      registrationInstructions: null,
    });

    const link = screen.getByRole("link", { name: "Daftar di Penyelenggara" });
    expectLeavesInNewTab(link, FORM_LINK);
    expect(link.querySelector("svg")).not.toBeNull();
    expect(container.querySelector("button")).toBeNull();
  });

  it("draws the outline look of a cabang", () => {
    renderButton({ registrationInstructions: null, look: "cabang" });

    const link = screen.getByRole("link", { name: "Daftar di Penyelenggara" });
    expect(link.getAttribute("data-variant")).toBe("outline");
    expect(link.getAttribute("data-full-width")).toBeNull();
  });
});

describe("the register button of a repost with a text", () => {
  it("is a button with no arrow that opens the text before anything else", () => {
    renderButton();

    const button = registerButton();
    expect(button.querySelector("svg")).toBeNull();
    expect(button.getAttribute("data-variant")).toBe("primary");
    expect(button.getAttribute("data-full-width")).toBe("true");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    const dialog = openDialog();

    expect(within(dialog).getByRole("heading").textContent).toBe("Cara/ketentuan mendaftar");
  });

  it("shows the text with its line breaks and its links", () => {
    renderButton();

    const dialog = openDialog();

    const paragraph = dialog.querySelector(".modal-body > p")!;
    expect(paragraph.textContent).toBe(TEXT);
    expect(paragraph.className).toBe("repost-register-text");
    const stylesheet = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    expect(stylesheet).toMatch(/\.repost-register-text \{[^}]*white-space: pre-line;/);
    const textLink = within(dialog).getByRole("link", { name: "https://lomba.example/bukti" });
    expect(textLink.getAttribute("href")).toBe("https://lomba.example/bukti");
    expect(textLink.getAttribute("target")).toBe("_blank");
  });

  it("names the cabang in the title and keeps the outline look", () => {
    renderButton({ cabangName: "Cabang Dua", look: "cabang" });

    expect(registerButton().getAttribute("data-variant")).toBe("outline");
    const dialog = openDialog();

    expect(within(dialog).getByRole("heading").textContent).toBe(
      "Cara/ketentuan mendaftar Cabang Dua",
    );
  });

  it.each([
    ["a post", POST_LINK],
    ["a reel", "https://instagram.com/reel/abc/"],
    ["a reel on the reels path", "https://www.instagram.com/reels/abc/"],
    ["a post under its account", "https://www.instagram.com/akun.uji/p/abc/"],
  ])("offers Buka postingan for %s, with the focus on it", (_name, link) => {
    renderButton({ registrationUrl: link });

    const dialog = openDialog();

    const leave = within(dialog).getByRole("link", { name: "Buka postingan" });
    expectLeavesInNewTab(leave, link);
    expect(document.activeElement).toBe(leave);
    expect(within(dialog).getByRole("button", { name: "Batal" })).toBeTruthy();
  });

  it.each([
    ["a form", FORM_LINK],
    ["an Instagram profile", "https://www.instagram.com/akun.uji/"],
    ["a post path on another site", "https://notinstagram.com/p/abc/"],
  ])("offers Lanjut ke pendaftaran for %s", (_name, link) => {
    renderButton({ registrationUrl: link });

    const dialog = openDialog();

    const leave = within(dialog).getByRole("link", { name: "Lanjut ke pendaftaran" });
    expectLeavesInNewTab(leave, link);
    expect(document.activeElement).toBe(leave);
    expect(within(dialog).queryByRole("link", { name: "Buka postingan" })).toBeNull();
  });

  it("closes on the press that leaves, on Batal and on Esc", () => {
    renderButton();
    const leave = within(openDialog()).getByRole("link", { name: "Buka postingan" });

    act(() => leave.click());
    expect(screen.queryByRole("dialog")).toBeNull();

    const cancel = within(openDialog()).getByRole("button", { name: "Batal" });
    act(() => cancel.click());
    expect(screen.queryByRole("dialog")).toBeNull();

    openDialog();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(registerButton());
  });

  it("offers only Tutup when there is no link", async () => {
    renderButton({ registrationUrl: null });

    const dialog = openDialog();

    expect(dialog.querySelector(".modal-footer")?.textContent).toBe("Tutup");
    const close = within(dialog).getByRole("button", { name: "Tutup" });
    expect(document.activeElement).toBe(close);

    await act(async () => close.click());

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("words the pop-up in English", () => {
    renderButton({ language: "en", cabangName: "Essay", registrationUrl: FORM_LINK });

    const dialog = openDialog("Register with the organizer");

    expect(within(dialog).getByRole("heading").textContent).toBe(
      "Registration steps and terms for Essay",
    );
    expect(within(dialog).getByRole("link", { name: "Continue to registration" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it.each([
    ["Registration steps and terms", "Open the post", POST_LINK],
    ["Registration steps and terms", "Close", null],
  ])("titles it %s in English and offers %s", (title, action, link) => {
    renderButton({ language: "en", registrationUrl: link });

    const dialog = openDialog("Register with the organizer");

    expect(within(dialog).getByRole("heading").textContent).toBe(title);
    expect(dialog.querySelector(".modal-footer")?.textContent).toContain(action);
  });
});
