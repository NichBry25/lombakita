// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  feeConsentBodyOf,
  PaidPublishConsent,
  type GivenFeeConsent,
  type PaidCabang,
} from "./paid-publish-consent";

const CONSENT_LABEL = "Saya menyetujui rincian biaya layanan di atas.";

const PC2_RULE = {
  id: "rule_1",
  basisPoints: 250,
  flatAmount: 0,
  minimumFeeAmount: null,
  maximumFeeAmount: null,
  currency: "IDR",
};

const FISIKA: PaidCabang = {
  id: "cat_2",
  title: "Fisika",
  waves: [{ position: 0, amount: 50000, endDate: null }],
};

const FISIKA_TWO_WAVES: PaidCabang = {
  id: "cat_2",
  title: "Fisika",
  waves: [
    { position: 0, amount: 50000, endDate: "2027-02-02" },
    { position: 1, amount: 75000, endDate: null },
  ],
};

const stubFeeRoute = (feeRule: unknown, scheduledFeeRule: unknown = null) => {
  const fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify({ pricing: {}, feeRule, scheduledFeeRule }), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

type ConsentCallback = (consent: GivenFeeConsent | null) => void;

const renderConsent = (
  paidCabang: ReadonlyArray<PaidCabang>,
  onConsentChange = vi.fn<ConsentCallback>(),
  cabangCount = 2,
) => {
  const view = render(
    <PaidPublishConsent
      competitionId="comp_1"
      paidCabang={paidCabang}
      cabangCount={cabangCount}
      onConsentChange={onConsentChange}
    />,
  );
  return { ...view, onConsentChange };
};

// The cells of one column of the breakdown table, one per wave, in row order.
const columnValues = (header: string): string[] => {
  const headerCell = screen.getByRole("columnheader", { name: header });
  const table = headerCell.closest("table") as HTMLTableElement;
  const columnIndex = [...(headerCell.parentElement?.children ?? [])].indexOf(headerCell);
  return [...table.querySelectorAll("tbody tr")].map((row) =>
    (row.children[columnIndex]?.textContent ?? "").replace(/ /g, " "),
  );
};

const rowValue = (header: string): string => columnValues(header)[0] ?? "";

const asText = (amount: number): string => formatRupiah(amount, "IDR").replace(/ /g, " ");

const lastCall = (mock: ReturnType<typeof vi.fn<ConsentCallback>>) =>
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
    expect(onConsentChange.mock.calls.some(([consent]) => consent !== null)).toBe(false);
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
      received: rowValue("Sisa setelah biaya layanan"),
      ticked: checkbox.checked,
    }).toEqual({
      paidByParticipant: asText(50000),
      platformFee: asText(1250),
      received: asText(48750),
      ticked: false,
    });

    fireEvent.click(checkbox);
    expect(lastCall(onConsentChange)).toEqual({ feeRuleId: "rule_1", language: "id" });
    fireEvent.click(checkbox);
    expect(lastCall(onConsentChange)).toBeNull();
  });

  it("reports the language of the tick, also after the page changes its language", async () => {
    stubFeeRoute(PC2_RULE);
    const onConsentChange = vi.fn<ConsentCallback>();
    const panelIn = (language: AppLanguage) => (
      <LanguageProvider language={language}>
        <PaidPublishConsent
          competitionId="comp_1"
          paidCabang={[FISIKA]}
          cabangCount={2}
          onConsentChange={onConsentChange}
        />
      </LanguageProvider>
    );
    const { rerender } = render(panelIn("en"));
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "I approve the service fee details above." }),
    );

    rerender(panelIn("id"));

    const checkbox = screen.getByRole("checkbox", { name: CONSENT_LABEL }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(lastCall(onConsentChange)).toEqual({ feeRuleId: "rule_1", language: "en" });
    expect(feeConsentBodyOf(lastCall(onConsentChange) ?? null, [FISIKA])).toMatchObject({
      shownLanguage: "en",
    });
  });

  it("tells of the coming change and still binds the rule in force", async () => {
    stubFeeRoute(PC2_RULE, {
      id: "rule_next",
      basisPoints: 250,
      flatAmount: 0,
      minimumFeeAmount: null,
      maximumFeeAmount: null,
      currency: "IDR",
      effectiveFrom: "2027-01-03T08:00:00.000Z",
    });
    const { onConsentChange } = renderConsent([FISIKA]);

    const checkbox = await screen.findByRole("checkbox", { name: CONSENT_LABEL });

    expect(screen.getByRole("status").textContent).toContain(
      "Biaya layanan Lombakita berubah mulai 3 Januari 2027 pukul 15.00 WIB menjadi 2,5%. Setelah lomba terbit, setujui biaya baru di halaman lomba agar pendaftaran berbayar tetap dibuka setelah waktu itu.",
    );

    const startTime = screen.getByText("3 Januari 2027 pukul 15.00 WIB");
    expect(startTime.tagName).toBe("TIME");

    fireEvent.click(checkbox);

    expect(lastCall(onConsentChange)).toEqual({ feeRuleId: "rule_1", language: "id" });
  });

  it("does not name the cabang when the competition holds one cabang", async () => {
    stubFeeRoute(PC2_RULE);
    renderConsent([FISIKA], vi.fn<ConsentCallback>(), 1);

    await screen.findByRole("checkbox", { name: CONSENT_LABEL });

    expect(screen.queryByText("Cabang Fisika")).toBeNull();
    expect(screen.getByText("Gelombang 1")).toBeTruthy();
    expect(rowValue("Dibayar peserta")).toBe(asText(50000));
  });

  it("shows one breakdown per wave with the end of each wave", async () => {
    stubFeeRoute(PC2_RULE);
    renderConsent([FISIKA_TWO_WAVES]);

    await screen.findByRole("checkbox", { name: CONSENT_LABEL });

    expect(screen.getByText("Gelombang 1")).toBeTruthy();
    expect(screen.getByText("Gelombang 2")).toBeTruthy();
    expect(screen.getByText("sampai 2 Februari 2027")).toBeTruthy();
    expect(screen.getByText("sampai pendaftaran ditutup")).toBeTruthy();
    // One table for the cabang, one row per wave.
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(columnValues("Dibayar peserta")).toEqual([asText(50000), asText(75000)]);
    expect(columnValues("Biaya layanan Lombakita")).toEqual([asText(1250), asText(1875)]);
    expect(columnValues("Sisa setelah biaya layanan")).toEqual([asText(48750), asText(73125)]);
  });

  it("builds the publish body from the rule and the waves it showed", () => {
    expect(feeConsentBodyOf({ feeRuleId: "rule_1", language: "en" }, [FISIKA_TWO_WAVES])).toEqual({
      feeDisclosureAcknowledged: true,
      feeRuleId: "rule_1",
      shownLanguage: "en",
      shownWaves: [
        { categoryId: "cat_2", wavePosition: 0, amount: 50000, endsOn: "2027-02-02" },
        { categoryId: "cat_2", wavePosition: 1, amount: 75000, endsOn: null },
      ],
    });
    expect(feeConsentBodyOf(null, [FISIKA_TWO_WAVES])).toEqual({
      feeDisclosureAcknowledged: false,
    });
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
    const onConsentChange = vi.fn<ConsentCallback>();
    const { rerender } = renderConsent([FISIKA], onConsentChange);
    fireEvent.click(await screen.findByRole("checkbox", { name: CONSENT_LABEL }));
    expect(lastCall(onConsentChange)).toEqual({ feeRuleId: "rule_1", language: "id" });

    rerender(
      <PaidPublishConsent
        competitionId="comp_1"
        paidCabang={[
          { id: "cat_2", title: "Fisika", waves: [{ position: 0, amount: 60000, endDate: null }] },
        ]}
        cabangCount={2}
        onConsentChange={onConsentChange}
      />,
    );

    await waitFor(() => expect(lastCall(onConsentChange)).toBeNull());
    const checkbox = screen.getByRole("checkbox", { name: CONSENT_LABEL }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(within(document.body).getByText("Cabang Fisika")).toBeTruthy();
  });

  it("asks again when a later wave amount changes", async () => {
    stubFeeRoute(PC2_RULE);
    const onConsentChange = vi.fn<ConsentCallback>();
    const { rerender } = renderConsent([FISIKA_TWO_WAVES], onConsentChange);
    fireEvent.click(await screen.findByRole("checkbox", { name: CONSENT_LABEL }));
    expect(lastCall(onConsentChange)).toEqual({ feeRuleId: "rule_1", language: "id" });

    rerender(
      <PaidPublishConsent
        competitionId="comp_1"
        paidCabang={[
          {
            id: "cat_2",
            title: "Fisika",
            waves: [
              { position: 0, amount: 50000, endDate: "2027-02-02" },
              { position: 1, amount: 80000, endDate: null },
            ],
          },
        ]}
        cabangCount={2}
        onConsentChange={onConsentChange}
      />,
    );

    await waitFor(() => expect(lastCall(onConsentChange)).toBeNull());
    const checkbox = screen.getByRole("checkbox", { name: CONSENT_LABEL }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
  });

  it("shows the fee breakdown as cards on a phone", async () => {
    stubFeeRoute(PC2_RULE);
    renderConsent([FISIKA]);

    await screen.findByRole("checkbox", { name: CONSENT_LABEL });

    expect(document.querySelector(".ui-table-frame")?.getAttribute("data-stacked")).toBe("true");
  });
});
