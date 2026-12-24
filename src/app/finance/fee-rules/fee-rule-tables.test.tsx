// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.TZ = "America/New_York";
});

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { FeeRuleTables, type FeeRuleRow } from "./fee-rule-tables";

vi.mock("./new-fee-rule-button", () => ({ NewFeeRuleButton: () => null }));
vi.mock("./cancel-fee-rule-button", () => ({
  CancelFeeRuleButton: () => <button type="button">Batalkan aturan</button>,
}));

afterEach(cleanup);

const rule = (overrides: Partial<FeeRuleRow>): FeeRuleRow => ({
  id: "rule",
  scope: "Global",
  institutionName: null,
  isGlobal: true,
  basisPoints: 0,
  flatAmount: 0,
  minimumFeeAmount: null,
  maximumFeeAmount: null,
  currency: "IDR",
  effectiveFrom: "2026-01-01T00:00:00.000Z",
  effectiveTo: null,
  status: null,
  consentCount: null,
  canCancel: false,
  ...overrides,
});

const RULES: FeeRuleRow[] = [
  rule({
    id: "global-old",
    basisPoints: 0,
    effectiveFrom: "2026-01-01T00:00:00.000Z",
    effectiveTo: "2026-06-01T00:00:00.000Z",
  }),
  rule({ id: "global-new", basisPoints: 100, effectiveFrom: "2026-06-01T00:00:00.000Z" }),
  rule({
    id: "seed-academy",
    scope: "seed-academy",
    institutionName: "Seed Academy",
    isGlobal: false,
    basisPoints: 250,
    effectiveFrom: "2026-03-01T00:00:00.000Z",
  }),
  rule({
    id: "juara",
    scope: "juara-nusantara",
    institutionName: "Juara Nusantara",
    isGlobal: false,
    basisPoints: 500,
    effectiveFrom: "2026-09-01T00:00:00.000Z",
  }),
];

const mount = () =>
  render(
    <UIPrimitivesProvider>
      <FeeRuleTables
        rules={RULES}
        activeRuleIds={["global-new", "seed-academy", "juara"]}
        hasActiveGlobal
      />
    </UIPrimitivesProvider>,
  );

// The rate cell of each row of a table, top to bottom. The scope is the first cell.
const ratesIn = (tableName: string): string[] =>
  within(
    // The section and the table's scroll area share the name; the table sits in the inner one.
    within(screen.getAllByRole("region", { name: tableName }).at(-1) as HTMLElement).getByRole(
      "table",
    ),
  )
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[1]?.textContent ?? "");

const mountSavedRules = (rules: FeeRuleRow[]) =>
  render(
    <UIPrimitivesProvider>
      <FeeRuleTables rules={rules} activeRuleIds={[]} hasActiveGlobal />
    </UIPrimitivesProvider>,
  );

const savedTable = () =>
  within(
    within(
      screen.getAllByRole("region", { name: "Aturan tersimpan" }).at(-1) as HTMLElement,
    ).getByRole("table"),
  );

describe("the fee rule tables on a phone", () => {
  it("builds the active table and the saved table as stacked, each with its scope as the name", () => {
    mount();

    for (const name of ["Aturan aktif", "Aturan tersimpan"]) {
      const region = screen.getAllByRole("region", { name }).at(-1) as HTMLElement;
      expect(region.closest(".ui-table-frame")?.getAttribute("data-stacked")).toBe("true");
      expect(region.querySelector('td[data-kind="name"]')?.getAttribute("data-label")).toBe(
        "Cakupan",
      );
    }
  });
});

describe("the zone of this file", () => {
  it("runs in a zone that is not WIB", () => {
    expect(new Date("2027-01-03T15:00").toISOString()).toBe("2027-01-03T20:00:00.000Z");
  });
});

