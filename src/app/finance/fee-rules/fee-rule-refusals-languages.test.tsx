// @vitest-environment jsdom
//
// The refusals of a fee rule that name a date or a rule, in both languages, inside the real
// language provider and pop-up provider. fetch is the only stub.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.TZ = "America/New_York";
});

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CancelFeeRuleButton } from "./cancel-fee-rule-button";
import { NewFeeRuleButton } from "./new-fee-rule-button";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// The start the form test types is more than 14 days after this moment, so the browser sends it.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T08:00:30.000Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type RefusalError = { code: string; message?: string; details?: unknown };

const refuseWith = (error: RefusalError) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ error }), { status: 409 })),
  );

const inLanguage = (language: AppLanguage, control: React.ReactNode) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>{control}</UIPrimitivesProvider>
    </LanguageProvider>,
  );

const CANCEL_BUTTON = { id: "Batalkan aturan", en: "Cancel rule" } as const;

const sentenceOfCancel = async (
  language: AppLanguage,
  error: RefusalError,
  expected: string,
): Promise<void> => {
  cleanup();
  refuseWith(error);
  inLanguage(language, <CancelFeeRuleButton ruleId="rule_1" />);
  fireEvent.click(screen.getByRole("button", { name: CANCEL_BUTTON[language] }));
  const dialog = screen.getByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: CANCEL_BUTTON[language] }));
  expect(await within(dialog).findByText(expected)).toBeTruthy();
};

const sentenceOfSave = async (
  language: AppLanguage,
  error: RefusalError,
  expected: string,
): Promise<void> => {
  cleanup();
  refuseWith(error);
  inLanguage(language, <NewFeeRuleButton />);
  const open = language === "en" ? "Create a new rule" : "Buat aturan baru";
  fireEvent.click(screen.getByRole("button", { name: open }));
  const start = document.getElementById("fee-rule-effective-from") as HTMLElement;
  fireEvent.change(start, { target: { value: "2027-01-03T15:01" } });
  fireEvent.click(screen.getByRole("button", { name: language === "en" ? "Save" : "Simpan" }));
  expect(await within(screen.getByRole("dialog")).findByText(expected)).toBeTruthy();
};

const SERVER_SENTENCE = "Kalimat dari server.";

// 08:01 UTC is 15:01 WIB, whatever the zone of the reader.
const START = "2027-01-03T08:01:00.000Z";

const exposedRule = (scope: "global" | "institution", terms: Record<string, unknown> = {}) => ({
  exposedRule: {
    scope,
    terms: {
      basisPoints: 250,
      flatAmount: 0,
      minimumFeeAmount: null,
      maximumFeeAmount: null,
      currency: "IDR",
      ...terms,
    },
    effectiveFrom: START,
  },
});

const EVERY_TERM = { flatAmount: 1000, minimumFeeAmount: 5000, maximumFeeAmount: 50000 };

describe("every refusal in both languages", () => {
  it("words a start that is too early with the date of the server", async () => {
    const error = {
      code: "fee_rule_start_too_early",
      message: SERVER_SENTENCE,
      details: { earliestStart: START },
    };

    await sentenceOfSave(
      "id",
      error,
      "Aturan biaya baru berlaku paling cepat 14 hari setelah disimpan, agar penyelenggara sempat menyetujui. Paling cepat sekarang 3 Januari 2027 pukul 15.01 WIB.",
    );
    await sentenceOfSave(
      "en",
      error,
      "A new fee rule starts no earlier than 14 days after you save it, so that organizers have time to approve it. The earliest start now is 3 January 2027 at 15:01 WIB.",
    );
  });

  it("answers a start that is too early without its date", async () => {
    const error = { code: "fee_rule_start_too_early", message: SERVER_SENTENCE };

    await sentenceOfSave("id", error, SERVER_SENTENCE);
    await sentenceOfSave(
      "en",
      error,
      "A new fee rule starts no earlier than 14 days after you save it, so that organizers have time to approve it.",
    );
  });

  it("names the global rule that would take over", async () => {
    const error = {
      code: "fee_rule_cancel_exposes_rule",
      message: SERVER_SENTENCE,
      details: exposedRule("global"),
    };

    await sentenceOfCancel(
      "id",
      error,
      "Membatalkan aturan ini membuat aturan global 2,5% yang mulai 3 Januari 2027 pukul 15.01 WIB berlaku untuk institusi ini kurang dari 14 hari setelah pembatalan, sehingga institusi tidak sempat menyetujui.",
    );
    await sentenceOfCancel(
      "en",
      error,
      "Canceling this rule would let the global rule (2.5%), which starts on 3 January 2027 at 15:01 WIB, take effect for this institution less than 14 days after the cancellation, so the institution has no time to approve it.",
    );
  });

  it("names every term of the rule of the institution", async () => {
    const error = {
      code: "fee_rule_cancel_exposes_rule",
      message: SERVER_SENTENCE,
      details: exposedRule("institution", EVERY_TERM),
    };

    await sentenceOfCancel(
      "id",
      error,
      "Membatalkan aturan ini membuat aturan institusi ini 2,5% + Rp 1.000, minimal Rp 5.000, maksimal Rp 50.000 yang mulai 3 Januari 2027 pukul 15.01 WIB berlaku untuk institusi ini kurang dari 14 hari setelah pembatalan, sehingga institusi tidak sempat menyetujui.",
    );
    await sentenceOfCancel(
      "en",
      error,
      "Canceling this rule would let the rule of this institution (2.5% + Rp 1,000, minimum Rp 5,000, maximum Rp 50,000), which starts on 3 January 2027 at 15:01 WIB, take effect for this institution less than 14 days after the cancellation, so the institution has no time to approve it.",
    );
  });

  it.each([
    [
      "fee_rule_cancel_exposes_rule",
      "Canceling this rule would let another rule take effect for an institution less than 14 days after the cancellation, so the institution has no time to approve it.",
    ],
    [
      "fee_rule_cancel_too_late",
      "This rule takes effect in less than 1 hour and cannot be canceled.",
    ],
    ["fee_rule_not_cancellable", "This rule is already in force or has already been canceled."],
  ])("words %s from its code", async (code, english) => {
    const error = { code, message: SERVER_SENTENCE };

    await sentenceOfCancel("id", error, SERVER_SENTENCE);
    await sentenceOfCancel("en", error, english);
  });

  it("answers a code without a sentence with the fallback", async () => {
    const error = { code: "unlisted_code", message: SERVER_SENTENCE };

    await sentenceOfCancel("id", error, "Aturan gagal dibatalkan. Coba lagi.");
    await sentenceOfCancel("en", error, "Could not cancel the rule. Try again.");
  });
});
