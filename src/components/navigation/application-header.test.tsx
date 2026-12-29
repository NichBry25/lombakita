import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ pathname: "/" }));
const linkStatus = vi.hoisted(() => ({ pending: false }));
const auth = vi.hoisted(() => ({
  session: null as null | { user: { role: string; verifiedRoles: string[]; mfaStatus?: string } },
  status: "unauthenticated" as "loading" | "authenticated" | "unauthenticated",
  signOut: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: auth.session, status: auth.status }),
  signOut: auth.signOut,
}));
vi.mock("@/app/notification-bell", () => ({
  NotificationBell: ({ isCurrentPage }: { isCurrentPage?: boolean }) => (
    <span data-testid="notification-bell" data-current={String(Boolean(isCurrentPage))} />
  ),
}));
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: linkStatus.pending }),
  };
});

import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { ApplicationHeader } from "./application-header";

function SwitchSurroundings({ children }: { children: ReactNode }) {
  return (
    <UIPrimitivesProvider>
      <LanguageChangeQuestionProvider>{children}</LanguageChangeQuestionProvider>
    </UIPrimitivesProvider>
  );
}

type MediaChangeListener = (event: { matches: boolean }) => void;

const mediaListeners: MediaChangeListener[] = [];

function signInAs(role: string, verifiedRoles: string[], mfaStatus?: string) {
  auth.session = { user: { role, verifiedRoles, mfaStatus } };
  auth.status = "authenticated";
}

// jsdom has no matchMedia. The header reads it for the system theme and the phone sheet listens to
// it for the viewport growing, so the stub records the listeners a test can then fire.
beforeEach(() => {
  mediaListeners.length = 0;
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: (_type: string, listener: MediaChangeListener) => {
      mediaListeners.push(listener);
    },
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  linkStatus.pending = false;
  navigation.pathname = "/";
  auth.session = null;
  auth.status = "unauthenticated";
  auth.signOut.mockClear();
  vi.unstubAllEnvs();
  Reflect.deleteProperty(window, "matchMedia");
});