describe("the start and the end of a saved rule", () => {
  it("shows the start and the end in WIB with the zone, whatever the device's zone", () => {
    mountSavedRules([
      rule({
        id: "ended",
        effectiveFrom: "2027-01-03T08:00:00.000Z",
        effectiveTo: "2027-02-01T03:00:00.000Z",
      }),
    ]);

    const [row] = savedTable().getAllByRole("row").slice(1);
    const cells = within(row as HTMLElement).getAllByRole("cell");

    expect(cells[5]?.textContent).toBe("3 Jan 2027, 15.00 WIB");
    expect(cells[6]?.textContent).toBe("1 Feb 2027, 10.00 WIB");
  });

  it("shows the start of a saved rule inside a time element", () => {
    mountSavedRules([rule({ id: "timed", effectiveFrom: "2027-01-03T08:00:00.000Z" })]);

    const [row] = savedTable().getAllByRole("row").slice(1);
    const startTime = (row as HTMLElement).querySelector("time");
    expect(startTime?.textContent).toBe("3 Jan 2027, 15.00 WIB");
    expect(startTime?.getAttribute("datetime")).toBe("2027-01-03T08:00:00.000Z");
  });
});

describe("the status of a fee rule that has not started", () => {
  it("shows Terjadwal with its count, Dibatalkan and Digantikan", () => {
    mountSavedRules([
      rule({
        id: "scheduled",
        basisPoints: 300,
        status: "scheduled",
        consentCount: { consented: 2, asked: 5 },
      }),
      rule({ id: "cancelled", basisPoints: 400, status: "cancelled" }),
      rule({ id: "replaced", basisPoints: 500, status: "replaced" }),
    ]);

    const table = savedTable();
    expect(table.getByText("Terjadwal")).toBeTruthy();
    expect(table.getByText("2 dari 5 institusi menyetujui")).toBeTruthy();
    expect(table.getByText("Dibatalkan")).toBeTruthy();
    expect(table.getByText("Digantikan")).toBeTruthy();
  });

  it("offers the cancel only where it can still run", () => {
    mountSavedRules([
      rule({ id: "can", basisPoints: 300, status: "scheduled", canCancel: true }),
      rule({ id: "cannot", basisPoints: 400, status: "scheduled", canCancel: false }),
      rule({ id: "cancelled", basisPoints: 500, status: "cancelled" }),
    ]);

    const hasCancelByRate = Object.fromEntries(
      savedTable()
        .getAllByRole("row")
        .slice(1)
        .map((row) => [
          within(row).getAllByRole("cell")[1]?.textContent,
          within(row).queryAllByRole("button", { name: "Batalkan aturan" }).length > 0,
        ]),
    );

    expect(hasCancelByRate).toEqual({ "3%": true, "4%": false, "5%": false });
  });
});

