// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { NewFeeRuleButton } from "./new-fee-rule-button";

const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: routerRefresh }) }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-19T03:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const openForm = () => {
  render(
    <UIPrimitivesProvider>
      <NewFeeRuleButton />
    </UIPrimitivesProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Buat aturan baru" }));
};

describe("the new fee rule form", () => {
  it("greys out today and the next 14 days, and has no end date", () => {
    openForm();

    const startField = screen.getByLabelText(/Berlaku mulai/) as HTMLInputElement;
    expect(startField.type).toBe("date");
    expect(startField.min).toBe("2027-01-03");
    expect(screen.getByText(/Paling cepat 3 Januari 2027\./)).toBeTruthy();
    expect(screen.queryByLabelText(/Berlaku sampai/)).toBeNull();
  });

  it("sends the start as a calendar date and shows the developer's sentence on a refusal", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: "fee_rule_start_too_early" } }), {
          status: 422,
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    openForm();

    fireEvent.change(screen.getByLabelText(/Berlaku mulai/), { target: { value: "2027-01-03" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(
      await screen.findByText(
        "Aturan biaya baru berlaku paling cepat 14 hari setelah disimpan, agar penyelenggara sempat menyetujui.",
      ),
    ).toBeTruthy();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.effectiveFrom).toBe("2027-01-03");
    expect("effectiveTo" in body).toBe(false);
  });
});