describe("ApplicationHeader theme button", () => {
  beforeEach(() => {
    window.localStorage.setItem("lombakita-theme", "light");
  });

  afterEach(() => {
    window.localStorage.removeItem("lombakita-theme");
    delete document.documentElement.dataset.theme;
  });

  it("keeps the theme button's label and shows dark mode as pressed", async () => {
    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    const toggle = await screen.findByRole("button", { name: "Tema gelap" });
    await waitFor(() => expect(toggle.getAttribute("aria-pressed")).toBe("false"));
    expect(toggle.getAttribute("data-tooltip")).toBe("Aktifkan tema gelap");

    fireEvent.click(toggle);

    const pressedToggle = screen.getByRole("button", { name: "Tema gelap" });
    expect(pressedToggle.getAttribute("aria-pressed")).toBe("true");
    expect(pressedToggle.getAttribute("data-tooltip")).toBe("Matikan tema gelap");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});

describe("ApplicationHeader logo", () => {
  const logoLink = () => screen.getByRole("link", { name: "Lombakita, beranda" });

  it("shows the wordmark in the logo's box and no spinner while nothing is loading", () => {
    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    const slot = logoLink().querySelector(".brand-wordmark-slot");
    expect(slot?.querySelectorAll(".brand-wordmark")).toHaveLength(2);
    expect(slot?.querySelector(".spinner")).toBeNull();
  });

  it("swaps the wordmark for the spinner inside the same box while the home link is pending", () => {
    linkStatus.pending = true;

    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    const slot = logoLink().querySelector(".brand-wordmark-slot");
    expect(slot).not.toBeNull();
    expect(slot?.querySelector(".spinner")).not.toBeNull();
    expect(logoLink().querySelector(".brand-wordmark")).toBeNull();
    expect(logoLink().getAttribute("href")).toBe("/");
  });
});

const hrefsOf = (links: HTMLElement[]) => links.map((link) => link.getAttribute("href"));

describe("ApplicationHeader sign-in link", () => {
  it("offers one Masuk on the bar and one in the phone sheet, back to the current page marked as the visitor's own choice, and no Daftar", () => {
    navigation.pathname = "/competitions/acme/lomba-1";

    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    expect(hrefsOf(screen.getAllByRole("link", { name: "Masuk" }))).toEqual([
      "/auth/login?callbackUrl=%2Fcompetitions%2Facme%2Flomba-1&sendiri=1",
      "/auth/login?callbackUrl=%2Fcompetitions%2Facme%2Flomba-1&sendiri=1",
    ]);
    expect(screen.queryAllByRole("link", { name: /^Daftar/ })).toHaveLength(0);
  });

  it.each(["/auth/login", "/auth/register"])("offers no sign-in link on %s", (pathname) => {
    navigation.pathname = pathname;

    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    expect(screen.queryAllByRole("link", { name: "Masuk" })).toHaveLength(0);
  });

  it("keeps sign-in plain on other auth pages", () => {
    navigation.pathname = "/auth/verify-email";

    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    expect(hrefsOf(screen.getAllByRole("link", { name: "Masuk" }))).toEqual([
      "/auth/login",
      "/auth/login",
    ]);
  });

  it("keeps sign-in plain for a path to another site", () => {
    navigation.pathname = "//example.com";

    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    expect(hrefsOf(screen.getAllByRole("link", { name: "Masuk" }))).toEqual([
      "/auth/login",
      "/auth/login",
    ]);
  });

  it("draws no inbox for a signed-out visitor", () => {
    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    expect(screen.queryByTestId("notification-bell")).toBeNull();
  });
});

describe("ApplicationHeader while the session loads", () => {
  it("reserves the identity slot and draws neither Masuk nor Akun", () => {
    auth.status = "loading";

    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    expect(container.querySelector(".header-identity-reserve")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "Masuk" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Akun" })).toBeNull();
    expect(screen.queryByTestId("notification-bell")).toBeNull();
  });

  it("draws neither the bookmark nor the bell while the session loads", () => {
    auth.status = "loading";

    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    expect(screen.queryByRole("link", { name: "Lomba tersimpan" })).toBeNull();
    expect(screen.queryByTestId("notification-bell")).toBeNull();
  });

  it("holds the width of one icon while the session loads", () => {
    auth.status = "loading";

    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    expect(container.querySelectorAll(".header-icon-reserve")).toHaveLength(1);
  });

  it("draws no placeholder once the session is known", () => {
    const readStates = [
      () => undefined,
      () => signInAs("candidate", ["candidate"]),
      () => signInAs("platform_ops", []),
    ];

    for (const setUp of readStates) {
      setUp();
      const { container, unmount } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

      expect(container.querySelector(".header-icon-reserve")).toBeNull();
      unmount();
    }
  });
});

describe("ApplicationHeader signed in", () => {
  it.each(["enrolment_required", "challenge_required"])(
    "draws no inbox bell for an operational account that has not passed its code (%s)",
    (mfaStatus) => {
      signInAs("platform_ops", [], mfaStatus);

      render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

      expect(screen.queryByTestId("notification-bell")).toBeNull();
    },
  );

  it.each(["satisfied", "not_applicable", undefined])(
    "draws the inbox bell once the code is passed or none is needed (%s)",
    (mfaStatus) => {
      signInAs("platform_ops", [], mfaStatus);

      render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

      expect(screen.getByTestId("notification-bell")).not.toBeNull();
    },
  );

  it("draws the inbox and one Akun control, and no sign-out icon or Masuk", () => {
    signInAs("candidate", ["candidate"]);

    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    expect(screen.getByTestId("notification-bell")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Akun" })).not.toBeNull();
    expect(screen.queryByRole("link", { name: "Profil dan akun saya" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Masuk" })).toBeNull();
  });

  it("opens the account menu with Profil, Ubah Password and Keluar, and Escape returns focus to the icon", () => {
    signInAs("candidate", ["candidate"]);
    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    const icon = screen.getByRole("button", { name: "Akun" });
    expect(icon.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(icon);

    expect(icon.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("menuitem", { name: "Profil" }).getAttribute("href")).toBe("/profile");
    expect(screen.getByRole("menuitem", { name: "Ubah Password" }).getAttribute("href")).toBe(
      "/auth/change-password",
    );
    expect(screen.getByRole("menuitem", { name: "Aplikasi terhubung" }).getAttribute("href")).toBe(
      "/connected-apps",
    );
    expect(screen.getByRole("menuitem", { name: "Keluar" })).not.toBeNull();

    const walked: (string | null)[] = [];
    for (let step = 0; step < 4; step += 1) {
      walked.push(document.activeElement!.textContent);
      fireEvent.keyDown(screen.getByRole("menu", { name: "Akun" }), { key: "ArrowDown" });
    }
    expect(walked).toEqual(["Profil", "Ubah Password", "Aplikasi terhubung", "Keluar"]);

    fireEvent.keyDown(screen.getByRole("menu", { name: "Akun" }), { key: "Escape" });

    expect(screen.queryByRole("menu", { name: "Akun" })).toBeNull();
    expect(document.activeElement).toBe(icon);
  });

  it("signs out at once and goes to the landing page", () => {
    signInAs("candidate", ["candidate"]);
    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    fireEvent.click(screen.getByRole("button", { name: "Akun" }));

    fireEvent.click(screen.getByRole("menuitem", { name: "Keluar" }));

    expect(auth.signOut).toHaveBeenCalledWith({ callbackUrl: "/" });
  });

  it("tells the inbox it is the current page on /inbox only", () => {
    signInAs("candidate", ["candidate"]);
    navigation.pathname = "/inbox";
    const { unmount } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    expect(screen.getByTestId("notification-bell").getAttribute("data-current")).toBe("true");
    unmount();

    navigation.pathname = "/saved";
    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    expect(screen.getByTestId("notification-bell").getAttribute("data-current")).toBe("false");
  });

  it("marks the Akun icon current on the profile page", () => {
    signInAs("candidate", ["candidate"]);
    navigation.pathname = "/profile";

    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    expect(screen.getByRole("button", { name: "Akun" }).getAttribute("aria-current")).toBe("page");
  });

  it("offers Dasbor to a participant and Platform Operations to platform ops only", () => {
    signInAs("candidate", ["candidate"]);
    const { unmount } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    expect(screen.getByRole("button", { name: "Dasbor" })).not.toBeNull();
    expect(screen.queryAllByRole("link", { name: "Platform Operations" })).toHaveLength(0);
    unmount();

    signInAs("platform_ops", []);
    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    expect(screen.queryByRole("button", { name: "Dasbor" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Platform Operations" }).length).toBeGreaterThan(0);
  });

  it("tells a candidate without an organiser profile to activate Penyelenggara", () => {
    signInAs("candidate", ["candidate"]);
    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    fireEvent.click(screen.getByRole("button", { name: "Dasbor" }));

    const organiserRow = screen.getByRole("menuitem", { name: /^Penyelenggara/ });
    expect(organiserRow.textContent).toContain("Aktifkan");
    expect(organiserRow.getAttribute("href")).toBe("/auth/verify-role?as=recruiter");
    expect(screen.getByRole("menuitem", { name: "Kandidat" }).getAttribute("href")).toBe(
      "/candidate-dashboard",
    );
  });

  it("lists Repost Saya as the third row of Dasbor, open to an account with one profile", () => {
    signInAs("candidate", ["candidate"]);
    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    fireEvent.click(screen.getByRole("button", { name: "Dasbor" }));

    const rows = screen.getAllByRole("menuitem").map((row) => row.textContent);
    expect(rows[2]).toBe("Repost Saya");
    const ownReposts = screen.getByRole("menuitem", { name: "Repost Saya" });
    expect(ownReposts.getAttribute("href")).toBe("/repost");
  });

  it("marks Jelajahi current under /competitions", () => {
    navigation.pathname = "/competitions/acme/lomba-1";

    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    const links = screen.getAllByRole("link", { name: "Jelajahi" });
    expect(links.every((link) => link.getAttribute("aria-current") === "page")).toBe(true);
  });

  it("marks Jelajahi current under /en/competitions", () => {
    navigation.pathname = "/en/competitions";

    render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    const links = screen.getAllByRole("link", { name: "Jelajahi" });
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual(["page", "page"]);
  });
});

describe("ApplicationHeader phone sheet", () => {
  function openSheet() {
    const toggle = screen.getByRole("button", { name: "Buka menu" });
    fireEvent.click(toggle);
    return screen.getByRole("button", { name: "Tutup menu" });
  }

  it("opens over the page with the first row focused", () => {
    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    openSheet();

    const sheet = container.querySelector(".header-sheet");
    expect(sheet?.getAttribute("data-open")).toBe("true");
    expect(container.querySelector(".header-sheet-scrim")?.getAttribute("data-open")).toBe("true");
    expect(document.activeElement).toBe(sheet?.querySelector("a"));
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("closes on Escape with focus back on the toggle and the page scrolling again", () => {
    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    const toggle = openSheet();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(container.querySelector(".header-sheet")?.getAttribute("data-open")).toBe("false");
    expect(document.activeElement).toBe(toggle);
    expect(document.body.style.overflow).toBe("");
  });

  it("closes on a tap on the scrim", () => {
    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    openSheet();

    fireEvent.click(container.querySelector(".header-sheet-scrim") as Element);

    expect(container.querySelector(".header-sheet")?.getAttribute("data-open")).toBe("false");
  });

  it("closes when the toggle is pressed again", () => {
    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    const closeToggle = openSheet();

    fireEvent.click(closeToggle);

    expect(container.querySelector(".header-sheet")?.getAttribute("data-open")).toBe("false");
    expect(screen.getByRole("button", { name: "Buka menu" })).not.toBeNull();
  });

  it("closes when a row is chosen", () => {
    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    openSheet();

    fireEvent.click(container.querySelector(".header-sheet a") as Element);

    expect(container.querySelector(".header-sheet")?.getAttribute("data-open")).toBe("false");
  });

  it("closes when the route changes from elsewhere", () => {
    const { container, rerender } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    openSheet();

    navigation.pathname = "/competitions";
    rerender(<ApplicationHeader />);

    expect(container.querySelector(".header-sheet")?.getAttribute("data-open")).toBe("false");
  });

  it("closes when the viewport grows past the phone width", () => {
    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });
    openSheet();

    act(() => {
      mediaListeners.forEach((listener) => listener({ matches: true }));
    });

    expect(container.querySelector(".header-sheet")?.getAttribute("data-open")).toBe("false");
  });

  it("shows signed-out visitors Jelajahi and a Masuk button", () => {
    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    const rows = container.querySelectorAll(".header-sheet a");

    expect([...rows].map((row) => row.textContent)).toEqual(["Jelajahi", "Masuk"]);
  });

  it("groups a signed-in candidate's rows as where to go, the dashboards and the account", () => {
    signInAs("candidate", ["candidate", "recruiter"]);
    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    const groups = [...container.querySelectorAll(".header-sheet-group")].map((group) =>
      [...group.querySelectorAll("a, button")].map((row) => row.textContent),
    );

    expect(groups).toEqual([
      ["Jelajahi"],
      ["Dasbor Kandidat", "Dasbor Penyelenggara", "Repost Saya"],
      ["Profil", "Ubah Password", "Aplikasi terhubung", "Keluar"],
      ["ID", "EN"],
    ]);
  });
});

describe("the header in English", () => {
  const renderEnglishHeader = () =>
    render(
      <LanguageProvider language="en">
        <ApplicationHeader />
      </LanguageProvider>,
      { wrapper: SwitchSurroundings },
    );

  it("names the bar of a signed-out reader in English", () => {
    renderEnglishHeader();

    expect(screen.getAllByRole("link", { name: "Explore" }).length).toBeGreaterThan(0);
    const themeButton = screen.getByRole("button", { name: "Dark theme" });
    expect(themeButton.getAttribute("data-tooltip")).toBe("Turn on dark theme");
    expect(screen.getByRole("button", { name: "Open menu" })).not.toBeNull();
    expect(screen.getAllByRole("link", { name: "Sign in" }).length).toBeGreaterThan(0);
  });

  it("names the dashboard and account controls of a signed-in candidate in English", () => {
    signInAs("candidate", ["candidate"]);

    renderEnglishHeader();

    expect(screen.getByRole("button", { name: "Dashboard" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Account" })).not.toBeNull();
  });

  it("links the home page and the competition list at their English addresses", () => {
    renderEnglishHeader();

    const homeLink = screen.getByRole("link", { name: "Lombakita, home" });
    expect(homeLink.getAttribute("href")).toBe("/en");
    expect(hrefsOf(screen.getAllByRole("link", { name: "Explore" }))).toEqual([
      "/en/competitions",
      "/en/competitions",
    ]);
  });

  it("signs out from the account menu to the English home page", () => {
    signInAs("candidate", ["candidate"]);
    renderEnglishHeader();
    fireEvent.click(screen.getByRole("button", { name: "Account" }));

    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    expect(auth.signOut).toHaveBeenCalledWith({ callbackUrl: "/en" });
  });

  it("signs out from the phone sheet to the English home page", () => {
    signInAs("candidate", ["candidate"]);
    renderEnglishHeader();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(auth.signOut).toHaveBeenCalledWith({ callbackUrl: "/en" });
  });
});

describe("ApplicationHeader language switch", () => {
  const radioGroupsIn = (container: HTMLElement, selector: string) =>
    container.querySelectorAll(`${selector} [role="radiogroup"]`);

  it("draws one on the bar and one in the sheet in production", () => {
    vi.stubEnv("APP_ENV", "production");

    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    fireEvent.click(screen.getByRole("button", { name: "Buka menu" }));

    expect(radioGroupsIn(container, ".header-actions")).toHaveLength(1);
    expect(radioGroupsIn(container, ".header-sheet")).toHaveLength(1);
  });

  it("draws one on the bar before the theme button and one in the sheet", () => {
    const { container } = render(<ApplicationHeader />, { wrapper: SwitchSurroundings });

    fireEvent.click(screen.getByRole("button", { name: "Buka menu" }));

    const barSwitches = radioGroupsIn(container, ".header-actions");
    const themeButton = screen.getByRole("button", { name: "Tema gelap" });
    expect(barSwitches).toHaveLength(1);
    expect(barSwitches[0]?.nextElementSibling).toBe(themeButton);
    expect(radioGroupsIn(container, ".header-sheet")).toHaveLength(1);
  });
});
