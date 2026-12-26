// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { DashboardLombaRow } from "./host-dashboard-view";
import { LombaTable } from "./lomba-table";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/recruiter-dashboard",
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = "2026-12-08T03:00:00.000Z";

const rowFixture = (overrides: Partial<DashboardLombaRow>): DashboardLombaRow => ({
  id: "lomba",
  title: "Lomba",
  institutionName: "Seed Academy",
  logoUrl: null,
  status: "published",
  statusLabel: "Terbit",
  statusTone: "open",
  nextDate: "2026-12-15T03:00:00.000Z",
  participantCount: 12,
  activity: null,
  isNew: false,
  manageHref: "/institution/seed-academy/competitions/lomba",
  ...overrides,
});

const renderTable = (rows: DashboardLombaRow[]) => render(<LombaTable rows={rows} nowIso={NOW} />);

const titlesInOrder = (): string[] =>
  Array.from(document.querySelectorAll(".registration-table-title")).map(
    (title) => title.textContent ?? "",
  );

const manyRows = (count: number): DashboardLombaRow[] =>
  Array.from({ length: count }, (_unused, index) =>
    rowFixture({ id: `lomba-${index}`, title: `Lomba ${String(index + 1).padStart(2, "0")}` }),
  );

describe("the Lomba Anda table", () => {
  it("shows each lomba with its institution, status, participants and a Kelola link", () => {
    renderTable([rowFixture({ title: "Lomba Esai" })]);

    const row = screen.getByText("Lomba Esai").closest("tr") as HTMLElement;
    expect(within(row).getByText("Seed Academy")).toBeTruthy();
    expect(within(row).getByText("Terbit")).toBeTruthy();
    expect(within(row).getByText("12")).toBeTruthy();
    expect(within(row).getByText("H-7")).toBeTruthy();
    const manage = within(row).getByRole("link", { name: "Kelola Lomba Esai" });
    expect(manage.getAttribute("href")).toBe("/institution/seed-academy/competitions/lomba");
    expect(manage.closest("td")?.getAttribute("data-label")).toBe("Buka");
    expect(manage.closest("td")?.getAttribute("data-column")).toBe("open");
  });

  it("orders by the nearest date first, puts a row with no date last and flips on the header", () => {
    renderTable([
      rowFixture({ id: "a", title: "Jauh", nextDate: "2027-02-10T03:00:00.000Z" }),
      rowFixture({ id: "b", title: "Tanpa tanggal", nextDate: null }),
      rowFixture({ id: "c", title: "Dekat", nextDate: "2026-12-15T03:00:00.000Z" }),
    ]);

    expect(titlesInOrder()).toEqual(["Dekat", "Jauh", "Tanpa tanggal"]);

    fireEvent.click(screen.getByRole("button", { name: "Tanggal" }));

    expect(titlesInOrder()).toEqual(["Jauh", "Dekat", "Tanpa tanggal"]);
  });

  it("puts a lomba with something waiting first and marks its activity Baru", () => {
    renderTable([
      rowFixture({ id: "a", title: "Tenang" }),
      rowFixture({
        id: "b",
        title: "Menunggu",
        nextDate: "2027-02-10T03:00:00.000Z",
        isNew: true,
        activity: { label: "Bukti transfer masuk", at: "2026-12-07T03:00:00.000Z" },
      }),
    ]);

    expect(titlesInOrder()).toEqual(["Menunggu", "Tenang"]);
    const row = screen.getByText("Menunggu").closest("tr") as HTMLElement;
    expect(within(row).getByText("Bukti transfer masuk")).toBeTruthy();
    expect(within(row).getByText("Baru")).toBeTruthy();
  });

  it("filters by status and shows the count of each group", () => {
    renderTable([
      rowFixture({ id: "a", title: "Sudah Terbit" }),
      rowFixture({ id: "b", title: "Masih Draf", status: "draft", statusLabel: "Draf" }),
    ]);

    const filter = screen.getByRole("group", { name: "Status lomba" });
    expect(within(filter).getByRole("button", { name: "Semua 2" })).toBeTruthy();
    expect(within(filter).getByRole("button", { name: "Terbit 1" })).toBeTruthy();

    fireEvent.click(within(filter).getByRole("button", { name: "Draf 1" }));

    expect(titlesInOrder()).toEqual(["Masih Draf"]);
  });

  it("keeps a suspended lomba under the Terbit filter while its badge reads Ditangguhkan", () => {
    renderTable([
      rowFixture({
        id: "a",
        title: "Tertahan",
        statusLabel: "Ditangguhkan",
        statusTone: "closed",
      }),
    ]);

    const row = screen.getByText("Tertahan").closest("tr") as HTMLElement;
    expect(within(row).getByText("Ditangguhkan")).toBeTruthy();
    const filter = screen.getByRole("group", { name: "Status lomba" });
    expect(within(filter).getByRole("button", { name: "Terbit 1" })).toBeTruthy();
  });

  it("shows ten rows a page and moves to the next page", () => {
    renderTable(manyRows(12));

    expect(titlesInOrder()).toHaveLength(10);
    expect(screen.getByText("1–10 dari 12")).toBeTruthy();
    const paging = screen.getByRole("navigation", { name: "Halaman lomba" });
    expect(within(paging).getByText("Halaman 1 dari 2")).toBeTruthy();

    fireEvent.click(within(paging).getAllByRole("button")[1] as HTMLElement);

    expect(titlesInOrder()).toHaveLength(2);
    expect(screen.getByText("11–12 dari 12")).toBeTruthy();
  });

  it("says so when the organizer has no lomba", () => {
    renderTable([]);

    expect(screen.getByText("Belum ada lomba")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("the activity cell of the Lomba Anda table", () => {
  it("carries data-empty when the lomba has no activity", () => {
    renderTable([rowFixture({ title: "Lomba Sepi", activity: null })]);

    const cell = document.querySelector('td[data-label="Aktivitas terkini"]');
    expect(cell?.getAttribute("data-empty")).toBe("true");
  });
});
