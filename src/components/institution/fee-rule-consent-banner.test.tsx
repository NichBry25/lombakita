// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { FeeRuleConsentBanner, type FeeConsentBannerView } from "./fee-rule-consent-banner";

const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: routerRefresh }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const SCHEDULED_VIEW: FeeConsentBannerView = {
  feeRuleId: "rule_g",
  phase: "scheduled",
  startDateText: "3 Januari 2027 pukul 15.00 WIB",
  currentTermsText: "0%",
  newTermsText: "2,5%",
  institutionName: "Komunitas Pena",
};

const STALE_MESSAGE = "Biaya layanan baru saja berubah. Muat ulang halaman lalu periksa lagi.";

const renderBanner = (view: FeeConsentBannerView) =>
  render(
    <UIPrimitivesProvider>
      <FeeRuleConsentBanner view={view} competitionId="comp_1" expectedUserId="user-7" />
    </UIPrimitivesProvider>,
  );

const pressConsentButton = () =>
  fireEvent.click(screen.getByRole("button", { name: "Setujui biaya baru" }));

describe("the fee rule consent banner", () => {
  it("asks before the start with the old and the new fee", () => {
    renderBanner(SCHEDULED_VIEW);

    expect(
      screen.getByText("Biaya layanan Lombakita berubah mulai 3 Januari 2027 pukul 15.00 WIB"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Biaya saat ini 0%. Biaya baru 2,5%. Setujui sebelum 3 Januari 2027 pukul 15.00 WIB agar pendaftaran berbayar tetap dibuka. Persetujuan berlaku untuk semua lomba Komunitas Pena.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Setujui biaya baru" })).toBeTruthy();
  });

  it("says paid sign-ups are paused after the start", () => {
    renderBanner({ ...SCHEDULED_VIEW, phase: "in_force" });

    expect(
      screen.getByText(
        "Pendaftaran berbayar dijeda sejak 3 Januari 2027 pukul 15.00 WIB sampai biaya baru disetujui.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Biaya sebelumnya 0%. Biaya baru 2,5%. Pembayaran yang sudah masuk tidak berubah. Tim yang belum mengirim pendaftaran juga menunggu persetujuan ini. Persetujuan berlaku untuk semua lomba Komunitas Pena.",
      ),
    ).toBeTruthy();
  });

  it("leaves out the old fee when there was none", () => {
    renderBanner({ ...SCHEDULED_VIEW, currentTermsText: null });

    expect(screen.getByText(/^Biaya baru 2,5%\./)).toBeTruthy();
  });

  it("sends the consent as the account it was rendered for, then refreshes", async () => {
    let answer: (response: Response) => void = () => {};
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderBanner(SCHEDULED_VIEW);

    pressConsentButton();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [requestedUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(requestedUrl).toBe("/api/v1/competitions/comp_1/fee-rule-consent");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get(SESSION_USER_HEADER)).toBe("user-7");
    expect(JSON.parse(init.body as string)).toEqual({ feeRuleId: "rule_g", shownLanguage: "id" });
    expect(
      screen.getByRole("button", { name: "Setujui biaya baru" }).getAttribute("aria-busy"),
    ).toBe("true");

    answer(new Response(JSON.stringify({ status: "consented" }), { status: 201 }));

    expect(await screen.findByText("Biaya baru disetujui.")).toBeTruthy();
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("shows the server's words on a stale press", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: { code: "fee_rule_consent_stale", message: STALE_MESSAGE } }),
            { status: 409 },
          ),
      ),
    );
    renderBanner(SCHEDULED_VIEW);

    pressConsentButton();

    expect(await screen.findByText(STALE_MESSAGE)).toBeTruthy();
    expect(routerRefresh).not.toHaveBeenCalled();
  });
});
