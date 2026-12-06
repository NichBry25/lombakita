import { describe, expect, it } from "vitest";
import { prizeListTotals } from "./prize-list-totals";

describe("prizeListTotals", () => {
  it("sums the cash of a prize list and takes the first prize's cash", () => {
    const totals = prizeListTotals([
      { cashAmount: "3000000.00" },
      { cashAmount: "2000000.00" },
      { cashAmount: null },
    ]);

    expect(totals).toEqual({ totalAmount: 5000000, firstAmount: 3000000 });
  });

  it("gives no first prize when the first prize carries no cash", () => {
    const totals = prizeListTotals([{ cashAmount: null }, { cashAmount: "1000000.00" }]);

    expect(totals).toEqual({ totalAmount: 1000000, firstAmount: null });
  });

  it("gives nothing for an empty list or a list with no cash", () => {
    expect(prizeListTotals([])).toEqual({ totalAmount: null, firstAmount: null });
    expect(prizeListTotals([{ cashAmount: null }])).toEqual({
      totalAmount: null,
      firstAmount: null,
    });
  });
});
