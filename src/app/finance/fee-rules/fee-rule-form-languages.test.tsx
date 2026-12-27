// @vitest-environment jsdom
//
// The form of a new fee rule and the page that holds it, in English. The form is opened by its own
// button inside the real language provider and pop-up provider. fetch is the only stub.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.TZ = "America/New_York";
});

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { FEE_RULE_WORDS } from "@/lib/language/words/fee-rule-words";
import { readRequestLanguage } from "@/server/language/request-language";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: async () => ({ user: { id: "ops-1" } }),
}));
vi.mock("@/server/finance/fee-rule-service", () => ({ listFeeRules: async () => [] }));
vi.mock("@/server/finance/fee-rule-audience", () => ({
  countFeeRuleConsents: vi.fn(),
  listInstitutionsAskedByRule: vi.fn(),
}));
vi.mock("./fee-rule-tables", () => ({ FeeRuleTables: () => null }));

import { NewFeeRuleButton } from "./new-fee-rule-button";
import FinanceFeeRulesPage from "./page";

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T08:00:30.000Z"));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const openForm = (language: AppLanguage = "en") => {
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <NewFeeRuleButton />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  const words = FEE_RULE_WORDS[language].newRule;
  fireEvent.click(screen.getByRole("button", { name: words.title }));
};

const theForm = () => document.getElementById("fee-rule-form") as HTMLFormElement;

const typeInto = (id: string, value: string) => {
  fireEvent.change(document.getElementById(id) as HTMLElement, { target: { value } });
};

const saveForm = (language: AppLanguage) => {
  typeInto("fee-rule-effective-from", "2027-01-03T15:01");
  const words = FEE_RULE_WORDS[language].newRule;
  fireEvent.click(screen.getByRole("button", { name: words.save }));
};

const chooseInstitutionScope = () => {
  fireEvent.click(document.getElementById("fee-rule-scope") as HTMLElement);
  fireEvent.click(screen.getByRole("option", { name: "A specific institution" }));
};

const textsOf = (selector: string): string[] =>
  [...theForm().querySelectorAll(selector)].map((element) => element.textContent ?? "");

describe("the form of a new fee rule on an English page", () => {
  it("names the pop-up, its fields and its helps", () => {
    openForm();

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading").textContent).toBe("Create a new rule");
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Scope of the fee rule/ }).textContent).toContain(
      "Global (all institutions)",
    );
    expect(screen.getByRole("combobox", { name: /Currency of the fee rule/ })).toBeTruthy();
    for (const label of [
      /^Scope/,
      /^Currency/,
      /^Rate \(basis points\)/,
      /^Flat fee/,
      /^Minimum fee/,
      /^Maximum fee/,
      /^In force from \(WIB\)/,
    ]) {
      expect(textsOf("label").some((text) => label.test(text))).toBe(true);
    }
    expect(textsOf(".form-help")).toEqual([
      "An institution rule overrides the global rule when both are in force.",
      "100 basis points = 1%. The value you typed is 2.5%.",
      "Added on top of the percentage part.",
      "Leave it empty if there is no lower limit.",
      "Leave it empty if there is no upper limit.",
      "No earlier than 3 January 2027 at 15:01 WIB.",
    ]);
  });

  it("asks for the institution of an institution rule", () => {
    openForm();

    chooseInstitutionScope();

    expect(screen.getByLabelText(/^Institution ID/)).toBeTruthy();
    expect(
      screen.getByText("An ID that matches no institution is refused when you save."),
    ).toBeTruthy();
  });

  it("previews a sale with the amounts of both sides", () => {
    openForm();

    expect(
      screen.getByText(
        "On a sale of IDR 100,000: the platform receives IDR 2,500, the institution receives IDR 97,500.",
      ),
    ).toBeTruthy();
  });

  it("warns that a rate takes the whole payment", () => {
    openForm();

    typeInto("fee-rule-basis-points", "10000");

    expect(
      screen.getByText(
        "This rate takes the whole payment. The institution receives nothing from its own sales, so this rule will be refused when you save it.",
      ),
    ).toBeTruthy();
  });

  it("says that the rule is saved", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 200 }));
    openForm();

    saveForm("en");

    expect(await screen.findByText("Fee rule saved.")).toBeTruthy();
  });

  it("says that the connection broke", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    openForm();

    saveForm("en");

    expect(await screen.findByText("Something went wrong with the network.")).toBeTruthy();
  });
});

