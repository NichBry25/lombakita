// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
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
  registrationHref: "/competitions/acme/lomba/registration/",
  detailHref: "/candidate-dashboard/registrations/reg",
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

    fireEvent.click(screen.getByRole("button", { name: "Tanggal" }));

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

describe("the news of a registration", () => {
  it("puts rows with news first, marks them Baru and counts them beside the heading", () => {
    const { container } = renderTable(
      [
        rowFixture({ id: "near", competitionTitle: "Dekat", nextDate: "2026-12-10T03:00:00.000Z" }),
        rowFixture({
          id: "news",
          competitionTitle: "Berita",
          nextDate: "2026-12-30T03:00:00.000Z",
          isNew: true,
          activity: { label: "Permintaan dokumen", at: "2026-12-08T02:00:00.000Z" },
        }),
      ],
    );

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
    fireEvent.click(screen.getByRole("button", { name: /Tampilkan 1 pendaftaran yang dibatalkan/ }));
    expect(screen.getByText("2 pembaruan")).toBeTruthy();
  });

  it("shows no count when nothing is new", () => {
    renderTable([rowFixture({ id: "a" })]);

    expect(screen.queryByText(/pembaruan/)).toBeNull();
  });
});
