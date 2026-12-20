// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.TZ = "America/New_York";
});

import { fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { NewFeeRuleButton } from "./new-fee-rule-button";

const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: routerRefresh }) }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T08:00:30.000Z"));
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

const answerWith = (error: { code: string; message: string }) => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error }), { status: 422 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const saveWithStart = (start: string) => {
  fireEvent.change(screen.getByLabelText(/Berlaku mulai \(WIB\)/), { target: { value: start } });
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
};

describe("the zone of this file", () => {
  it("runs in a zone that is not WIB", () => {
    expect(new Date("2027-01-03T15:00").toISOString()).toBe("2027-01-03T20:00:00.000Z");
  });
});

describe("the new fee rule form", () => {
  it("offers a WIB date and time from 14 times 24 hours ahead, rounded up to the minute, and has no end date", () => {
    openForm();

    const startField = screen.getByLabelText(/Berlaku mulai \(WIB\)/) as HTMLInputElement;
    expect(startField.type).toBe("datetime-local");
    expect(startField.min).toBe("2027-01-03T15:01");
    expect(startField.step).toBe("60");
    expect(startField.required).toBe(true);
    expect(
      screen.getByText(
        (_, element) => element?.textContent === "Paling cepat 3 Januari 2027 pukul 15.01 WIB.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/Berlaku sampai/)).toBeNull();
    const earliestStart = screen.getByText("3 Januari 2027 pukul 15.01 WIB");
    expect(earliestStart.tagName).toBe("TIME");
  });

  it("sends the WIB wall clock as typed and shows the server's words on a refusal", async () => {
    const serverWords =
      "Aturan biaya baru berlaku paling cepat 14 hari setelah disimpan, agar penyelenggara sempat menyetujui. Paling cepat sekarang 3 Januari 2027 pukul 15.01 WIB.";
    const fetchMock = answerWith({ code: "fee_rule_start_too_early", message: serverWords });
    openForm();

    saveWithStart("2027-01-03T15:01");

    expect(await screen.findByText(serverWords)).toBeTruthy();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(init.body)).toContain('"effectiveFrom":"2027-01-03T15:01"');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect("effectiveTo" in body).toBe(false);
  });

  it("names the date and the time when the start window is refused", async () => {
    answerWith({
      code: "fee_rule_effective_window_invalid",
      message: "effectiveFrom must be a WIB date and time written as YYYY-MM-DDTHH:mm",
    });
    openForm();

    saveWithStart("2027-01-03T15:01");

    expect(
      await screen.findByText(
        "Tanggal dan jam mulai wajib diisi, dan aturan baru tidak memiliki tanggal berakhir.",
      ),
    ).toBeTruthy();
  });
});
