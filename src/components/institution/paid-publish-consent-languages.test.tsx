// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { PaidPublishConsent, type PaidCabang } from "./paid-publish-consent";

afterEach(() => {
  vi.unstubAllGlobals();
});

const RULE = {
  id: "rule_1",
  basisPoints: 250,
  flatAmount: 0,
  minimumFeeAmount: null,
  maximumFeeAmount: null,
  currency: "IDR",
};

const NEXT_RULE = {
  ...RULE,
  id: "rule_next",
  flatAmount: 1000,
  minimumFeeAmount: 5000,
  maximumFeeAmount: 50000,
  effectiveFrom: "2027-01-03T08:00:00.000Z",
};

const FISIKA: PaidCabang = {
  id: "cat_2",
  title: "Fisika",
  waves: [
    { position: 0, amount: 50000, endDate: "2027-02-02" },
    { position: 1, amount: 75000, endDate: null },
  ],
};

const stubFeeRoute = (body: unknown, status = 200) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );

const drawConsent = (language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <PaidPublishConsent
        competitionId="comp_1"
        paidCabang={[FISIKA]}
        cabangCount={2}
        onConsentChange={vi.fn()}
      />
    </LanguageProvider>,
  );

const textOf = (element: Element | null | undefined): string =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();

const columnValues = (header: string): string[] => {
  const headerCell = screen.getByRole("columnheader", { name: header });
  const table = headerCell.closest("table") as HTMLTableElement;
  const columnIndex = [...(headerCell.parentElement?.children ?? [])].indexOf(headerCell);
  return [...table.querySelectorAll("tbody tr")].map((row) => textOf(row.children[columnIndex]));
};

describe("the fee approval at publish in English", () => {
  it("names the loading state", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );

    drawConsent("en");

    expect(screen.getByLabelText("Loading the service fee details")).toBeTruthy();
  });

  it.each([
    ["en", "Could not load the registration fee. Reload the page, then try again."],
    ["id", "Biaya pendaftaran gagal dimuat. Muat ulang halaman lalu coba lagi."],
  ] as const)("says in %s that the fee could not be loaded", async (language, sentence) => {
    stubFeeRoute({}, 500);

    drawConsent(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it("says that no rate is set up", async () => {
    stubFeeRoute({ feeRule: null, scheduledFeeRule: null });

    drawConsent("en");

    expect(
      await screen.findByText(
        "The Lombakita service fee rate is not set up yet, so paid registration cannot be turned on yet. Contact Lombakita staff.",
      ),
    ).toBeTruthy();
  });

  it("reads the breakdown of every fee period, its amounts and its end", async () => {
    stubFeeRoute({ feeRule: RULE, scheduledFeeRule: null });

    drawConsent("en");
    await screen.findByRole("checkbox", { name: "I approve the service fee details above." });

    expect(screen.getByText("Branch Fisika")).toBeTruthy();
    expect(columnValues("Fee period")).toEqual(["Fee period 1", "Fee period 2"]);
    expect(columnValues("Applies")).toEqual(["until 2 February 2027", "until registration closes"]);
    expect(columnValues("Paid by the participant")).toEqual(["Rp 50,000", "Rp 75,000"]);
    expect(columnValues("Lombakita service fee")).toEqual(["Rp 1,250", "Rp 1,875"]);
    expect(columnValues("Received by your institution")).toEqual(["Rp 48,750", "Rp 73,125"]);
    expect(screen.getByRole("region", { name: "Details per registration" })).toBeTruthy();
    expect(
      screen.getByText(
        "Participants' money goes straight into your institution's account. The service fee is recorded as an amount the institution owes Lombakita and is not taken out of the participants' transfers.",
      ),
    ).toBeTruthy();
  });

  it("tells of the coming change with its start and its terms", async () => {
    stubFeeRoute({ feeRule: RULE, scheduledFeeRule: NEXT_RULE });

    drawConsent("en");
    await screen.findByRole("checkbox", { name: "I approve the service fee details above." });

    expect(textOf(screen.getByRole("status"))).toContain(
      "The Lombakita service fee changes from 3 January 2027 at 15:00 WIB to 2.5% + Rp 1,000, minimum Rp 5,000, maximum Rp 50,000. After the competition is published, approve the new fee on the competition page to keep paid registration open after that time.",
    );
    expect(screen.getByText("3 January 2027 at 15:00 WIB").tagName).toBe("TIME");
  });
});
