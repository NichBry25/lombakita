// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { formatRupiah } from "@/lib/finance/payment-display";
import { PaidPublishConsent } from "./paid-publish-consent";

const CONSENT_LABEL = "Saya menyetujui rincian biaya layanan di atas.";

const PC2_RULE = {
  basisPoints: 250,
  flatAmount: 0,
  minimumFeeAmount: null,
  maximumFeeAmount: null,
  currency: "IDR",
};

const FISIKA = { id: "cat_2", title: "Fisika", firstWaveAmount: 50000 };

const stubFeeRoute = (feeRule: unknown) => {
  const fetchMock = vi.fn(
    async () => new Response(JSON.stringify({ pricing: {}, feeRule }), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

type Paid = ReadonlyArray<{ id: string; title: string; firstWaveAmount: number }>;

const renderConsent = (paidCabang: Paid, onConsentChange = vi.fn<(given: boolean) => void>()) => {
  const view = render(
    <PaidPublishConsent
      competitionId="comp_1"
      paidCabang={paidCabang}
      onConsentChange={onConsentChange}
    />,
  );
  return { ...view, onConsentChange };
};

const rowValue = (term: string): string => {
  const row = screen.getByText(term).closest("div");
  return (row?.querySelector("dd")?.textContent ?? "").replace(/ /g, " ");
};

const asText = (amount: number): string => formatRupiah(amount, "IDR").replace(/ /g, " ");

const lastCall = (mock: ReturnType<typeof vi.fn<(given: boolean) => void>>) =>
  mock.mock.calls[mock.mock.calls.length - 1]?.[0];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the fee consent at publish", () => {
  it("renders nothing for a draft with no paid cabang", () => {
    const fetchMock = stubFeeRoute(PC2_RULE);

    const { container, onConsentChange } = renderConsent([]);

    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onConsentChange.mock.calls.some(([given]) => given === true)).toBe(false);
  });

  it("shows the breakdown of each paid cabang and reports the tick", async () => {
    stubFeeRoute(PC2_RULE);
    const { onConsentChange } = renderConsent([FISIKA]);

    const checkbox = (await screen.findByRole("checkbox", {
      name: CONSENT_LABEL,
    })) as HTMLInputElement;

    expect(screen.getByText("Cabang Fisika")).toBeTruthy();
    expect({
      paidByParticipant: rowValue("Dibayar peserta"),
      platformFee: rowValue("Biaya layanan Lombakita"),
      received: rowValue("Diterima lembaga Anda"),
      ticked: checkbox.checked,
    }).toEqual({
      paidByParticipant: asText(50000),
      platformFee: asText(1250),
      received: asText(48750),
      ticked: false,
    });

    fireEvent.click(checkbox);
    expect(lastCall(onConsentChange)).toBe(true);
    fireEvent.click(checkbox);
    expect(lastCall(onConsentChange)).toBe(false);
  });

  it("shows the fee rule sentence and no tick without a rule in force", async () => {
    stubFeeRoute(null);
    renderConsent([FISIKA]);

    expect(
      await screen.findByText(
        "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("asks again when the paid cabang change", async () => {
    stubFeeRoute(PC2_RULE);
    const onConsentChange = vi.fn<(given: boolean) => void>();
    const { rerender } = renderConsent([FISIKA], onConsentChange);
    fireEvent.click(await screen.findByRole("checkbox", { name: CONSENT_LABEL }));
    expect(lastCall(onConsentChange)).toBe(true);

    rerender(
      <PaidPublishConsent
        competitionId="comp_1"
        paidCabang={[{ id: "cat_2", title: "Fisika", firstWaveAmount: 60000 }]}
        onConsentChange={onConsentChange}
      />,
    );

    await waitFor(() => expect(lastCall(onConsentChange)).toBe(false));
    const checkbox = screen.getByRole("checkbox", { name: CONSENT_LABEL }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(within(document.body).getByText("Cabang Fisika")).toBeTruthy();
  });
});