const REFUSALS: [string, string, string][] = [
  [
    "fee_rule_takes_entire_payment",
    "Tarif ini mengambil seluruh pembayaran. Institusi tidak menerima apa pun dari penjualannya sendiri, jadi aturan ini ditolak.",
    "This rate takes the whole payment. The institution receives nothing from its own sales, so this rule is refused.",
  ],
  [
    "fee_rule_terms_invalid",
    "Nilai aturan tidak valid. Setiap nominal harus bilangan bulat dan tidak boleh negatif.",
    "The values of the rule are not valid. The rate and every amount must be a whole number of zero or more, the rate cannot be above 10,000 basis points and the minimum fee cannot be above the maximum fee.",
  ],
  [
    "fee_rule_effective_window_invalid",
    "Tanggal dan jam mulai wajib diisi, dan aturan baru tidak memiliki tanggal berakhir.",
    "The start date and time are required, and a new rule has no end date.",
  ],
  [
    "fee_rule_currency_unsupported",
    "Mata uang ini belum didukung.",
    "This currency is not supported yet.",
  ],
  [
    "fee_rule_institution_not_found",
    "Institusi tidak ditemukan. Periksa kembali ID institusi.",
    "Institution not found. Check the institution ID.",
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
];

const SERVER_START_REFUSAL =
  "Aturan biaya baru berlaku paling cepat 14 hari setelah disimpan, agar penyelenggara sempat menyetujui.";

const ENGLISH_START_REFUSAL =
  "A new fee rule starts no earlier than 14 days after you save it, so that organizers have time to approve it.";

describe("every refusal in both languages", () => {
  const driveInBothLanguages = async (
    error: { code: string; message?: string },
    indonesian: string,
    english: string,
  ) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error }), { status: 422 }));
      openForm(language);
      saveForm(language);
      expect(await within(screen.getByRole("dialog")).findByText(sentence)).toBeTruthy();
      cleanup();
    }
  };

  it("covers every code that has a sentence", () => {
    const words = FEE_RULE_WORDS.id.form;
    const covered = [...REFUSALS.map(([code]) => code), "fee_rule_start_too_early"];

    expect(covered.sort()).toEqual(
      Object.keys({ ...words.refusals, ...words.operatorRefusals }).sort(),
    );
  });

  it.each(REFUSALS)("%s", async (code, indonesian, english) => {
    await driveInBothLanguages({ code, message: "server prose" }, indonesian, english);
  });

  it("fee_rule_start_too_early without its date is worded in English", async () => {
    const serverWords = `${SERVER_START_REFUSAL} Paling cepat sekarang 3 Januari 2027 pukul 15.01 WIB.`;

    await driveInBothLanguages(
      { code: "fee_rule_start_too_early", message: serverWords },
      serverWords,
      ENGLISH_START_REFUSAL,
    );
  });

  it("fee_rule_start_too_early with no words of the server", async () => {
    await driveInBothLanguages(
      { code: "fee_rule_start_too_early" },
      SERVER_START_REFUSAL,
      ENGLISH_START_REFUSAL,
    );
  });

  it("a code without a sentence", async () => {
    await driveInBothLanguages(
      { code: "unlisted_code" },
      "Aturan gagal disimpan. Coba lagi.",
      "Could not save the rule. Try again.",
    );
  });
});

describe("the fee rules page in English", () => {
  it("names the page and describes it", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const markup = renderToStaticMarkup(await FinanceFeeRulesPage());

    expect(markup).toContain(">Platform fee rules</h1>");
    expect(markup).toContain(
      "The commission rate of the platform, in force from the set date and time (WIB). A new rate is recorded as a new rule that replaces the old rule from its start time.",
    );
  });
});

describe("a refusal that any route can send, on a new fee rule", () => {
  it.each([
    ["id", "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi."],
    ["en", "Your session has ended. Sign in again, then try again."],
  ] as const)("is said in %s", async (language, sentence) => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: "unauthenticated" } }), { status: 401 }),
    );
    openForm(language);

    saveForm(language);

    expect(await within(screen.getByRole("dialog")).findByText(sentence)).toBeTruthy();
  });
});
