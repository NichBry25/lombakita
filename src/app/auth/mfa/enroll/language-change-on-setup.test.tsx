import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/auth/mfa/enroll",
  useRouter: () => router,
}));
vi.mock("next-auth/react", () => ({
  SessionProvider: ({ children }: { children: ReactNode }) => children,
  useSession: () => ({
    data: {
      user: {
        id: "user",
        role: "platform_ops",
        verifiedRoles: [],
        mfaStatus: "enrolment_required",
      },
    },
    status: "authenticated",
    update: vi.fn(),
  }),
  signOut: vi.fn(),
}));

import { AppProviders } from "@/app/providers";
import { LanguageSwitch } from "@/components/language/language-switch";
import { ApplicationHeader } from "@/components/navigation/application-header";
import { MAIN_CONTENT_ID } from "@/components/ui/main-content-id";
import type { AppLanguage } from "@/lib/language/app-languages";
import MfaEnrollLoading from "./loading";
import { MfaEnrollForm } from "./mfa-enroll-form";

const RECOVERY_CODES = Array.from({ length: 10 }, (_, index) => `AAAA-000${index}`);

const PAGE_WORDS = {
  id: {
    otherOption: "English",
    markedOption: "Bahasa Indonesia",
    codeField: /^Kode verifikasi/,
    setupTitle: "Bahasa belum dapat diganti",
    setupBody: "Selesaikan verifikasi dua langkah dulu, lalu ganti bahasa.",
    savedCookie: "lombakita-language=en; path=/; max-age=31536000; SameSite=Lax",
    codesTitle: "Simpan kode pemulihan Anda dulu",
    codesBody:
      "Kode pemulihan hanya ditampilkan sekali. Simpan kodenya, centang kotak konfirmasi, tekan Lanjutkan, lalu ganti bahasa.",
    gotIt: "Mengerti",
    openMenu: "Buka menu",
  },
  en: {
    otherOption: "Indonesian",
    markedOption: "English",
    codeField: /^Verification code/,
    setupTitle: "You cannot change the language yet",
    setupBody: "Finish setting up two-step verification first, then change the language.",
    savedCookie: "lombakita-language=id; path=/; max-age=31536000; SameSite=Lax",
    codesTitle: "Save your recovery codes first",
    codesBody:
      "Recovery codes are shown only once. Save them, check the confirmation box, press Continue, then change the language.",
    gotIt: "Got it",
    openMenu: "Open menu",
  },
} as const;

const PAGE_LANGUAGES = ["id", "en"] as const;

const send = vi.fn();
let answerCode: (answer: Response) => void;
let loseConnection: () => void;
const spyOnCookieWrites = () => vi.spyOn(document, "cookie", "set");
let writtenCookie: ReturnType<typeof spyOnCookieWrites>;

