// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/inbox",
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("next-auth/react", () => ({
  SessionProvider: ({ children }: { children: ReactNode }) => children,
  useSession: () => ({ data: null, status: "unauthenticated" }),
}));

import { AppProviders } from "@/app/providers";
import { LanguageSwitch } from "@/components/language/language-switch";
import { usePageTransition } from "./page-transition";
import { useModal } from "./primitives";

function ScreenAndPopUpControls() {
  const { openModal } = useModal();
  const { begin, end } = usePageTransition();
  const openPopUp = () =>
    openModal({
      title: "A pop-up",
      body: "Its body.",
      actions: [{ label: "Close the pop-up" }],
    });

  return (
    <>
      <button onClick={openPopUp}>open the pop-up</button>
      <button onClick={() => begin("Menyimpan...")}>raise the screen</button>
      <button onClick={end}>end the screen</button>
    </>
  );
}

// An open pop-up and a raised screen make the rest of the page inert.
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name, hidden: true }));

const openPopUp = () => press("open the pop-up");
const raiseScreen = () => press("raise the screen");
const endScreen = () => press("end the screen");

async function closePopUp() {
  press("Close the pop-up");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
}

const overflowOfPage = () => document.body.style.overflow;
const screenIsUp = () => document.querySelector(".page-transition") !== null;

beforeEach(() => {
  document.body.style.overflow = "";
  render(
    <AppProviders language="id">
      <LanguageSwitch />
      <ScreenAndPopUpControls />
    </AppProviders>,
  );
});

afterEach(() => {
  document.body.style.overflow = "";
});

describe.each([
  ["the pop-up opened first", [openPopUp, raiseScreen]],
  ["the loading screen went up first", [raiseScreen, openPopUp]],
])("the scroll of the page with %s", (_order, openBoth) => {
  beforeEach(() => {
    for (const open of openBoth) open();
  });

  it("stays locked when the pop-up closes under the screen, until the screen has gone", async () => {
    await closePopUp();

    expect(screenIsUp()).toBe(true);
    expect(overflowOfPage()).toBe("hidden");

    endScreen();

    expect(screenIsUp()).toBe(false);
    expect(overflowOfPage()).toBe("");
  });

  it("stays locked when the screen goes first, until the pop-up has closed", async () => {
    endScreen();

    expect(screenIsUp()).toBe(false);
    expect(overflowOfPage()).toBe("hidden");

    await closePopUp();

    expect(overflowOfPage()).toBe("");
  });
});
