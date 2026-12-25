// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { RegistrationTable, type DashboardRegistrationRow } from "./registration-table";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/candidate-dashboard",
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = "2026-12-08T03:00:00.000Z";

const rowFixture = (overrides: Partial<DashboardRegistrationRow>): DashboardRegistrationRow => ({
  id: "reg",
  kind: "individual",
  competitionTitle: "Lomba",
  subtitle: null,
  teamRole: null,
  cancelled: false,
  nextDate: "2026-12-15T03:00:00.000Z",
  nextDateKind: "registration_closes",
  openHref: "/candidate-dashboard/registrations/reg",
  submissionHref: "/candidate-dashboard/registrations/reg?tab=karya",
  submissionOpen: false,
  logoUrl: null,
  activity: null,
  isNew: false,
  ...overrides,
});

const renderTable = (rows: DashboardRegistrationRow[]) =>
  render(<RegistrationTable rows={rows} nowIso={NOW} />);

const titlesInOrder = (): string[] =>
  Array.from(document.querySelectorAll(".registration-table-title")).map(
    (title) => title.textContent ?? "",
  );

describe("the registrations table", () => {
  it("orders by the nearest date first, puts a row with no date last and flips on the header", () => {
    renderTable([
      rowFixture({ id: "a", competitionTitle: "Jauh", nextDate: "2027-02-10T03:00:00.000Z" }),
      rowFixture({ id: "b", competitionTitle: "Tanpa tanggal", nextDate: null }),
      rowFixture({ id: "c", competitionTitle: "Dekat", nextDate: "2026-12-15T03:00:00.000Z" }),
    ]);

    expect(titlesInOrder()).toEqual(["Dekat", "Jauh", "Tanpa tanggal"]);

    fireEvent.click(screen.getByRole("button", { name: "Berikutnya" }));

    expect(titlesInOrder()).toEqual(["Jauh", "Dekat", "Tanpa tanggal"]);
  });

  it("shows the cancelled registrations only after the toggle, with Lihat karya", () => {
    renderTable([
      rowFixture({ id: "a", competitionTitle: "Aktif" }),
      rowFixture({ id: "b", competitionTitle: "Batal", cancelled: true, submissionOpen: false }),
    ]);

    expect(screen.queryByText("Batal")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Tampilkan 1 pendaftaran yang dibatalkan" }),
    );

    const cancelledRow = screen.getByText("Batal").closest("tr") as HTMLElement;
    expect(within(cancelledRow).getByText("Dibatalkan")).toBeTruthy();
    expect(within(cancelledRow).getByText("Lihat karya")).toBeTruthy();
  });

  it("filters by kind before paging and counts every registration of each kind", () => {
    renderTable([
      rowFixture({ id: "a", competitionTitle: "Sendiri" }),
      rowFixture({ id: "b", competitionTitle: "Bersama", kind: "team", teamRole: "Kapten" }),
    ]);

    expect(screen.getByRole("button", { name: "Semua 2" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Tim 1" }));

    expect(titlesInOrder()).toEqual(["Bersama"]);
  });

  const mixedCancelledRows = () => [
    rowFixture({ id: "a", competitionTitle: "Individu aktif" }),
    rowFixture({ id: "b", competitionTitle: "Individu batal", cancelled: true }),
    rowFixture({ id: "c", competitionTitle: "Tim aktif", kind: "team", teamRole: "Kapten" }),
    rowFixture({
      id: "d",
      competitionTitle: "Tim batal",
      kind: "team",
      teamRole: "Anggota",
      cancelled: true,
    }),
  ];

  it("counts only the rows the table shows while cancelled rows are hidden", () => {
    renderTable(mixedCancelledRows());

    expect(screen.getByRole("button", { name: "Semua 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Individu 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tim 1" })).toBeTruthy();
    expect(screen.getByText(/dari 2$/)).toBeTruthy();
  });

  it("counts the cancelled rows once they are shown", () => {
    renderTable(mixedCancelledRows());

    fireEvent.click(
      screen.getByRole("button", { name: "Tampilkan 2 pendaftaran yang dibatalkan" }),
    );

    expect(screen.getByRole("button", { name: "Semua 4" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Individu 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tim 2" })).toBeTruthy();
    expect(screen.getByText(/dari 4$/)).toBeTruthy();
  });

  it("pages ten rows at a time and says which rows show", () => {
    const rows = Array.from({ length: 12 }, (_, index) =>
      rowFixture({
        id: `r${index}`,
        competitionTitle: `Lomba ${String(index).padStart(2, "0")}`,
        nextDate: new Date(Date.parse(NOW) + (index + 1) * 86_400_000).toISOString(),
      }),
    );
    renderTable(rows);

    expect(titlesInOrder()).toHaveLength(10);
    expect(screen.getByText("1–10 dari 12")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Selanjutnya" }));

    expect(titlesInOrder()).toEqual(["Lomba 10", "Lomba 11"]);
    expect(screen.getByText("11–12 dari 12")).toBeTruthy();
  });
});

describe("the date column of the registrations table", () => {
  const rowTextOf = (title: string): string =>
    (screen.getByText(title).closest("tr") as HTMLElement).textContent ?? "";

  const DATE_NAMES = ["Pendaftaran ditutup", "Acara dimulai", "Acara berakhir"];

  it("names the next date under it", () => {
    renderTable([
      rowFixture({ id: "a", competitionTitle: "Tutup", nextDateKind: "registration_closes" }),
      rowFixture({ id: "b", competitionTitle: "Mulai", nextDateKind: "event_starts" }),
      rowFixture({ id: "c", competitionTitle: "Selesai", nextDateKind: "event_ends" }),
    ]);

    const namesIn = (title: string) => DATE_NAMES.filter((name) => rowTextOf(title).includes(name));

    expect(namesIn("Tutup")).toEqual(["Pendaftaran ditutup"]);
    expect(namesIn("Mulai")).toEqual(["Acara dimulai"]);
    expect(namesIn("Selesai")).toEqual(["Acara berakhir"]);
  });

  it("keeps the text for a row with no date ahead", () => {
    renderTable([
      rowFixture({ id: "a", competitionTitle: "Lewat", nextDate: null, nextDateKind: null }),
    ]);

    const text = rowTextOf("Lewat");

    expect(text).toContain("Tanpa tenggat aktif");
    expect(DATE_NAMES.filter((name) => text.includes(name))).toEqual([]);
  });

  it("has no column named Tanggal", () => {
    renderTable([rowFixture({ id: "a" })]);

    const headerRow = document.querySelector("thead tr") as HTMLElement;

    expect(headerRow.textContent).toContain("Berikutnya");
    expect(headerRow.textContent).not.toContain("Tanggal");
  });
});

describe("the news of a registration", () => {
  it("puts rows with news first, marks them Baru and counts them beside the heading", () => {
    const { container } = renderTable([
      rowFixture({ id: "near", competitionTitle: "Dekat", nextDate: "2026-12-10T03:00:00.000Z" }),
      rowFixture({
        id: "news",
        competitionTitle: "Berita",
        nextDate: "2026-12-30T03:00:00.000Z",
        isNew: true,
        activity: { label: "Permintaan dokumen", at: "2026-12-08T02:00:00.000Z" },
      }),
    ]);

    expect(titlesInOrder()).toEqual(["Berita", "Dekat"]);
    expect(screen.getByText("1 pembaruan")).toBeTruthy();
    const newsRow = container.querySelector("tr[data-highlighted='true']");
    expect(newsRow?.textContent).toContain("Permintaan dokumen");
    expect(newsRow?.querySelector(".registration-table-new")?.textContent).toBe("Baru");
    expect(container.querySelectorAll("tr[data-highlighted='true']")).toHaveLength(1);
  });

  it("counts a cancelled row's news only while the cancelled rows are shown", () => {
    renderTable([
      rowFixture({ id: "news", competitionTitle: "Berita", isNew: true }),
      rowFixture({ id: "gone", competitionTitle: "Batal", cancelled: true, isNew: true }),
    ]);

    expect(screen.getByText("1 pembaruan")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: /Tampilkan 1 pendaftaran yang dibatalkan/ }),
    );
    expect(screen.getByText("2 pembaruan")).toBeTruthy();
  });

  it("shows no count when nothing is new", () => {
    renderTable([rowFixture({ id: "a" })]);

    expect(screen.queryByText(/pembaruan/)).toBeNull();
  });
});

describe("the activity cell of the registrations table", () => {
  it("carries data-empty when the registration has no activity", () => {
    renderTable([rowFixture({ activity: null })]);

    const cell = document.querySelector('td[data-label="Aktivitas terkini"]');
    expect(cell?.getAttribute("data-empty")).toBe("true");
  });
});

describe("the registration card on a phone", () => {
  const rowOf = (title: string): HTMLElement =>
    screen.getByText(title).closest("tr") as HTMLElement;

  it("opens the registration from the whole card", () => {
    renderTable([rowFixture({ id: "a", competitionTitle: "Lomba satu" })]);

    const row = rowOf("Lomba satu");
    const openLinks = within(row)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("href") === "/candidate-dashboard/registrations/reg");
    expect(openLinks).toHaveLength(1);
    const [openLink] = openLinks as [HTMLElement];
    expect(openLink.getAttribute("aria-label")).toBe("Buka Lomba satu");
    expect(openLink.closest("td")?.getAttribute("data-label")).toBe("Buka");
  });

  it("keeps the submission link separate from the card link", () => {
    renderTable([rowFixture({ id: "a", competitionTitle: "Lomba satu", submissionOpen: true })]);

    const row = rowOf("Lomba satu");
    const submissionLink = within(row).getByRole("link", { name: "Kirim karya" });
    const openLink = within(row).getByRole("link", { name: "Buka Lomba satu" });
    expect(submissionLink.getAttribute("href")).toBe(
      "/candidate-dashboard/registrations/reg?tab=karya",
    );
    expect(submissionLink.closest("td")?.getAttribute("data-label")).toBe("Karya");
    expect(submissionLink.closest("td")).not.toBe(openLink.closest("td"));
  });

  it("names the cancelled toggle in full for screen readers", () => {
    renderTable([
      rowFixture({ id: "a", competitionTitle: "Aktif" }),
      rowFixture({ id: "b", competitionTitle: "Batal", cancelled: true }),
    ]);

    const toggle = screen.getByRole("button", { name: "Tampilkan 1 pendaftaran yang dibatalkan" });
    expect(toggle.textContent).toBe("Dibatalkan (1)");

    fireEvent.click(toggle);

    const openToggle = screen.getByRole("button", {
      name: "Sembunyikan 1 pendaftaran yang dibatalkan",
    });
    expect(openToggle.textContent).toBe("Dibatalkan (1)");
    const historyLink = screen.getByRole("link", { name: "Lihat riwayat lomba" });
    expect(historyLink.textContent).toBe("Riwayat");
  });

  it("puts the chevron of the cancelled toggle after its words", () => {
    renderTable([
      rowFixture({ id: "a", competitionTitle: "Aktif" }),
      rowFixture({ id: "b", competitionTitle: "Batal", cancelled: true }),
    ]);

    const toggle = screen.getByRole("button", { name: "Tampilkan 1 pendaftaran yang dibatalkan" });

    expect(toggle.firstElementChild?.tagName).toBe("SPAN");
    expect(toggle.lastElementChild?.classList.contains("ui-table-chevron")).toBe(true);
  });

  it("shows each fact of the date cell with its own label", () => {
    renderTable([
      rowFixture({
        id: "a",
        competitionTitle: "Selesai",
        nextDate: "2026-12-15T03:00:00.000Z",
        nextDateKind: "event_ends",
      }),
    ]);

    const facts = Array.from(
      rowOf("Selesai").querySelectorAll<HTMLElement>(
        'td[data-label="Berikutnya"] .registration-table-fact',
      ),
    );
    expect(facts).toHaveLength(2);
    const labelsAndValues = facts.map((fact) => [
      fact.querySelector(".registration-table-fact-label")?.textContent,
      fact.textContent?.replace(
        fact.querySelector(".registration-table-fact-label")?.textContent ?? "",
        "",
      ),
    ]);
    expect(labelsAndValues[0]?.[0]).toBe("Acara berakhir: ");
    expect(labelsAndValues[0]?.[1]).toContain("2026");
    expect(labelsAndValues[1]?.[0]).toBe("Berikutnya: ");
    expect(labelsAndValues[1]?.[1]).toBe("H-7");
  });
});

describe("the paging of the registrations table with no registration", () => {
  it("shows no paging when there is no registration", () => {
    renderTable([]);

    expect(screen.queryByLabelText("Baris per halaman")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Halaman pendaftaran" })).toBeNull();
  });
});

describe("the registrations table in English", () => {
  const renderInEnglish = (rows: DashboardRegistrationRow[]) =>
    render(
      <LanguageProvider language="en">
        <RegistrationTable rows={rows} nowIso={NOW} />
      </LanguageProvider>,
    );
  const rowOf = (title: string): HTMLElement =>
    screen.getByText(title).closest("tr") as HTMLElement;

  it("names the headers", () => {
    renderInEnglish([rowFixture({ id: "a" })]);

    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);

    expect(headers).toEqual([
      "Competition",
      "Type",
      "Next",
      "Latest activity",
      "Submission",
      "Open",
    ]);
  });

  it("shows the date facts of a row", () => {
    renderInEnglish([rowFixture({ id: "a", competitionTitle: "Essay" })]);

    const row = rowOf("Essay");
    const labels = Array.from(row.querySelectorAll(".registration-table-fact-label")).map(
      (label) => label.textContent,
    );
    expect(labels).toEqual(["Registration closes: ", "Next: "]);
    expect(row.querySelector(".registration-table-countdown")?.textContent).toBe("7 days left");
    expect(within(row).getByText("Individual")).toBeTruthy();
  });

  it("finds the open and the submission cell by their column, under English headers", () => {
    renderInEnglish([rowFixture({ id: "a", competitionTitle: "Essay", submissionOpen: true })]);

    const row = rowOf("Essay");
    const openCell = within(row).getByRole("link", { name: "Open Essay" }).closest("td");
    const submissionCell = within(row).getByRole("link", { name: "Send submission" }).closest("td");
    expect(openCell?.getAttribute("data-column")).toBe("open");
    expect(openCell?.getAttribute("data-label")).toBe("Open");
    expect(submissionCell?.getAttribute("data-column")).toBe("submission");
  });

  it("names the toggle of one cancelled registration", () => {
    renderInEnglish([
      rowFixture({ id: "a", competitionTitle: "Active" }),
      rowFixture({ id: "b", competitionTitle: "Gone", cancelled: true }),
    ]);

    const toggle = screen.getByRole("button", { name: "Show 1 canceled registration" });
    expect(toggle.textContent).toBe("Canceled (1)");

    fireEvent.click(toggle);

    expect(screen.getByRole("button", { name: "Hide 1 canceled registration" })).toBeTruthy();
    expect(within(rowOf("Gone")).getByText("Canceled")).toBeTruthy();
    expect(within(rowOf("Gone")).getByText("View submission")).toBeTruthy();
  });

  it("names the toggle of two cancelled registrations", () => {
    renderInEnglish([
      rowFixture({ id: "a", competitionTitle: "Active" }),
      rowFixture({ id: "b", competitionTitle: "Gone", cancelled: true }),
      rowFixture({ id: "c", competitionTitle: "Also gone", cancelled: true }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Show 2 canceled registrations" }));

    expect(screen.getByRole("button", { name: "Hide 2 canceled registrations" })).toBeTruthy();
  });

  it("shows the empty state", () => {
    renderInEnglish([]);

    expect(screen.getByText("No registrations yet")).toBeTruthy();
    expect(
      screen.getByText("Competitions you join, alone or with a team, will appear here."),
    ).toBeTruthy();
  });
});

describe.each([
  {
    language: "id" as const,
    dateNames: ["Pendaftaran ditutup", "Acara dimulai", "Acara berakhir"],
    filterNames: ["Semua 2", "Individu 1", "Tim 1"],
  },
  {
    language: "en" as const,
    dateNames: ["Registration closes", "Event starts", "Event ends"],
    filterNames: ["All 2", "Individual 1", "Team 1"],
  },
])("the label maps of the registrations table in $language", (labels) => {
  const renderIn = (rows: DashboardRegistrationRow[]) =>
    render(
      <LanguageProvider language={labels.language}>
        <RegistrationTable rows={rows} nowIso={NOW} />
      </LanguageProvider>,
    );

  it("names each kind of next date", () => {
    renderIn([
      rowFixture({ id: "a", competitionTitle: "A", nextDateKind: "registration_closes" }),
      rowFixture({ id: "b", competitionTitle: "B", nextDateKind: "event_starts" }),
      rowFixture({ id: "c", competitionTitle: "C", nextDateKind: "event_ends" }),
    ]);

    const shownNames = ["A", "B", "C"].map(
      (title) =>
        screen.getByText(title).closest("tr")?.querySelector(".registration-table-kind-name")
          ?.textContent,
    );

    expect(shownNames).toEqual(labels.dateNames);
  });

  it("names each kind filter", () => {
    renderIn([
      rowFixture({ id: "a", competitionTitle: "A" }),
      rowFixture({ id: "b", competitionTitle: "B", kind: "team" }),
    ]);

    for (const name of labels.filterNames) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
  });
});
