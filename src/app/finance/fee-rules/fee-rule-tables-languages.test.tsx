// @vitest-environment jsdom
//
// The tables of fee rules in English, with their real buttons, inside the language provider and
// the pop-up provider.

import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.TZ = "America/New_York";
});

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { FeeRuleTables, type FeeRuleRow } from "./fee-rule-tables";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

const rule = (overrides: Partial<FeeRuleRow>): FeeRuleRow => ({
  id: "rule",
  scope: "Global",
  institutionName: null,
  isGlobal: true,
  basisPoints: 250,
  flatAmount: 1_000,
  minimumFeeAmount: 5_000,
  maximumFeeAmount: 50_000,
  currency: "IDR",
  effectiveFrom: "2027-01-03T08:00:00.000Z",
  effectiveTo: "2027-02-01T03:00:00.000Z",
  status: null,
  consentCount: null,
  canCancel: false,
  ...overrides,
});

const tablesIn = (
  language: AppLanguage,
  rules: FeeRuleRow[],
  { activeRuleIds = [] as string[], hasActiveGlobal = true } = {},
) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <FeeRuleTables
        rules={rules}
        activeRuleIds={activeRuleIds}
        hasActiveGlobal={hasActiveGlobal}
      />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const tableNamed = (name: string): HTMLElement =>
  within(screen.getAllByRole("region", { name }).at(-1) as HTMLElement).getByRole("table");

const cellsOfFirstRow = (name: string): string[] => {
  const [row] = within(tableNamed(name)).getAllByRole("row").slice(1);
  return within(row as HTMLElement)
    .getAllByRole("cell")
    .map((cell) => cell.textContent ?? "");
};

const typeRate = (value: string) => {
  fireEvent.change(screen.getByLabelText("Rate (%)"), { target: { value } });
};

describe("the fee rule tables on an English page", () => {
  it("writes the columns, the rate, the amounts and the dates in English", () => {
    render(tablesIn("en", [rule({})]));

    const headers = within(tableNamed("Saved rules"))
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers).toEqual([
      "Scope",
      "Rate",
      "Flat fee",
      "Minimum",
      "Maximum",
      "Start",
      "Until",
      "Status",
    ]);
    expect(cellsOfFirstRow("Saved rules").slice(0, 7)).toEqual([
      "Global",
      "2.5%",
      "IDR 1,000",
      "IDR 5,000",
      "IDR 50,000",
      "3 Jan 2027, 15:00 WIB",
      "1 Feb 2027, 10:00 WIB",
    ]);
  });

  it("says that there is no global rule and no rule at all", () => {
    render(tablesIn("en", [], { hasActiveGlobal: false }));

    expect(cellsOfFirstRow("Active rules")[1]).toBe("No global rule yet");
    expect(screen.getByRole("button", { name: "Create a new rule" })).toBeTruthy();
    expect(screen.getByText("No fee rules yet")).toBeTruthy();
    expect(
      screen.getByText("Paid registration cannot be turned on until a rule is in force."),
    ).toBeTruthy();
  });

  it("names each status and counts the approvals", () => {
    render(
      tablesIn("en", [
        rule({
          id: "scheduled",
          status: "scheduled",
          consentCount: { consented: 2, asked: 5 },
          canCancel: true,
        }),
        rule({ id: "one", status: "scheduled", consentCount: { consented: 0, asked: 1 } }),
        rule({ id: "cancelled", status: "cancelled" }),
        rule({ id: "replaced", status: "replaced" }),
      ]),
    );

    const table = within(tableNamed("Saved rules"));
    expect(table.getAllByText("Scheduled")).toHaveLength(2);
    expect(table.getByText("2 of 5 institutions approved")).toBeTruthy();
    expect(table.getByText("0 of 1 institution approved")).toBeTruthy();
    expect(table.getByText("Canceled")).toBeTruthy();
    expect(table.getByText("Replaced")).toBeTruthy();
    expect(table.getByRole("button", { name: "Cancel rule" })).toBeTruthy();
  });

  it("names the filters and the order", () => {
    render(tablesIn("en", [rule({})]));

    expect(
      screen.getByRole("combobox", { name: "Search scopes" }).getAttribute("placeholder"),
    ).toBe("Global or institution slug");
    expect(screen.getByLabelText("In force from")).toBeTruthy();
    expect(screen.getByLabelText("Until")).toBeTruthy();
    expect(screen.getByLabelText("Rate (%)").getAttribute("placeholder")).toBe("Example: 2.5");

    fireEvent.click(document.getElementById("fee-rule-sort") as HTMLElement);

    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Latest start",
      "Earliest start",
      "Highest rate",
      "Lowest rate",
    ]);
  });

  it("reads the example of the rate filter as it is written", () => {
    render(tablesIn("en", [rule({})]));

    typeRate("2.5");

    expect(cellsOfFirstRow("Saved rules")[1]).toBe("2.5%");
  });

  it("tags the suggestions of the scope search", () => {
    render(
      tablesIn("en", [
        rule({ id: "global" }),
        rule({ id: "seed", scope: "seed-global", institutionName: "Seed", isGlobal: false }),
      ]),
    );

    fireEvent.change(screen.getByRole("combobox", { name: "Search scopes" }), {
      target: { value: "glob" },
    });

    expect(
      screen.getAllByRole("option").map((option) => option.firstElementChild?.textContent),
    ).toEqual(["Rule", "Institution"]);
  });

  it("counts the matches and says which table has none", () => {
    render(tablesIn("en", [rule({})], { activeRuleIds: ["rule"] }));

    typeRate("2.5");
    expect(screen.getByRole("status").textContent).toBe(
      "Matching: 1 active rule and 1 saved ruleShow all",
    );

    typeRate("9");
    expect(screen.getByRole("status").textContent).toBe(
      "Matching: 0 active rules and 0 saved rulesShow all",
    );
    expect(screen.getByText("No active rule matches.")).toBeTruthy();
    expect(screen.getByText("No saved rule matches.")).toBeTruthy();
  });

  it("names the paging of both tables", () => {
    const rules = Array.from({ length: 11 }, (_, index) => rule({ id: `rule-${index}` }));
    render(tablesIn("en", rules, { activeRuleIds: rules.map((each) => each.id) }));

    expect(screen.getByRole("navigation", { name: "Pages of active rules" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Pages of saved rules" })).toBeTruthy();
  });

  it("keeps the typed filter through a change of the language", () => {
    const rules = [rule({}), rule({ id: "other", basisPoints: 500 })];
    const view = render(tablesIn("id", rules));
    fireEvent.change(screen.getByLabelText("Tarif (%)"), { target: { value: "5" } });

    view.rerender(tablesIn("en", rules));

    expect(screen.getByLabelText("Rate (%)")).toHaveProperty("value", "5");
    expect(cellsOfFirstRow("Saved rules")[1]).toBe("5%");
  });
});

describe("a deleted institution that has its own fee rule", () => {
  it.each([
    ["id", "Aturan tersimpan", "Institusi dihapus"],
    ["en", "Saved rules", "Deleted institution"],
  ] as const)("is named in the scope column in %s", (language, tableName, shownName) => {
    const ownRule = rule({
      scope: "acme",
      institutionName: "Institusi dihapus",
      isGlobal: false,
    });

    render(tablesIn(language, [ownRule]));

    expect(cellsOfFirstRow(tableName)[0]).toBe(`${shownName}acme`);
  });
});
