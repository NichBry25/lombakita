// @vitest-environment jsdom
//
// The cancellation of a scheduled fee rule, in both languages, inside the real language provider
// and pop-up provider. fetch is the only stub.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { FEE_RULE_WORDS } from "@/lib/language/words/fee-rule-words";
import { CancelFeeRuleButton } from "./cancel-fee-rule-button";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const openConfirm = (language: AppLanguage) => {
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CancelFeeRuleButton ruleId="rule_1" />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  const { button } = FEE_RULE_WORDS[language].cancel;
  fireEvent.click(screen.getByRole("button", { name: button }));
};

const theDialog = () => screen.getByRole("alertdialog");

const pressMainAction = (language: AppLanguage) => {
  const { button } = FEE_RULE_WORDS[language].cancel;
  const buttons = [...theDialog().querySelectorAll("button")];
  fireEvent.click(buttons.find((each) => each.textContent === button) as HTMLElement);
};

const answerWith = (answer: () => Promise<Response>) => vi.stubGlobal("fetch", vi.fn(answer));

describe("the cancellation of a fee rule on an English page", () => {
  it("asks in English and offers to go back", () => {
    openConfirm("en");

    const dialog = theDialog();
    expect(within(dialog).getByRole("heading").textContent).toBe("Cancel the scheduled rule?");
    expect(
      within(dialog).getByText(
        "This rule will not take effect. The institutions that were asked to approve it will be told that this change is canceled.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Cancel rule" })).toBeTruthy();
  });

  it("says that the rule is canceled", async () => {
    answerWith(async () => new Response("{}", { status: 200 }));
    openConfirm("en");

    pressMainAction("en");

    expect(await screen.findByText("Rule canceled.")).toBeTruthy();
  });

  it("says that the connection broke", async () => {
    answerWith(async () => {
      throw new Error("offline");
    });
    openConfirm("en");

    pressMainAction("en");

    expect(await screen.findByText("Something went wrong with the network.")).toBeTruthy();
  });
});

const SERVER_WORDS = "Aturan ini tidak bisa dibatalkan.";

const REFUSALS: [string, string, string][] = [
  [
    "fee_rule_cancel_exposes_rule",
    SERVER_WORDS,
    "Canceling this rule would let another rule take effect for an institution less than 14 days after the cancellation, so the institution has no time to approve it.",
  ],
  [
    "fee_rule_cancel_too_late",
    SERVER_WORDS,
    "This rule takes effect in less than 1 hour and cannot be canceled.",
  ],
  [
    "fee_rule_not_cancellable",
    SERVER_WORDS,
    "This rule is already in force or has already been canceled.",
  ],
  [
    "operator_actor_not_found",
    "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
    "Your account was not found. Sign in again to continue.",
  ],
  [
    "operator_actor_not_platform_ops",
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
    "Your account no longer has the role that this action needs.",
  ],
  [
    "operator_actor_suspended",
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
  [
    "operator_actor_conflicted",
    "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.",
    "You cannot act on this institution because your account has requested its verification, been invited to it or been a member of it.",
  ],
  ["unlisted_code", "Aturan gagal dibatalkan. Coba lagi.", "Could not cancel the rule. Try again."],
];

describe("every refusal in both languages", () => {
  const driveInBothLanguages = async (body: unknown, indonesian: string, english: string) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      answerWith(async () => new Response(JSON.stringify(body), { status: 409 }));
      openConfirm(language);
      pressMainAction(language);
      expect(await within(theDialog()).findByText(sentence)).toBeTruthy();
      cleanup();
    }
  };

  it.each(REFUSALS)("%s", async (code, indonesian, english) => {
    await driveInBothLanguages({ error: { code, message: SERVER_WORDS } }, indonesian, english);
  });

  it("an answer with no code", async () => {
    await driveInBothLanguages(
      {},
      "Aturan gagal dibatalkan. Coba lagi.",
      "Could not cancel the rule. Try again.",
    );
  });
});