describe("the fee rule search and order", () => {
  it("opens both tables newest first", () => {
    mount();

    expect({
      active: ratesIn("Aturan aktif"),
      saved: ratesIn("Aturan tersimpan"),
    }).toEqual({
      active: ["5%", "1%", "2,5%"],
      saved: ["5%", "1%", "2,5%", "0%"],
    });
  });

  it("keeps one picked scope in both tables, and sorts by rate", () => {
    mount();
    const field = screen.getByRole("combobox", { name: "Cari cakupan" });
    fireEvent.change(field, { target: { value: "glob" } });

    fireEvent.click(screen.getByRole("option", { name: /Global/ }));
    const picked = { active: ratesIn("Aturan aktif"), saved: ratesIn("Aturan tersimpan") };
    fireEvent.click(document.getElementById("fee-rule-sort") as HTMLElement);
    fireEvent.click(screen.getByRole("option", { name: "Tarif terendah" }));

    expect({ picked, lowestFirst: ratesIn("Aturan tersimpan") }).toEqual({
      picked: { active: ["1%"], saved: ["1%", "0%"] },
      lowestFirst: ["0%", "1%"],
    });
  });

  it("shows the institution name with the address under it in the scope cell, and Global for a global rule", () => {
    mount();

    const saved = within(
      within(
        screen.getAllByRole("region", { name: "Aturan tersimpan" }).at(-1) as HTMLElement,
      ).getByRole("table"),
    );
    const scopeCells = saved
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0] as HTMLElement);
    const seedCell = scopeCells.find((cell) => cell.textContent?.includes("Seed Academy"));
    expect(seedCell?.querySelector(".ui-table-sub")?.textContent).toBe("seed-academy");
    expect(seedCell?.textContent).toBe("Seed Academyseed-academy");
    const globalCells = scopeCells.filter((cell) => cell.textContent === "Global");
    expect(globalCells).toHaveLength(2);
  });

  it("still filters by the address of the scope", () => {
    mount();
    const field = screen.getByRole("combobox", { name: "Cari cakupan" });
    fireEvent.change(field, { target: { value: "seed-acad" } });

    fireEvent.click(screen.getByRole("option", { name: /seed-academy/ }));

    expect({ active: ratesIn("Aturan aktif"), saved: ratesIn("Aturan tersimpan") }).toEqual({
      active: ["2,5%"],
      saved: ["2,5%"],
    });
  });

  it("keeps the rules in force on the chosen days and the typed rate, then all again", () => {
    mount();

    fireEvent.change(screen.getByLabelText("Berlaku dari"), { target: { value: "2026-02-01" } });
    fireEvent.change(screen.getByLabelText("Sampai"), { target: { value: "2026-04-01" } });
    const onDays = ratesIn("Aturan tersimpan");
    fireEvent.change(screen.getByLabelText("Tarif (%)"), { target: { value: "2,5" } });
    const onDaysAndRate = ratesIn("Aturan tersimpan");
    fireEvent.click(screen.getByRole("button", { name: "Tampilkan semua" }));

    expect({ onDays, onDaysAndRate, cleared: ratesIn("Aturan tersimpan") }).toEqual({
      onDays: ["2,5%", "0%"],
      onDaysAndRate: ["2,5%"],
      cleared: ["5%", "1%", "2,5%", "0%"],
    });
  });
});

describe("the paging of the fee rule tables", () => {
  const manyRules = (count: number): FeeRuleRow[] =>
    Array.from({ length: count }, (_, index) =>
      rule({ id: `rule-${index + 1}`, basisPoints: 100 + index }),
    );

  const mountWithActive = (rules: FeeRuleRow[]) =>
    render(
      <UIPrimitivesProvider>
        <FeeRuleTables rules={rules} activeRuleIds={rules.map((each) => each.id)} hasActiveGlobal />
      </UIPrimitivesProvider>,
    );

  const rowCountIn = (tableName: string): number =>
    within(
      within(screen.getAllByRole("region", { name: tableName }).at(-1) as HTMLElement).getByRole(
        "table",
      ),
    ).getAllByRole("row").length - 1;

  it("shows 10 of 11 rules in each table with its own paging label", () => {
    mountWithActive(manyRules(11));

    expect(rowCountIn("Aturan aktif")).toBe(10);
    expect(rowCountIn("Aturan tersimpan")).toBe(10);
    expect(screen.getByRole("navigation", { name: "Halaman aturan aktif" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Halaman aturan tersimpan" })).toBeTruthy();
  });

  it("returns both tables to page 1 when a filter changes", () => {
    const rules = [
      ...manyRules(11),
      ...manyRules(11).map((each) => ({ ...each, id: `other-${each.id}`, basisPoints: 200 })),
    ];
    mountWithActive(rules);
    fireEvent.click(screen.getAllByRole("button", { name: "Selanjutnya" })[1] as HTMLElement);
    expect(screen.getByText("Halaman 2 dari 3")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Tarif (%)"), { target: { value: "2" } });

    expect(screen.queryByText("Halaman 2 dari 2")).toBeNull();
    expect(screen.getAllByText("Halaman 1 dari 2")).toHaveLength(2);
  });

  it("shows no paging when there are no rules", () => {
    mountSavedRules([]);

    expect(screen.queryByRole("navigation", { name: /Halaman aturan/ })).toBeNull();
    expect(screen.queryByText(/ dari /)).toBeNull();
  });
});
