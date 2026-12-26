// @vitest-environment jsdom
//
// The list of reposts asked in English. The page runs, and only the services it reads are doubles.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";
import { readRequestLanguage } from "@/server/language/request-language";
import type { ManualRepostListItem } from "@/server/reposts/repost-manual-service";

const mocks = vi.hoisted(() => ({
  requireActiveSessionPage: vi.fn(),
  listMyManualReposts: vi.fn(),
}));

vi.mock("@/server/auth/page-guard", () => ({
  requireActiveSessionPage: mocks.requireActiveSessionPage,
}));
vi.mock("@/server/reposts/repost-manual-service", () => ({
  listMyManualReposts: mocks.listMyManualReposts,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/repost",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import MyRepostsPage from "./page";
import MyRepostsLoading from "./loading";

const TAKEN_DOWN_AT = new Date("2026-09-01T03:00:00.000Z");

const repostOf = (patch: Partial<ManualRepostListItem>): ManualRepostListItem => ({
  id: "repost-1",
  title: "Lomba Uji",
  status: "published",
  registrationEndAt: null,
  takenDownAt: null,
  takenDownReason: null,
  claimedAt: null,
  updatedAt: new Date("2026-10-05T03:00:00.000Z"),
  isHouseWorkspace: true,
  ...patch,
});

const drawPage = async (language: AppLanguage) => {
  vi.mocked(readRequestLanguage).mockResolvedValue(language);
  const page = await MyRepostsPage();
  return render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PageTransitionProvider>{page}</PageTransitionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

const textsOf = (container: HTMLElement, selector: string): string[] =>
  Array.from(container.querySelectorAll(selector)).map((element) => element.textContent ?? "");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireActiveSessionPage.mockResolvedValue({ user: { id: "poster-1" } });
});

describe("the list of reposts in English", () => {
  it("says what to do when there is no repost", async () => {
    mocks.listMyManualReposts.mockResolvedValue([]);

    const { container } = await drawPage("en");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("My reposts");
    expect(screen.getAllByRole("link", { name: "New repost" }).length).toBeGreaterThan(0);
    expect(screen.getByText("You have not added a competition yet")).toBeTruthy();
    expect(
      screen.getByText("Start with the New repost button, fill in the details, then publish it."),
    ).toBeTruthy();
    expect(container.textContent).not.toContain("Anda");
  });

  it("names the columns, the state of every row and its dates", async () => {
    mocks.listMyManualReposts.mockResolvedValue([
      repostOf({ id: "claimed-1", claimedAt: TAKEN_DOWN_AT }),
      repostOf({ id: "down-1", takenDownAt: TAKEN_DOWN_AT }),
      repostOf({ id: "draft-1", status: "draft", title: "" }),
      repostOf({ id: "closed-1", registrationEndAt: new Date("2020-08-17T03:00:00.000Z") }),
      repostOf({ id: "live-1", registrationEndAt: new Date("2099-12-01T03:00:00.000Z") }),
    ]);

    const { container } = await drawPage("en");

    expect(textsOf(container, "thead th")).toEqual([
      "Title",
      "Status",
      "Reason",
      "Registration closes",
      "Last changed",
    ]);
    expect(screen.getByRole("region", { name: "My reposts" })).toBeTruthy();
    expect(textsOf(container, "tbody .status-badge")).toEqual([
      "Claimed",
      "Taken down",
      "Draft",
      "Closed",
      "Live",
    ]);
    expect(screen.getByRole("link", { name: "Untitled" })).toBeTruthy();
    expect(screen.getByText("17 Aug 2020")).toBeTruthy();
    expect(screen.getByText("1 Dec 2099")).toBeTruthy();
    expect(screen.getAllByText("5 Oct 2026, 10:00")).toHaveLength(5);
  });

  it("gives the reason button of an untitled repost its English name", async () => {
    mocks.listMyManualReposts.mockResolvedValue([
      repostOf({ title: "", takenDownAt: TAKEN_DOWN_AT, takenDownReason: "Alasan staf." }),
    ]);

    await drawPage("en");

    const button = screen.getByRole("button", { name: "View reason for Untitled" });
    expect(button.textContent).toBe("View reason");
  });
});

const SHOWN = {
  id: {
    buttonName: "Lihat alasan Lomba Uji",
    popUp: "Alasan repost diturunkan",
    close: "Tutup",
  },
  en: {
    buttonName: "View reason for Lomba Uji",
    popUp: "Why the repost was taken down",
    close: "Close",
  },
} as const;

describe("the reason of a takedown", () => {
  it.each([
    [
      "the request of the organizer",
      "Diturunkan atas permintaan penyelenggara.",
      "Diturunkan atas permintaan penyelenggara.",
      "Taken down at the request of the organizer.",
    ],
    [
      "the poster",
      "Diturunkan oleh pengunggah.",
      "Diturunkan oleh pengunggah.",
      "Taken down by the person who posted it or by a manager of the same institution.",
    ],
    [
      "a deleted owner",
      "Pemilik institusi menghapus akunnya.",
      "Pemilik institusi menghapus akunnya.",
      "The account of the institution's owner was deleted.",
    ],
    [
      "a typed reason",
      "Poster ini milik panitia lain.",
      "Poster ini milik panitia lain.",
      "Poster ini milik panitia lain.",
    ],
    // A typed text that is also a property name of every object.
    ["a typed word", "constructor", "constructor", "constructor"],
  ])("shows %s in both languages", async (_name, stored, indonesian, english) => {
    mocks.listMyManualReposts.mockResolvedValue([
      repostOf({ takenDownAt: TAKEN_DOWN_AT, takenDownReason: stored }),
    ]);

    for (const [language, shown] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      const page = await drawPage(language);

      fireEvent.click(screen.getByRole("button", { name: SHOWN[language].buttonName }));
      const popUp = await screen.findByRole("dialog", { name: SHOWN[language].popUp });

      expect(within(popUp).getByText(shown)).toBeTruthy();
      expect(within(popUp).getByRole("button", { name: SHOWN[language].close })).toBeTruthy();
      page.unmount();
    }
  });
});

describe("the loading name of the list", () => {
  it("holds both languages", () => {
    expect(MyRepostsLoading().props.label).toEqual(loadingNamePairOf("repostList"));
    expect(loadingNamePairOf("repostList")).toEqual({
      id: "Memuat repost Anda",
      en: "Loading your reposts",
    });
  });
});
