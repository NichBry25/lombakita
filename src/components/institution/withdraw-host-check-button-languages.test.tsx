// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { WithdrawHostCheckButton } from "./withdraw-host-check-button";

vi.mock("next/navigation", () => ({ usePathname: () => "/institution/seed-academy" }));

const fetchStub = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

const answerWith = (status: number, body: unknown) => {
  fetchStub.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
};

const BUTTON_NAMES = { id: "Tarik Permintaan", en: "Withdraw request" } as const;

const openConfirm = (language: AppLanguage) => {
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <WithdrawHostCheckButton
          institutionSlug="seed-academy"
          competitionId="competition-1"
          expectedUserId="u1"
          onWithdrawn={() => {}}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: BUTTON_NAMES[language] }));
  return screen.getByRole("alertdialog");
};

const withdraw = (language: AppLanguage) => {
  const dialog = openConfirm(language);
  fireEvent.click(within(dialog).getByRole("button", { name: BUTTON_NAMES[language] }));
};

beforeEach(() => {
  vi.stubGlobal("fetch", fetchStub);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("withdrawing a check request in English", () => {
  it("asks before it withdraws", () => {
    const dialog = openConfirm("en");

    expect(within(dialog).getByText("Withdraw this request?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Staff will not check this draft anymore. After you withdraw the request, you can change the draft and send it to be checked again.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Withdraw request" })).toBeTruthy();
  });

  it("says that the request was withdrawn", async () => {
    answerWith(200, {});

    withdraw("en");

    expect(
      await screen.findByText("Request withdrawn. You can change the draft again."),
    ).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  const REFUSALS: [string, string, string][] = [
    [
      "host_check_not_pending",
      "Permintaan ini sudah tidak menunggu keputusan. Muat ulang halaman.",
      "This request is no longer waiting for a decision. Reload the page.",
    ],
    ["competition_not_found", "Lomba tidak ditemukan.", "Competition not found."],
    [
      "a_code_without_a_sentence",
      "Permintaan gagal ditarik. Coba lagi.",
      "Could not withdraw the request. Try again.",
    ],
  ];

  const CASES = REFUSALS.flatMap(([code, indonesian, english]) => [
    { code, language: "id" as const, sentence: indonesian },
    { code, language: "en" as const, sentence: english },
  ]);

  it.each(CASES)("$code in $language", async ({ code, language, sentence }) => {
    answerWith(409, { error: { code, message: "x" } });

    withdraw(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["id", "Gagal mengirim permintaan karena gangguan koneksi."],
    ["en", "Could not send the request because of a connection problem."],
  ] as const)("a lost connection in %s", async (language, sentence) => {
    fetchStub.mockRejectedValue(new Error("offline"));

    withdraw(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("a sentence any route can send, on the withdrawal in English", () => {
  it("reads in English", async () => {
    answerWith(401, { error: { code: "unauthenticated" } });

    withdraw("en");

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
