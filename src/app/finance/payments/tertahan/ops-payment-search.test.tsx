// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { OpsPaymentSearch } from "./ops-payment-search";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const PATH = "/finance/payments/tertahan";

const BOTH_ROWS = [
  ["baris", "5"],
  ["barredBaris", "10"],
] as const;

const searchFor = (text: string) => {
  fireEvent.change(screen.getByRole("combobox"), { target: { value: text } });
  fireEvent.submit(screen.getByRole("combobox").closest("form")!);
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the held payments search", () => {
  it("opens both lists at page 1 with the rows of both lists kept", () => {
    render(<OpsPaymentSearch query="" chosenRows={BOTH_ROWS} />);

    searchFor("rina");

    expect(push).toHaveBeenCalledWith(`${PATH}?q=rina&baris=5&barredBaris=10`);
  });

  it("keeps the rows when the search is cleared", () => {
    render(<OpsPaymentSearch query="rina" chosenRows={BOTH_ROWS} />);

    fireEvent.click(screen.getByRole("button", { name: /Hapus|Bersihkan/ }));

    expect(push).toHaveBeenCalledWith(`${PATH}?baris=5&barredBaris=10`);
  });

  it("opens the bare page for a search with no rows chosen", () => {
    render(<OpsPaymentSearch query="rina" chosenRows={[]} />);

    searchFor("");

    expect(push).toHaveBeenCalledWith(PATH);
  });
});
