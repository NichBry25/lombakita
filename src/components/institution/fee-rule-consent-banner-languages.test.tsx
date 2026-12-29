// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { FeeRuleConsentBanner, type FeeConsentBannerView } from "./fee-rule-consent-banner";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

const START = "3 January 2027 at 15:00 WIB";

const SCHEDULED_VIEW: FeeConsentBannerView = {
  feeRuleId: "rule_g",
  phase: "scheduled",
  startDateText: START,
  currentTermsText: "0%",
  newTermsText: "2.5%",
  institutionName: "Komunitas Pena",
};

const STALE_MESSAGE = "Biaya layanan baru saja berubah. Muat ulang halaman lalu periksa lagi.";

const drawBanner = (language: AppLanguage, view: FeeConsentBannerView = SCHEDULED_VIEW) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <FeeRuleConsentBanner view={view} competitionId="comp_1" expectedUserId="user-7" />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const pressApprove = (language: AppLanguage) => {
  const name = language === "en" ? "Approve the new fee" : "Setujui biaya baru";
  fireEvent.click(screen.getByRole("button", { name }));
};

const stubRefusal = (error: { code: string; message?: string }) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ error }), { status: 409 })),
  );

describe("the fee approval banner in English", () => {
  it("asks before the start with the old and the new fee", () => {
    drawBanner("en");

    expect(screen.getByText(`The Lombakita service fee changes on ${START}`)).toBeTruthy();
    expect(
      screen.getByText(
        `Current fee: 0%. New fee: 2.5%. Approve it before ${START} to keep paid registration open. The approval covers all competitions of Komunitas Pena.`,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve the new fee" })).toBeTruthy();
  });

  it("says that paid registration is paused after the start", () => {
    drawBanner("en", { ...SCHEDULED_VIEW, phase: "in_force" });

    expect(
      screen.getByText(
        `Paid registration has been paused since ${START}. It stays paused until the new fee is approved.`,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Previous fee: 0%. New fee: 2.5%. Payments already received do not change. Teams that have not sent their registration also wait for this approval. The approval covers all competitions of Komunitas Pena.",
      ),
    ).toBeTruthy();
  });

  it.each(["scheduled", "in_force"] as const)("leaves out a missing old fee, %s", (phase) => {
    drawBanner("en", { ...SCHEDULED_VIEW, phase, currentTermsText: null });

    expect(screen.getByText(/^New fee: 2\.5%\./)).toBeTruthy();
  });

  it.each(["en", "id"] as const)("sends %s as the language of the press", (language) => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    drawBanner(language);

    pressApprove(language);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      feeRuleId: "rule_g",
      shownLanguage: language,
    });
  });

  it.each([
    ["en", "New fee approved."],
    ["id", "Biaya baru disetujui."],
  ] as const)("says in %s that the fee was approved", async (language, sentence) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 201 })),
    );
    drawBanner(language);

    pressApprove(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["en", "Something went wrong with the network."],
    ["id", "Terjadi kesalahan jaringan."],
  ] as const)("says in %s that the connection broke", async (language, sentence) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("offline"))),
    );
    drawBanner(language);

    pressApprove(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  const CASES = [
    ["id", "a_code_without_a_sentence", "Persetujuan gagal disimpan. Coba lagi."],
    ["en", "a_code_without_a_sentence", "Could not save the approval. Try again."],
    ["id", "fee_rule_consent_stale", STALE_MESSAGE],
    [
      "en",
      "fee_rule_consent_stale",
      "The service fee has just changed. Reload the page, then check again.",
    ],
    [
      "id",
      "session_user_mismatch",
      "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
    ],
    [
      "en",
      "session_user_mismatch",
      "The session has changed to another account. Reload the page and try again.",
    ],
  ] as const;

  it.each(CASES)("in %s: %s", async (language, code, sentence) => {
    const message = code === "fee_rule_consent_stale" ? STALE_MESSAGE : "Written for the log.";
    stubRefusal({ code, message });
    drawBanner(language);

    pressApprove(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});
