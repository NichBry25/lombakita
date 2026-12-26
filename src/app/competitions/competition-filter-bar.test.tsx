// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CompetitionFilterBar } from "./competition-filter-bar";
import { readCompetitionSearchParams, type CompetitionSearchParams } from "./search-params";

const { mockPush } = vi.hoisted(() => ({ mockPush: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

const mockFetch = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const renderBar = (params: CompetitionSearchParams = {}) =>
  render(
    <UIPrimitivesProvider>
      <CompetitionFilterBar params={params} resultCount={<h2>40 lomba ditemukan</h2>} />
    </UIPrimitivesProvider>,
  );

// formatRupiah separates "Rp" from the digits with a no-break space.
const rupiah = (digits: string): string => `Rp ${digits}`;

// The text the fee slider shows for its range, read from the node because getByText folds the
// no-break space of formatRupiah into a plain one.
const sliderSummaryIn = (dialogName: string): string | null | undefined =>
  screen
    .getByRole("dialog", { name: dialogName })
    .querySelector("[aria-label='Biaya'] .range-slider-summary")?.textContent;

const pillRow = () => within(document.querySelector<HTMLElement>(".filter-toolbar-filters")!);
const phoneBar = () => within(document.querySelector<HTMLElement>(".filter-phone")!);
const sheet = () => within(screen.getByRole("dialog", { name: "Filter" }));

const pressKey = (element: HTMLElement, key: string, times = 1) => {
  for (let count = 0; count < times; count++) fireEvent.keyDown(element, { key });
};

const sectionHeader = (name: string) =>
  sheet().getByRole("button", { name: new RegExp(`^${name}( ·|$)`) });

const isSectionOpen = (name: string): boolean =>
  sectionHeader(name).getAttribute("aria-expanded") === "true";

// Opens a section the way a reader does, and leaves one that is already open as it is.
const expandSection = (name: string) => {
  if (!isSectionOpen(name)) fireEvent.click(sectionHeader(name));
};

const openSheet = (section?: string) => {
  fireEvent.click(phoneBar().getByRole("button", { name: /^Filter/ }));
  if (section) expandSection(section);
};

const sheetButton = () => sheet().getByRole("button", { name: "Terapkan" });

const nameOrText = (button: HTMLElement): string | null =>
  button.getAttribute("aria-label") ?? button.textContent;

const openSectionNames = (): string[] =>
  sheet()
    .getAllByRole("heading", { level: 3 })
    .filter((heading) => heading.querySelector("[aria-expanded='true']"))
    .map((heading) => heading.textContent ?? "");

const SECTION_NAMES = ["Topik", "Ukuran tim", "Lokasi", "Untuk", "Biaya", "Status", "Urutkan"];

describe("the desktop row", () => {
  it("starts with the Filter pill, then Topik, Status and Lokasi, and ends with Urutkan", () => {
    renderBar();

    const labels = pillRow().getAllByRole("button").map(nameOrText);

    expect(labels).toEqual(["Filter", "Topik", "Status", "Lokasi", "Urutkan: Terbaru"]);
  });

  it("puts the trash icon after Lokasi and before Urutkan while a filter is set", () => {
    renderBar({ topic: ["debate"] });

    const labels = pillRow().getAllByRole("button").map(nameOrText);

    expect(labels).toEqual([
      "Filter (1)",
      "Topik (1)",
      "Status",
      "Lokasi",
      "Hapus semua filter",
      "Urutkan: Terbaru",
    ]);
  });

  it("shows one chip per picked topic in the order picked, under the row", () => {
    renderBar({ topic: ["law", "debate"] });

    const chips = within(document.querySelector<HTMLElement>(".filter-active-chips")!);

    expect(chips.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(
      ["Hapus topik Hukum", "Hapus topik Debat"],
    );
    expect(
      chips.getByRole("button", { name: "Hapus topik Hukum" }).previousElementSibling?.textContent,
    ).toBe("Hukum");
  });

  it("shows no chip row while no topic is picked", () => {
    renderBar();

    expect(document.querySelector(".filter-active-chips")).toBeNull();
  });

  it("takes one topic out of the address with its chip and keeps the others", () => {
    renderBar({ topic: ["law", "debate"] });

    fireEvent.click(
      within(document.querySelector<HTMLElement>(".filter-active-chips")!).getByRole("button", {
        name: "Hapus topik Hukum",
      }),
    );

    expect(mockPush).toHaveBeenLastCalledWith("/competitions?topic=debate");
  });

  it("takes the last topic out of the address, leaving the bare path", () => {
    renderBar({ topic: ["law"] });

    fireEvent.click(
      within(document.querySelector<HTMLElement>(".filter-active-chips")!).getByRole("button", {
        name: "Hapus topik Hukum",
      }),
    );

    expect(mockPush).toHaveBeenLastCalledWith("/competitions");
  });

  it("keeps Urutkan on its own at the right end of the row", () => {
    renderBar();

    const sortSlot = document.querySelector(".filter-toolbar-sort")!;

    expect(sortSlot.parentElement?.lastElementChild).toBe(sortSlot);
    expect(
      within(sortSlot as HTMLElement).getByRole("button", { name: "Urutkan: Terbaru" }),
    ).toBeTruthy();
  });

  it("draws the phone bar outside the toolbar, so its position is the screen's", () => {
    renderBar();

    expect(
      document.querySelector(".filter-toolbar")!.contains(document.querySelector(".filter-phone")),
    ).toBe(false);
  });

  it("changes the address with the chosen location and clears it with Semua lokasi", () => {
    const first = renderBar();
    fireEvent.click(pillRow().getByRole("button", { name: "Lokasi" }));
    fireEvent.click(screen.getByRole("option", { name: "Online" }));
    expect(mockPush).toHaveBeenLastCalledWith("/competitions?location=online");

    first.unmount();
    renderBar({ location: "online" });
    fireEvent.click(pillRow().getByRole("button", { name: "Lokasi: Online" }));
    fireEvent.click(screen.getByRole("option", { name: "Semua lokasi" }));
    expect(mockPush).toHaveBeenLastCalledWith("/competitions");
  });

  it("keeps the full value of a pill in its name, so a cut label still says what is set", () => {
    renderBar({ status: "all" });

    expect(pillRow().getByRole("button", { name: "Status: Semua termasuk selesai" })).toBeTruthy();
  });

  it("applies a status from its pill without opening the panel", () => {
    renderBar();
    fireEvent.click(pillRow().getByRole("button", { name: "Status" }));
    fireEvent.click(screen.getByRole("option", { name: "Dibuka" }));

    expect(mockPush).toHaveBeenLastCalledWith("/competitions?status=open");
    expect(screen.queryByRole("dialog", { name: "Filter" })).toBeNull();
  });

  it("keeps the rows the reader chose through a filter change and opens page 1", () => {
    const params = readCompetitionSearchParams({ topic: "debate", baris: "5", page: "3" });
    renderBar(params);
    fireEvent.click(pillRow().getByRole("button", { name: "Urutkan: Terbaru" }));
    fireEvent.click(screen.getByRole("option", { name: "Deadline terdekat" }));

    expect(mockPush).toHaveBeenLastCalledWith(
      "/competitions?topic=debate&sort=deadline_asc&baris=5",
    );
  });

  it("keeps the rows on the public page of an institution as well", () => {
    const params = readCompetitionSearchParams({ baris: "10", page: "2" });
    render(
      <UIPrimitivesProvider>
        <CompetitionFilterBar
          params={params}
          listing={{ path: "/institution/acme", fixedParams: { tampilan: "publik" } }}
          resultCount={<h2>40 lomba ditemukan</h2>}
        />
      </UIPrimitivesProvider>,
    );
    fireEvent.click(pillRow().getByRole("button", { name: "Status" }));
    fireEvent.click(screen.getByRole("option", { name: "Dibuka" }));

    expect(mockPush).toHaveBeenLastCalledWith(
      "/institution/acme?tampilan=publik&status=open&baris=10",
    );
  });

  it("applies a sort from its pill and keeps the filters", () => {
    renderBar({ topic: ["debate"] });
    fireEvent.click(pillRow().getByRole("button", { name: "Urutkan: Terbaru" }));
    fireEvent.click(screen.getByRole("option", { name: "Deadline terdekat" }));

    expect(mockPush).toHaveBeenLastCalledWith("/competitions?topic=debate&sort=deadline_asc");
  });

  it("opens the panel on Topik from its pill, finds a topic by typing and applies it", () => {
    renderBar();
    fireEvent.click(pillRow().getByRole("button", { name: "Topik" }));

    expect(openSectionNames()).toEqual(["Topik"]);
    fireEvent.change(sheet().getByRole("textbox", { name: "Cari topik" }), {
      target: { value: "deb" },
    });
    expect(
      sheet()
        .getAllByRole("checkbox")
        .map((option) => option.textContent),
    ).toEqual(["Debat"]);
    fireEvent.click(sheet().getByRole("checkbox", { name: "Debat" }));
    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledWith("/competitions?topic=debate");
  });

  it("opens the front menus from their left edge and Urutkan's from its right edge", () => {
    renderBar();

    const expectedAlign: Array<[string, string | undefined]> = [
      ["Status", undefined],
      ["Lokasi", undefined],
      ["Urutkan: Terbaru", "end"],
    ];
    for (const [name, align] of expectedAlign) {
      fireEvent.click(pillRow().getByRole("button", { name }));
      const popup = screen.getByRole("listbox", {}).closest("[data-align], .filter-dropdown-menu");
      expect(popup?.getAttribute("data-align") ?? undefined).toBe(align);
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    }
  });
});

describe("the Filter pill", () => {
  const WITH_THREE_FILTERS: CompetitionSearchParams = {
    topic: ["debate"],
    status: "open",
    teamMin: "2",
    sort: "deadline_asc",
  };

  it("shows no number while no filter is set, and a set sort is no filter", () => {
    renderBar({ sort: "deadline_asc" });

    expect(pillRow().getByRole("button", { name: "Filter" })).toBeTruthy();
    expect(phoneBar().getByRole("button", { name: "Filter" })).toBeTruthy();
    expect(document.querySelector(".filter-count-badge")).toBeNull();
  });

  it("counts every set filter except the sort, on the desktop row and on the phone bar", () => {
    renderBar(WITH_THREE_FILTERS);

    const desktopPill = pillRow().getByRole("button", { name: "Filter (3)" });
    const phonePill = phoneBar().getByRole("button", { name: "Filter (3)" });

    expect(desktopPill.querySelector(".filter-count-badge")?.textContent).toBe("3");
    expect(phonePill.querySelector(".filter-count-badge")?.textContent).toBe("3");
  });

  it("counts a fee, an audience and a location as one filter each", () => {
    renderBar({ feeMin: "25000", audience: "smp,mahasiswa", location: "hybrid" });

    expect(pillRow().getByRole("button", { name: "Filter (3)" })).toBeTruthy();
  });

  it("opens the panel on Topik when no filter is set", () => {
    renderBar();
    fireEvent.click(pillRow().getByRole("button", { name: "Filter" }));

    expect(openSectionNames()).toEqual(["Topik"]);
  });

  it("opens the panel on Topik when only the sort is set", () => {
    renderBar({ sort: "deadline_desc" });
    fireEvent.click(pillRow().getByRole("button", { name: "Filter" }));

    expect(openSectionNames()).toEqual(["Topik"]);
  });

  it.each<[CompetitionSearchParams, string]>([
    [{ status: "open", location: "online" }, "Lokasi"],
    [{ feeMax: "0", status: "open" }, "Biaya"],
    [{ audience: "smp", status: "closed" }, "Untuk"],
    [{ teamMax: "4", feeMax: "0" }, "Ukuran tim"],
    [{ topic: ["debate"], teamMax: "4" }, "Topik"],
    [{ status: "closing", sort: "deadline_asc" }, "Status"],
  ])(
    "opens the panel for %j on %s, the first section in panel order with a filter set",
    (params, name) => {
      renderBar(params);
      fireEvent.click(phoneBar().getByRole("button", { name: /^Filter/ }));

      expect(openSectionNames()).toHaveLength(1);
      expect(isSectionOpen(name)).toBe(true);
    },
  );

  it("does not pull focus into the Topik search field when it opens the panel", () => {
    renderBar();
    fireEvent.click(pillRow().getByRole("button", { name: "Filter" }));

    expect(document.activeElement).not.toBe(sheet().getByRole("textbox", { name: "Cari topik" }));
  });
});

describe("the trash button", () => {
  const EVERYTHING_SET: CompetitionSearchParams = {
    q: "lomba",
    topic: ["debate"],
    location: "online",
    teamMin: "2",
    feeMin: "25000",
    audience: "smp",
    status: "open",
    mode: "team",
    teamSize: "small",
    sort: "deadline_asc",
  };

  it("is not in the row while no filter is set", () => {
    renderBar({ q: "lomba", sort: "deadline_asc" });

    expect(pillRow().queryByRole("button", { name: "Hapus semua filter" })).toBeNull();
  });

  it("appears after Lokasi once a filter is set, as an icon with its name as the tooltip", () => {
    renderBar({ topic: ["debate"] });

    const trash = pillRow().getByRole("button", { name: "Hapus semua filter" });
    const lokasi = pillRow().getByRole("button", { name: "Lokasi" });

    expect(trash.textContent).toBe("");
    expect(trash.getAttribute("title") ?? trash.getAttribute("data-tooltip")).toBe(
      "Hapus semua filter",
    );
    expect(lokasi.compareDocumentPosition(trash) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("clears every filter and keeps the search term and the sort", () => {
    renderBar(EVERYTHING_SET);

    fireEvent.click(pillRow().getByRole("button", { name: "Hapus semua filter" }));

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith("/competitions?q=lomba&sort=deadline_asc");
  });

  it("clears an old mode and teamSize link too", () => {
    renderBar({ mode: "team", teamSize: "small", topic: ["debate"] });

    fireEvent.click(pillRow().getByRole("button", { name: "Hapus semua filter" }));

    expect(mockPush).toHaveBeenLastCalledWith("/competitions");
  });

  it("is not on the phone bar, which has the Filter count and the panel", () => {
    renderBar({ topic: ["debate"] });

    expect(phoneBar().queryByRole("button", { name: "Hapus semua filter" })).toBeNull();
  });
});

describe("the phone bar", () => {
  it("starts with Filter, then Urutkan, Topik, Dibuka and Online, and has no Gratis chip", () => {
    renderBar();

    const labels = phoneBar().getAllByRole("button").map(nameOrText);

    expect(labels).toEqual(["Filter", "Urutkan: Terbaru", "Topik", "Dibuka", "Online"]);
  });

  it("shows one removable chip per picked topic after Topik, in the sideways row", () => {
    renderBar({ topic: ["law", "debate"] });

    const row = document.querySelector<HTMLElement>(".filter-phone-row")!;
    const labels = within(row).getAllByRole("button").map(nameOrText);

    expect(labels).toEqual([
      "Urutkan: Terbaru",
      "Topik",
      "Hapus topik Hukum",
      "Hapus topik Debat",
      "Dibuka",
      "Online",
    ]);

    fireEvent.click(within(row).getByRole("button", { name: "Hapus topik Debat" }));
    expect(mockPush).toHaveBeenLastCalledWith("/competitions?topic=law");
  });

  it("fixes the Filter pill outside the sideways row and fills it, unlike the other chips", () => {
    renderBar();

    const bar = document.querySelector<HTMLElement>(".filter-phone")!;
    const row = bar.querySelector<HTMLElement>(".filter-phone-row")!;
    const filterPill = phoneBar().getByRole("button", { name: "Filter" });

    expect(filterPill.parentElement).toBe(bar);
    expect(filterPill.classList.contains("filter-phone-pill")).toBe(true);
    expect(row.contains(filterPill)).toBe(false);
    for (const chip of within(row).getAllByRole("button")) {
      expect(chip.classList.contains("filter-phone-pill")).toBe(false);
      expect(chip.parentElement).toBe(row);
    }
  });

  it("toggles the location to online with Online, which now means online only", () => {
    const first = renderBar();
    fireEvent.click(phoneBar().getByRole("button", { name: "Online" }));
    expect(mockPush).toHaveBeenLastCalledWith("/competitions?location=online");

    first.unmount();
    renderBar({ location: "online" });
    const pressed = phoneBar().getByRole("button", { name: "Online" });
    expect(pressed.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(pressed);
    expect(mockPush).toHaveBeenLastCalledWith("/competitions");
  });

  it("does not mark Online as chosen for a hybrid competition filter", () => {
    renderBar({ location: "hybrid" });

    expect(phoneBar().getByRole("button", { name: "Online" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("toggles the status to open with Dibuka", () => {
    const first = renderBar();
    fireEvent.click(phoneBar().getByRole("button", { name: "Dibuka" }));
    expect(mockPush).toHaveBeenLastCalledWith("/competitions?status=open");

    first.unmount();
    renderBar({ status: "open" });
    const pressed = phoneBar().getByRole("button", { name: "Dibuka" });
    expect(pressed.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(pressed);
    expect(mockPush).toHaveBeenLastCalledWith("/competitions");
  });

  it("opens the panel on the section of the chip pressed, with focus in it", () => {
    const first = renderBar();
    fireEvent.click(phoneBar().getByRole("button", { name: "Topik" }));
    expect(openSectionNames()).toEqual(["Topik"]);
    expect(document.activeElement).toBe(sheet().getByRole("textbox", { name: "Cari topik" }));
    fireEvent.click(sheet().getByRole("button", { name: "Tutup" }));
    first.unmount();

    renderBar({ sort: "deadline_asc" });
    fireEvent.click(phoneBar().getByRole("button", { name: "Urutkan: Deadline terdekat" }));
    expect(openSectionNames()).toEqual(["Urutkan · Deadline terdekat"]);
    expect(document.activeElement).toBe(sheet().getByRole("radio", { name: "Deadline terdekat" }));
  });
});

describe("the applied-filter chips", () => {
  it("are gone from the phone bar and from the desktop row, with their Hapus semua", () => {
    renderBar({ topic: ["debate"], status: "open", teamMin: "2", teamMax: "4", q: "x" });

    expect(screen.queryByRole("list", { name: "Filter yang dipakai" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Hapus filter / })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hapus semua" })).toBeNull();
    expect(document.querySelector(".filter-phone-applied")).toBeNull();
  });
});

describe("an old mode or teamSize link", () => {
  it("counts as the range it stands for, in the Filter pill and in the panel", () => {
    renderBar({ mode: "team" });

    expect(pillRow().getByRole("button", { name: "Filter (1)" })).toBeTruthy();
    expect(phoneBar().getByRole("button", { name: "Filter (1)" })).toBeTruthy();

    openSheet();
    expect(sectionHeader("Ukuran tim").textContent).toBe("Ukuran tim · 2 sampai 10+");
    expect(
      sheet().getByRole("slider", { name: "Ukuran tim minimum" }).getAttribute("aria-valuenow"),
    ).toBe("2");
    expect(
      sheet().getByRole("slider", { name: "Ukuran tim maksimum" }).getAttribute("aria-valuenow"),
    ).toBe("10");
  });

  it("shows no range for mode both", () => {
    renderBar({ mode: "both" });

    expect(pillRow().getByRole("button", { name: "Filter" })).toBeTruthy();
    expect(document.querySelector(".filter-count-badge")).toBeNull();
  });

  it.each([
    {
      change: "picking a topic in the panel the Topik pill opens",
      params: { mode: "team" },
      act: () => {
        fireEvent.click(pillRow().getByRole("button", { name: "Topik" }));
        fireEvent.click(sheet().getByRole("checkbox", { name: "Debat" }));
        fireEvent.click(sheetButton());
      },
      expected: "/competitions?teamMin=2&topic=debate",
    },
    {
      change: "pressing Dibuka",
      params: { mode: "individual", teamSize: "solo" },
      act: () => fireEvent.click(phoneBar().getByRole("button", { name: "Dibuka" })),
      expected: "/competitions?teamMax=1&status=open",
    },
    {
      change: "applying the panel",
      params: { mode: "team", teamSize: "large" },
      act: () => {
        openSheet("Status");
        fireEvent.click(sheet().getByRole("radio", { name: "Dibuka" }));
        fireEvent.click(sheetButton());
      },
      expected: "/competitions?teamMin=5&status=open",
    },
    {
      change: "applying a range in the panel",
      params: { mode: "team" },
      act: () => {
        openSheet("Ukuran tim");
        pressKey(sheet().getByRole("slider", { name: "Ukuran tim maksimum" }), "ArrowLeft");
        fireEvent.click(sheetButton());
      },
      expected: "/competitions?teamMin=2&teamMax=9",
    },
  ])(
    "leaves no mode or teamSize in the address after $change",
    ({ params, act: change, expected }) => {
      renderBar(params);

      change();

      expect(mockPush).toHaveBeenCalledTimes(1);
      expect(mockPush).toHaveBeenCalledWith(expected);
      const pushed = String(mockPush.mock.calls[0]![0]);
      expect(pushed).not.toMatch(/mode=|teamSize=/);
    },
  );

  it("clears mode and teamSize with the trash button in the panel", () => {
    renderBar({ mode: "team", teamSize: "small" });
    openSheet();

    fireEvent.click(sheet().getByRole("button", { name: "Hapus semua filter" }));
    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledWith("/competitions");
  });

  it("rewrites a reversed range as the range the slider shows", () => {
    renderBar({ teamMin: "7", teamMax: "3" });

    openSheet();
    expect(sectionHeader("Ukuran tim").textContent).toBe("Ukuran tim · 3 sampai 3");
    fireEvent.click(sheet().getByRole("button", { name: "Tutup" }));
    fireEvent.click(phoneBar().getByRole("button", { name: "Dibuka" }));

    expect(mockPush).toHaveBeenCalledWith("/competitions?teamMin=3&teamMax=3&status=open");
  });
});

describe("the filter panel", () => {
  it("opens full height as a drawer with a title, a close button, the trash button and seven sections", () => {
    renderBar();
    openSheet();

    const dialog = screen.getByRole("dialog", { name: "Filter" });
    expect(dialog.getAttribute("data-height")).toBe("full");
    expect(dialog.getAttribute("data-side")).toBe("end");
    expect(sheet().getByRole("heading", { name: "Filter" })).toBeTruthy();
    expect(sheet().getByRole("button", { name: "Tutup" })).toBeTruthy();
    expect(sheet().getByRole("button", { name: "Hapus semua filter" })).toBeTruthy();
    expect(sheet().queryByRole("button", { name: "Reset" })).toBeNull();
    for (const section of SECTION_NAMES) {
      expect(sheet().getByRole("heading", { name: section })).toBeTruthy();
    }
    expect(sheet().getByRole("textbox", { name: "Cari topik" })).toBeTruthy();
  });

  it("puts the Biaya section after Untuk and before Status", () => {
    renderBar();
    openSheet();

    const headings = sheet()
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);

    expect(headings).toEqual(SECTION_NAMES);
  });

  it("opens one section and collapses the rest", () => {
    renderBar();
    openSheet();

    expect(openSectionNames()).toEqual(["Topik"]);
    for (const section of SECTION_NAMES.slice(1)) {
      expect(isSectionOpen(section)).toBe(false);
    }
    expect(sheet().queryByRole("slider", { name: "Ukuran tim minimum" })).toBeNull();
    expect(sheet().queryByRole("radio", { name: "Dibuka" })).toBeNull();
  });

  it("closes the open section when another one is opened, so only one is ever open", () => {
    renderBar();
    openSheet();

    fireEvent.click(sectionHeader("Ukuran tim"));
    expect(openSectionNames()).toEqual(["Ukuran tim"]);
    expect(sheet().getByRole("slider", { name: "Ukuran tim minimum" })).toBeTruthy();
    expect(sheet().queryByRole("textbox", { name: "Cari topik" })).toBeNull();

    fireEvent.click(sectionHeader("Status"));
    expect(openSectionNames()).toEqual(["Status"]);
    expect(sheet().queryByRole("slider", { name: "Ukuran tim minimum" })).toBeNull();
  });

  it("collapses the open section when its own header is pressed, leaving none open", () => {
    renderBar();
    openSheet();

    fireEvent.click(sectionHeader("Topik"));

    expect(openSectionNames()).toEqual([]);
  });

  it("links each header to its section with aria-expanded and aria-controls", () => {
    renderBar();
    openSheet();

    const header = sectionHeader("Lokasi");
    const panelId = header.getAttribute("aria-controls")!;

    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById(panelId)?.hasAttribute("hidden")).toBe(true);

    fireEvent.click(header);

    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(panelId)?.hasAttribute("hidden")).toBe(false);
  });

  it("shows the current value after the name of a section, and only the name when nothing is set", () => {
    renderBar({
      topic: ["debate", "law"],
      teamMin: "2",
      teamMax: "5",
      location: "hybrid",
      audience: "smp,mahasiswa",
      feeMax: "0",
      status: "closing",
      sort: "deadline_asc",
    });
    openSheet();

    const headings = sheet()
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);

    expect(headings).toEqual([
      "Topik · Debat, Hukum",
      "Ukuran tim · 2 sampai 5",
      "Lokasi · Hybrid",
      "Untuk · Mahasiswa, SMP",
      "Biaya · Gratis",
      "Status · Segera ditutup",
      "Urutkan · Deadline terdekat",
    ]);
  });

  it("words the fee in its header like the slider does", () => {
    renderBar({ feeMin: "25000", feeMax: "100000" });
    openSheet();

    expect(sectionHeader("Biaya").textContent).toBe(
      `Biaya · ${rupiah("25.000")} sampai ${rupiah("100.000")}`,
    );
  });

  it("words a range that starts at Gratis in its header", () => {
    renderBar({ feeMax: "100000" });
    openSheet();

    expect(sectionHeader("Biaya").textContent).toBe(`Biaya · Gratis sampai ${rupiah("100.000")}`);
  });

  it("follows the choices made in the panel, before they are applied", () => {
    renderBar();
    openSheet("Lokasi");

    fireEvent.click(sheet().getByRole("radio", { name: "Offline" }));

    expect(sectionHeader("Lokasi").textContent).toBe("Lokasi · Offline");
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("reads Individu in place of 1 in the team words, in the header and under the slider", () => {
    renderBar();
    openSheet("Ukuran tim");

    pressKey(sheet().getByRole("slider", { name: "Ukuran tim maksimum" }), "ArrowLeft", 5);

    expect(sectionHeader("Ukuran tim").textContent).toBe("Ukuran tim · Individu sampai 5");
    expect(sheet().getByText("Individu sampai 5")).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("reads Individu for both handles on 1, and keeps 2 sampai 5 as it was", () => {
    renderBar();
    openSheet("Ukuran tim");

    pressKey(sheet().getByRole("slider", { name: "Ukuran tim maksimum" }), "Home");
    expect(sheet().getByText("Individu")).toBeTruthy();
    expect(sectionHeader("Ukuran tim").textContent).toBe("Ukuran tim · Individu");

    pressKey(sheet().getByRole("slider", { name: "Ukuran tim maksimum" }), "ArrowRight", 4);
    pressKey(sheet().getByRole("slider", { name: "Ukuran tim minimum" }), "ArrowRight");
    expect(sectionHeader("Ukuran tim").textContent).toBe("Ukuran tim · 2 sampai 5");
  });

  it("reads the track's start as Individu and the top as 10+", () => {
    renderBar();
    openSheet("Ukuran tim");

    expect(
      sheet().getByRole("slider", { name: "Ukuran tim minimum" }).getAttribute("aria-valuetext"),
    ).toBe("Individu");
    expect(sheet().getByText("Individu sampai 10+")).toBeTruthy();
  });

  it("names the audience level Umum without a note, ticked and fixed", () => {
    renderBar();
    openSheet("Untuk");

    const umum = sheet().getByRole("checkbox", { name: "Umum" }) as HTMLInputElement;
    expect(umum.checked).toBe(true);
    expect(umum.disabled).toBe(true);
    expect(sheet().queryByText(/selalu termasuk/)).toBeNull();
  });

  it("offers Online, Offline and Hybrid as three separate choices", () => {
    renderBar();
    openSheet("Lokasi");

    const choices = within(sheet().getByRole("radiogroup", { name: "Lokasi" }))
      .getAllByRole("radio")
      .map((radio) => radio.textContent);

    expect(choices).toEqual(["Semua lokasi", "Online", "Offline", "Hybrid"]);
  });

  it("applies a fee range from the panel with Terapkan", () => {
    renderBar();
    openSheet("Biaya");

    pressKey(sheet().getByRole("slider", { name: "Biaya minimum" }), "ArrowRight", 2);
    pressKey(sheet().getByRole("slider", { name: "Biaya maksimum" }), "ArrowLeft", 5);
    expect(sliderSummaryIn("Filter")).toBe(`${rupiah("50.000")} sampai ${rupiah("125.000")}`);
    expect(mockPush).not.toHaveBeenCalled();
    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledWith("/competitions?feeMin=50000&feeMax=125000");
  });

  it("offers one slider in Biaya from Gratis to Rp 250.000+, and no Gratis or Berbayar buttons", () => {
    renderBar();
    openSheet("Biaya");

    expect(sheet().queryByRole("button", { name: "Gratis" })).toBeNull();
    expect(sheet().queryByRole("button", { name: "Berbayar" })).toBeNull();
    expect(sheet().getByRole("group", { name: "Biaya" })).toBeTruthy();
    expect(sliderSummaryIn("Filter")).toBe(`Gratis sampai ${rupiah("250.000")}+`);
    expect(
      sheet().getByRole("slider", { name: "Biaya minimum" }).getAttribute("aria-valuetext"),
    ).toBe("Gratis");
    expect(
      sheet().getByRole("slider", { name: "Biaya maksimum" }).getAttribute("aria-valuetext"),
    ).toBe(`${rupiah("250.000")} atau lebih`);
  });

  it("lets the max handle go down to Gratis, and applies both handles on Gratis as feeMax=0", () => {
    renderBar();
    openSheet("Biaya");

    pressKey(sheet().getByRole("slider", { name: "Biaya maksimum" }), "Home");

    expect(
      sheet().getByRole("slider", { name: "Biaya maksimum" }).getAttribute("aria-valuenow"),
    ).toBe("0");
    expect(sliderSummaryIn("Filter")).toBe("Gratis");
    expect(sectionHeader("Biaya").textContent).toBe("Biaya · Gratis");
    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledWith("/competitions?feeMax=0");
  });

  it("writes neither fee parameter when the handles are put back on the whole track", () => {
    renderBar({ feeMin: "25000", feeMax: "100000", q: "lomba" });
    openSheet("Biaya");

    pressKey(sheet().getByRole("slider", { name: "Biaya minimum" }), "Home");
    pressKey(sheet().getByRole("slider", { name: "Biaya maksimum" }), "End");
    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledWith("/competitions?q=lomba");
  });

  it("starts the Biaya section from the address, and the trash button takes the fee off", () => {
    renderBar({ feeMin: "25000", feeMax: "100000" });
    openSheet();

    expect(
      sheet().getByRole("slider", { name: "Biaya minimum" }).getAttribute("aria-valuenow"),
    ).toBe("25000");
    expect(
      sheet().getByRole("slider", { name: "Biaya maksimum" }).getAttribute("aria-valuenow"),
    ).toBe("100000");

    fireEvent.click(sheet().getByRole("button", { name: "Hapus semua filter" }));
    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledWith("/competitions");
  });

  it("applies a location and ticked audience levels together with Terapkan", () => {
    renderBar();
    openSheet("Lokasi");

    fireEvent.click(sheet().getByRole("radio", { name: "Offline" }));
    expandSection("Untuk");
    fireEvent.click(sheet().getByRole("checkbox", { name: "SD" }));
    fireEvent.click(sheet().getByRole("checkbox", { name: "Mahasiswa" }));
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledWith("/competitions?location=offline&audience=mahasiswa%2Csd");
  });

  it("starts from the location and audience in the address, with Umum ticked and fixed", () => {
    renderBar({ location: "hybrid", audience: "smp" });
    openSheet("Lokasi");

    expect(sheet().getByRole("radio", { name: "Hybrid" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expandSection("Untuk");
    expect((sheet().getByRole("checkbox", { name: "SMP" }) as HTMLInputElement).checked).toBe(true);
    const umum = sheet().getByRole("checkbox", { name: "Umum" }) as HTMLInputElement;
    expect(umum.checked).toBe(true);
    expect(umum.disabled).toBe(true);
  });

  it("does not change the address until Terapkan is pressed", () => {
    renderBar();
    openSheet("Ukuran tim");

    pressKey(sheet().getByRole("slider", { name: "Ukuran tim minimum" }), "ArrowRight");
    expandSection("Status");
    fireEvent.click(sheet().getByRole("radio", { name: "Dibuka" }));
    expandSection("Topik");
    fireEvent.click(sheet().getByRole("checkbox", { name: "Debat" }));
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith("/competitions?teamMin=2&topic=debate&status=open");
    expect(screen.queryByRole("dialog", { name: "Filter" })).toBeNull();
  });

  it("throws the changes away when closed or dismissed", () => {
    renderBar();
    openSheet("Status");
    fireEvent.click(sheet().getByRole("radio", { name: "Dibuka" }));

    fireEvent.click(sheet().getByRole("button", { name: "Tutup" }));
    expect(screen.queryByRole("dialog", { name: "Filter" })).toBeNull();

    openSheet("Status");
    fireEvent.click(sheet().getByRole("radio", { name: "Dibuka" }));
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(screen.queryByRole("dialog", { name: "Filter" })).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("closes when a tap lands on the screen beside the drawer", () => {
    renderBar();
    openSheet();

    fireEvent.click(screen.getByRole("dialog", { name: "Filter" }).parentElement!);

    expect(screen.queryByRole("dialog", { name: "Filter" })).toBeNull();
  });

  it("starts from the filters already in the address", () => {
    renderBar({ topic: ["debate"], status: "closing", teamMin: "3", teamMax: "6" });
    openSheet();

    expect(sheet().getByRole("checkbox", { name: "Debat" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expandSection("Ukuran tim");
    expect(
      sheet().getByRole("slider", { name: "Ukuran tim minimum" }).getAttribute("aria-valuenow"),
    ).toBe("3");
    expect(
      sheet().getByRole("slider", { name: "Ukuran tim maksimum" }).getAttribute("aria-valuenow"),
    ).toBe("6");
    expandSection("Status");
    expect(
      sheet().getByRole("radio", { name: "Segera ditutup" }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("clears every filter with the trash button, keeps the sort, and still waits for Terapkan", () => {
    renderBar({ topic: ["debate"], status: "open", teamMin: "3", sort: "deadline_asc" });
    openSheet();

    fireEvent.click(sheet().getByRole("button", { name: "Hapus semua filter" }));
    expect(mockPush).not.toHaveBeenCalled();
    expect(sectionHeader("Topik").textContent).toBe("Topik");
    expect(sectionHeader("Urutkan").textContent).toBe("Urutkan · Deadline terdekat");
    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledWith("/competitions?sort=deadline_asc");
  });

  it("finds a topic by typing in the panel", () => {
    renderBar();
    openSheet();

    fireEvent.change(sheet().getByRole("textbox", { name: "Cari topik" }), {
      target: { value: "deb" },
    });
    expect(
      sheet()
        .getAllByRole("checkbox")
        .filter((checkbox) => checkbox.closest("[aria-label='Topik']"))
        .map((checkbox) => checkbox.textContent),
    ).toEqual(["Debat"]);

    fireEvent.change(sheet().getByRole("textbox", { name: "Cari topik" }), {
      target: { value: "zzz" },
    });
    expect(sheet().getByText("Topik tidak ditemukan")).toBeTruthy();
  });

  it("lets several topics be ticked, in the order ticked, and writes them in that order", () => {
    renderBar();
    openSheet();

    fireEvent.click(sheet().getByRole("checkbox", { name: "Hukum" }));
    fireEvent.click(sheet().getByRole("checkbox", { name: "Debat" }));
    expect(sheet().getByRole("checkbox", { name: "Hukum" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(sectionHeader("Topik").textContent).toBe("Topik · Hukum, Debat");

    fireEvent.click(sheet().getByRole("checkbox", { name: "Hukum" }));
    expect(sectionHeader("Topik").textContent).toBe("Topik · Debat");
    fireEvent.click(sheet().getByRole("checkbox", { name: "Hukum" }));
    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledWith("/competitions?topic=debate&topic=law");
  });

  it("keeps what was typed in a section that is collapsed and opened again", () => {
    renderBar();
    openSheet();

    fireEvent.change(sheet().getByRole("textbox", { name: "Cari topik" }), {
      target: { value: "deb" },
    });
    fireEvent.click(sectionHeader("Status"));
    fireEvent.click(sectionHeader("Topik"));

    expect((sheet().getByRole("textbox", { name: "Cari topik" }) as HTMLInputElement).value).toBe(
      "deb",
    );
  });
});

describe("applying the panel", () => {
  it("labels the apply button Terapkan and shows no result count", () => {
    renderBar();
    openSheet();

    expect(sheetButton().textContent).toBe("Terapkan");
    expect(sheet().queryByRole("button", { name: /^Tampilkan/ })).toBeNull();
    expect(sheetButton().hasAttribute("aria-busy")).toBe(false);
  });

  it("closes the panel and writes the address in one press", () => {
    renderBar({ q: "lomba" });
    openSheet("Topik");

    fireEvent.click(sheet().getByRole("checkbox", { name: "Debat" }));
    expandSection("Lokasi");
    fireEvent.click(sheet().getByRole("radio", { name: "Online" }));
    expect(mockPush).not.toHaveBeenCalled();
    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith("/competitions?q=lomba&topic=debate&location=online");
    expect(screen.queryByRole("dialog", { name: "Filter" })).toBeNull();
  });

  it("makes no request to the competitions route while the panel is open and being changed", async () => {
    vi.useFakeTimers();
    renderBar();
    openSheet("Ukuran tim");

    pressKey(sheet().getByRole("slider", { name: "Ukuran tim minimum" }), "ArrowRight");
    expandSection("Lokasi");
    fireEvent.click(sheet().getByRole("radio", { name: "Online" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(mockFetch).not.toHaveBeenCalled();
    expect(sheetButton().textContent).toBe("Terapkan");
  });

  it("makes no request when the panel applies either", async () => {
    vi.useFakeTimers();
    renderBar();
    openSheet("Status");

    fireEvent.click(sheet().getByRole("radio", { name: "Dibuka" }));
    fireEvent.click(sheetButton());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("writes the address it was opened from when nothing was changed", () => {
    renderBar({ q: "lomba", topic: ["debate"] });
    openSheet();

    fireEvent.click(sheetButton());

    expect(mockPush).toHaveBeenCalledWith("/competitions?q=lomba&topic=debate");
  });

  it("shows the loading on the page behind the closed panel while the navigation runs", () => {
    mockPush.mockReturnValueOnce(new Promise(() => {}));
    renderBar();
    openSheet("Status");

    fireEvent.click(sheet().getByRole("radio", { name: "Dibuka" }));
    fireEvent.click(sheetButton());

    const phoneBarElement = document.querySelector<HTMLElement>(".filter-phone")!;
    const phoneSpinner = phoneBarElement.querySelector(":scope > .spinner");
    const desktopRow = document.querySelector<HTMLElement>(".filter-toolbar-filters")!;

    expect(screen.queryByRole("dialog", { name: "Filter" })).toBeNull();
    expect(phoneSpinner).not.toBeNull();
    expect(phoneSpinner?.parentElement?.classList.contains("filter-phone")).toBe(true);
    expect(phoneBarElement.querySelector(".filter-phone-row .spinner")).toBeNull();
    expect(phoneBarElement.getAttribute("aria-busy")).toBe("true");
    expect(desktopRow.getAttribute("aria-busy")).toBe("true");
    expect(document.querySelector(".filter-result-spinner")).not.toBeNull();
  });

  it("keeps the trash button in the panel clearing the copy without applying", () => {
    renderBar({ topic: ["debate"] });
    openSheet();

    fireEvent.click(sheet().getByRole("button", { name: "Hapus semua filter" }));

    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Filter" })).toBeTruthy();
  });
});

describe("the Urutkan icon button", () => {
  it("is named and given its tooltip from the sort in force, on the desktop row", () => {
    renderBar();

    const sortButton = pillRow().getByRole("button", { name: "Urutkan: Terbaru" });

    expect(sortButton.textContent).toBe("");
    expect(sortButton.getAttribute("data-tooltip")).toBe("Urutkan: Terbaru");
    expect(sortButton.querySelector("svg")).not.toBeNull();
    expect(sortButton.hasAttribute("data-active")).toBe(false);
  });

  it("is named from the sort in force, on the phone bar", () => {
    renderBar();

    const sortButton = phoneBar().getByRole("button", { name: "Urutkan: Terbaru" });

    expect(sortButton.textContent).toBe("");
    expect(sortButton.hasAttribute("data-active")).toBe(false);
  });

  it.each([
    ["deadline_asc", "Urutkan: Deadline terdekat"],
    ["deadline_desc", "Urutkan: Deadline terjauh"],
  ])("follows a sort of %s in its name and shows the selected state", (sort, name) => {
    renderBar({ sort });

    const desktop = pillRow().getByRole("button", { name });
    const phone = phoneBar().getByRole("button", { name });

    expect(desktop.getAttribute("data-tooltip")).toBe(name);
    expect(desktop.getAttribute("data-active")).toBe("true");
    expect(phone.getAttribute("data-tooltip")).toBe(name);
    expect(phone.getAttribute("data-active")).toBe("true");
  });

  it("reads a sort the list does not know as the default", () => {
    renderBar({ sort: "unknown" });

    expect(pillRow().getByRole("button", { name: "Urutkan: Terbaru" })).toBeTruthy();
    expect(
      phoneBar().getByRole("button", { name: "Urutkan: Terbaru" }).hasAttribute("data-active"),
    ).toBe(false);
  });

  it("shows no raw value in the panel's Urutkan header for a sort the list does not know", () => {
    renderBar({ sort: "unknown" });
    openSheet();

    expect(sectionHeader("Urutkan").textContent).toBe("Urutkan");
  });

  it("opens the sort menu on desktop and the panel at Urutkan on the phone bar", () => {
    renderBar();

    fireEvent.click(pillRow().getByRole("button", { name: "Urutkan: Terbaru" }));
    expect(screen.getByRole("listbox", { name: "Urutkan" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });

    fireEvent.click(phoneBar().getByRole("button", { name: "Urutkan: Terbaru" }));
    expect(openSectionNames()).toEqual(["Urutkan"]);
  });
});

describe("the filled Filter pill", () => {
  it("is the first control of the desktop row and carries the pill class that fills it", () => {
    renderBar();

    const row = document.querySelector<HTMLElement>(".filter-toolbar-filters")!;
    const filterPill = pillRow().getByRole("button", { name: "Filter" });

    expect(row.firstElementChild).toBe(filterPill);
    expect(filterPill.classList.contains("filter-toolbar-pill")).toBe(true);
  });
});

describe("the filters in English", () => {
  const renderEnglishBar = (params: CompetitionSearchParams = {}) =>
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <CompetitionFilterBar params={params} resultCount={<h2>40 competitions found</h2>} />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

  it("names the filter group", () => {
    renderEnglishBar();

    const group = screen.getByLabelText("Competition filters");

    expect(group.className).toBe("filter-toolbar-filters");
  });

  it("offers Closing soon among the statuses", () => {
    renderEnglishBar();
    fireEvent.click(pillRow().getByRole("button", { name: "Status" }));

    expect(screen.getByRole("option", { name: "Closing soon" })).toBeTruthy();
  });

  it("applies a filter at the English address of the listing it was handed", () => {
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <CompetitionFilterBar
            params={{}}
            listing={{ path: "/en/competitions" }}
            resultCount={<h2>40 competitions found</h2>}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    fireEvent.click(pillRow().getByRole("button", { name: "Status" }));

    fireEvent.click(screen.getByRole("option", { name: "Closing soon" }));

    expect(mockPush).toHaveBeenLastCalledWith("/en/competitions?status=closing");
  });

  it("offers Nearest deadline among the sorts", () => {
    renderEnglishBar();
    fireEvent.click(pillRow().getByRole("button", { name: "Sort: Newest" }));

    expect(screen.getByRole("option", { name: "Nearest deadline" })).toBeTruthy();
  });

  it("names the chip button of a picked topic", () => {
    renderEnglishBar({ topic: ["essay"] });

    const chips = within(document.querySelector<HTMLElement>(".filter-active-chips")!);

    expect(chips.getByRole("button", { name: "Remove topic Essay" })).toBeTruthy();
  });

  it("words a team range from 1 to 5 in the panel", () => {
    renderEnglishBar({ teamMax: "5" });
    openSheet("Team size");

    expect(sheet().getByText("Individual to 5")).toBeTruthy();
  });
});