const accepted = () =>
  new Response(JSON.stringify({ recoveryCodes: RECOVERY_CODES, elevationGrantId: "grant" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const refused = () =>
  new Response(JSON.stringify({ error: { code: "mfa_invalid_code" } }), {
    status: 401,
    headers: { "content-type": "application/json" },
  });

// The page as the root layout holds it, with the switch either bare or inside the header.
const drawSetupPage = (language: AppLanguage, switchPlace: ReactNode) =>
  render(
    <AppProviders language={language}>
      {switchPlace}
      <div id={MAIN_CONTENT_ID} tabIndex={-1}>
        <MfaEnrollForm
          secretBase32="JBSWY3DPEHPK3PXP"
          otpauthUri="otpauth://totp/x"
          qrDataUrl="data:image/png;base64,"
          callbackUrl="/admin"
        />
      </div>
    </AppProviders>,
  );

function sendTheCode(language: AppLanguage) {
  fireEvent.change(screen.getByLabelText(PAGE_WORDS[language].codeField), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByTestId("mfa-enroll-confirm"));
}

async function reachTheCodes(language: AppLanguage) {
  sendTheCode(language);
  await act(async () => answerCode(accepted()));
  await screen.findByTestId("mfa-enroll-continue");
}

const codesOnScreen = () =>
  Array.from(document.querySelectorAll(".diagnostic-code > div"), (line) => line.textContent);

const popUp = () => screen.queryByRole("alertdialog");
const titleOfPopUp = () => popUp()!.querySelector(".modal-title")?.textContent;
const bodyOfPopUp = () => popUp()!.querySelector(".modal-body")?.textContent;
const popUpButton = (name: string) => screen.getByRole("button", { name });
const popUpButtonNames = () =>
  Array.from(popUp()!.querySelectorAll("button"), (button) => button.textContent);
const pressEscape = () => fireEvent.keyDown(document.activeElement!, { key: "Escape" });
const tapOutside = () => fireEvent.click(document.querySelector(".modal-backdrop")!);
const popUpIsGone = () => waitFor(() => expect(popUp()).toBeNull());

const languageRequests = () =>
  send.mock.calls.filter(([address]) => address === "/api/v1/users/me/language");

function expectNothingChanged() {
  expect(writtenCookie).not.toHaveBeenCalled();
  expect(languageRequests()).toHaveLength(0);
  expect(router.refresh).not.toHaveBeenCalled();
}

beforeEach(() => {
  // The page-loading screen saves and restores the overflow itself, so a test that ends while it is
  // up can leave the body locked for the next one.
  document.body.style.overflow = "";
  window.history.replaceState(null, "", "/auth/mfa/enroll");
  send.mockImplementation((address: string) => {
    if (address === "/api/v1/users/me/language") {
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    return new Promise<Response>((resolve, reject) => {
      answerCode = resolve;
      loseConnection = () => reject(new TypeError("Failed to fetch"));
    });
  });
  vi.stubGlobal("fetch", send);
  writtenCookie = spyOnCookieWrites();
});

afterEach(() => {
  router.refresh.mockReset();
  send.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(PAGE_LANGUAGES)("the question of the setup page in %s", (language) => {
  const words = PAGE_WORDS[language];
  const pressTheOtherLanguage = () =>
    fireEvent.click(screen.getByRole("radio", { name: words.otherOption }));

  it.each([
    ["on the first screen", async () => {}],
    ["while the code is on its way", async () => sendTheCode(language)],
    [
      "after a refused code",
      async () => {
        sendTheCode(language);
        await act(async () => answerCode(refused()));
      },
    ],
    [
      "after a lost connection",
      async () => {
        sendTheCode(language);
        await act(async () => loseConnection());
      },
    ],
    [
      "after an answer of 500",
      async () => {
        sendTheCode(language);
        await act(async () => answerCode(new Response(null, { status: 500 })));
      },
    ],
  ])("refuses the change %s", async (_moment, reachTheMoment) => {
    drawSetupPage(language, <LanguageSwitch />);
    await reachTheMoment();

    pressTheOtherLanguage();

    expect(titleOfPopUp()).toBe(words.setupTitle);
    expect(bodyOfPopUp()).toBe(words.setupBody);
    expect(popUpButtonNames()).toEqual([words.gotIt]);
    expectNothingChanged();

    fireEvent.click(popUpButton(words.gotIt));

    await popUpIsGone();
    expectNothingChanged();
  });

  it("keeps every recovery code on screen after the pop-up closed", async () => {
    drawSetupPage(language, <LanguageSwitch />);
    await reachTheCodes(language);

    pressTheOtherLanguage();

    expect(titleOfPopUp()).toBe(words.codesTitle);
    expect(bodyOfPopUp()).toBe(words.codesBody);
    expect(popUpButtonNames()).toEqual([words.gotIt]);

    fireEvent.click(popUpButton(words.gotIt));

    await popUpIsGone();
    expect(codesOnScreen()).toEqual(RECOVERY_CODES);
    expectNothingChanged();
  });

  it("still refuses the change while the page is being left", async () => {
    drawSetupPage(language, <LanguageSwitch />);
    await reachTheCodes(language);
    vi.stubGlobal("location", {
      pathname: "/auth/mfa/enroll",
      search: "",
      hash: "",
      assign: vi.fn(),
      reload: vi.fn(),
    });
    fireEvent.click(screen.getByRole("checkbox"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("mfa-enroll-continue"));
    });

    fireEvent.click(screen.getByRole("radio", { name: words.otherOption, hidden: true }));

    expect(titleOfPopUp()).toBe(words.codesTitle);
    expectNothingChanged();
  });
});

describe.each(PAGE_LANGUAGES)("a press with no form on screen in %s", (language) => {
  const words = PAGE_WORDS[language];

  function pressTheOtherLanguageDuringTheLoadingScreen() {
    render(
      <AppProviders language={language}>
        <LanguageSwitch />
        <MfaEnrollLoading />
      </AppProviders>,
    );
    fireEvent.click(screen.getByRole("radio", { name: words.otherOption }));
  }

  it("is refused on the address of the setup page", async () => {
    pressTheOtherLanguageDuringTheLoadingScreen();

    expect(popUp()).not.toBeNull();
    expect(titleOfPopUp()).toBe(words.setupTitle);
    expect(bodyOfPopUp()).toBe(words.setupBody);
    expect(popUpButtonNames()).toEqual([words.gotIt]);
    expectNothingChanged();

    fireEvent.click(popUpButton(words.gotIt));

    await popUpIsGone();
    expectNothingChanged();
  });

  it("changes the language on another address", () => {
    window.history.replaceState(null, "", "/inbox");

    pressTheOtherLanguageDuringTheLoadingScreen();

    expect(popUp()).toBeNull();
    expect(writtenCookie.mock.calls).toEqual([[words.savedCookie]]);
    expect(languageRequests()).toHaveLength(1);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});

describe.each(PAGE_LANGUAGES)("the question from the phone menu in %s", (language) => {
  const words = PAGE_WORDS[language];

  type MenuState = {
    sheet: HTMLElement;
    pressedOption: HTMLElement;
  };

  type WidthListener = (event: { matches: boolean }) => void;
  const widthListeners = new Set<WidthListener>();
  const growPastPhoneWidth = () =>
    act(() => widthListeners.forEach((listener) => listener({ matches: true })));

  beforeEach(() => {
    widthListeners.clear();
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: (_type: string, listener: WidthListener) => widthListeners.add(listener),
      removeEventListener: (_type: string, listener: WidthListener) =>
        widthListeners.delete(listener),
    })) as unknown as typeof window.matchMedia;
  });

  afterEach(() => {
    Reflect.deleteProperty(window, "matchMedia");
  });

  // jsdom applies no stylesheet, so the option is made to refuse focus inside a closed menu, as a
  // browser does for an element that is not displayed.
  function pressInThePhoneMenu(): MenuState {
    fireEvent.click(screen.getByRole("button", { name: words.openMenu }));
    const sheet = document.querySelector<HTMLElement>(".header-sheet")!;
    const pressedOption = sheet.querySelector<HTMLElement>(
      `[role="radio"][aria-label="${words.otherOption}"]`,
    )!;
    const takeFocus = pressedOption.focus.bind(pressedOption);
    vi.spyOn(pressedOption, "focus").mockImplementation(() => {
      if (sheet.dataset.open === "true") takeFocus();
    });
    takeFocus();
    fireEvent.click(pressedOption);
    return { sheet, pressedOption };
  }

  const drawWithHeader = () => drawSetupPage(language, <ApplicationHeader showsLanguageSwitch />);

  // A closed pop-up hands the focus and the scroll back in an effect cleanup, which can run after the
  // pop-up has left the page.
  async function expectMenuStillOpenOnTheOption({ sheet, pressedOption }: MenuState) {
    await waitFor(() => {
      expect(document.activeElement).toBe(pressedOption);
      expect(document.body.style.overflow).toBe("hidden");
    });
    expect(sheet.dataset.open).toBe("true");
  }

  async function expectMenuClosedWithThePageFree({ sheet }: MenuState) {
    await waitFor(() => {
      expect(document.activeElement).toBe(document.getElementById(MAIN_CONTENT_ID));
      expect(document.body.style.overflow).toBe("");
    });
    expect(sheet.dataset.open).toBe("false");
  }

  it.each([
    ["its only action", () => fireEvent.click(popUpButton(words.gotIt))],
    ["a tap outside", tapOutside],
  ])("keeps the menu open on the first screen after %s", async (_way, leave) => {
    drawWithHeader();
    const menu = pressInThePhoneMenu();
    expect(titleOfPopUp()).toBe(words.setupTitle);
    expect(popUpButtonNames()).toEqual([words.gotIt]);

    leave();

    await popUpIsGone();
    await expectMenuStillOpenOnTheOption(menu);
    expectNothingChanged();
  });

  it("leaves the page free when the window grew while the pop-up was open", async () => {
    drawWithHeader();
    const menu = pressInThePhoneMenu();

    growPastPhoneWidth();

    expect(menu.sheet.dataset.open).toBe("false");
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.click(popUpButton(words.gotIt));

    await popUpIsGone();
    await expectMenuClosedWithThePageFree(menu);
    expectNothingChanged();
  });

  it("refuses the change while the code is on its way", async () => {
    drawWithHeader();
    sendTheCode(language);
    const menu = pressInThePhoneMenu();

    expect(titleOfPopUp()).toBe(words.setupTitle);
    expect(popUpButtonNames()).toEqual([words.gotIt]);

    fireEvent.click(popUpButton(words.gotIt));

    await popUpIsGone();
    await expectMenuStillOpenOnTheOption(menu);
    expectNothingChanged();
  });

  it("refuses the change after the code is refused", async () => {
    drawWithHeader();
    sendTheCode(language);
    await act(async () => answerCode(refused()));

    pressInThePhoneMenu();

    expect(titleOfPopUp()).toBe(words.setupTitle);
    expect(popUpButtonNames()).toEqual([words.gotIt]);
  });

  it("closes the menu and frees the page after Escape on the first screen", async () => {
    drawWithHeader();
    const menu = pressInThePhoneMenu();

    pressEscape();

    await popUpIsGone();
    await expectMenuClosedWithThePageFree(menu);
    expectNothingChanged();
  });

  it.each([
    ["its only action", () => fireEvent.click(popUpButton(words.gotIt))],
    ["a tap outside", tapOutside],
  ])("keeps the codes and the menu after %s", async (_way, leave) => {
    drawWithHeader();
    await reachTheCodes(language);
    const menu = pressInThePhoneMenu();

    leave();

    await popUpIsGone();
    expect(codesOnScreen()).toEqual(RECOVERY_CODES);
    await expectMenuStillOpenOnTheOption(menu);
    expectNothingChanged();
  });

  it("keeps the codes and frees the page after Escape on the codes screen", async () => {
    drawWithHeader();
    await reachTheCodes(language);
    const menu = pressInThePhoneMenu();

    pressEscape();

    await popUpIsGone();
    expect(codesOnScreen()).toEqual(RECOVERY_CODES);
    await expectMenuClosedWithThePageFree(menu);
    expectNothingChanged();
  });
});
