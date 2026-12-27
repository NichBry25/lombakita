// @vitest-environment jsdom
//
// The payment window section of the competition editor reads the language of the page.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionFeeSection } from "./competition-fee-section";
import {
  CompetitionEditorPartsContext,
  type CompetitionEditorPart,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

const PAID_ONE = { categories: [{ feeState: "stated", feeWaves: [{ amount: 1, endsOn: null }] }] };
const PAID_TWO = {
  categories: [...PAID_ONE.categories, { feeState: "free", feeWaves: [] }],
};
const FREE_ONE = { categories: [{ feeState: "free", feeWaves: [] }] };
const FREE_TWO = { categories: [...FREE_ONE.categories, ...FREE_ONE.categories] };

const reportPart = vi.fn<ReportCompetitionEditorPart>();

beforeEach(() => {
  reportPart.mockClear();
});

const okJson = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });

const refusedWith = (code: string): Response =>
  new Response(JSON.stringify({ error: { code } }), { status: 409 });

const stubRoutes = ({
  categories = PAID_ONE,
  fee = () => okJson({ pricing: { paymentWindowDays: 3 } }),
  save = () => okJson({ ok: true }),
}: {
  categories?: unknown;
  fee?: () => Response;
  save?: () => Response;
}) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH") return save();
      return String(input).endsWith("/categories") ? okJson(categories) : fee();
    }),
  );
};

const mountSection = async (language: AppLanguage = "en") => {
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionFeeSection
            competitionId="comp_1"
            expectedUserId="org_1"
            cabangStepHref="/b"
          />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
};

const save = async (): Promise<CompetitionPartSaveResult> => {
  const reports = reportPart.mock.calls.filter(([key]) => key === "fee");
  const part: CompetitionEditorPart | null | undefined = reports[reports.length - 1]?.[1];
  if (!part) throw new Error("the fee section reported no part");
  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await part.save();
  });
  if (!result) throw new Error("the save gave no result");
  return result;
};

describe("the payment window in English", () => {
  it("names the field, its unit and the note of one branch", async () => {
    stubRoutes({});

    await mountSection();

    expect(screen.getByRole("heading", { name: "Registration fee" })).toBeTruthy();
    expect(screen.getByLabelText(/^Payment deadline/)).toBeTruthy();
    expect(screen.getByText("days")).toBeTruthy();
    expect(document.body.textContent).toContain(
      "Prices are set per fee period in the Details and participants section. Here you set the payment deadline.",
    );
    expect(document.body.textContent).toContain(
      "A participant who has not paid and sent a proof of transfer by this deadline loses their registration.",
    );
    fireEvent.change(screen.getByLabelText(/^Payment deadline/), { target: { value: "1" } });
    expect(screen.getByText("day")).toBeTruthy();
  });

  it("gives the note of several branches", async () => {
    stubRoutes({ categories: PAID_TWO });

    await mountSection();

    expect(document.body.textContent).toContain(
      "Prices are set per fee period in each branch. Here you set the payment deadline.",
    );
  });

  it.each([
    [
      FREE_ONE,
      "This competition is free. The registration fee is set in the Details and participants section.",
    ],
    [
      FREE_TWO,
      "All branches are free. The registration fee is set per branch in the Details and participants section.",
    ],
  ])("says that nothing is paid, with the step as a link", async (categories, line) => {
    stubRoutes({ categories });

    await mountSection();

    const link = screen.getByRole("link", { name: "Details and participants" });
    expect(link.parentElement?.textContent).toBe(line);
  });

  it.each([
    ["forbidden", "You do not have access to set the registration fee."],
    ["no_such_code", "Could not load the registration fee. Reload the page, then try again."],
  ])("says why the section could not load after %s", async (code, sentence) => {
    stubRoutes({ fee: () => refusedWith(code) });

    await mountSection();

    expect(screen.getByRole("heading", { name: "Registration fee" })).toBeTruthy();
    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it("says in English that the save could not be sent", async () => {
    stubRoutes({
      save: () => {
        throw new TypeError("offline");
      },
    });
    await mountSection();

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Could not save the registration fee because of a connection problem.",
    });
  });
});

describe("every refusal in both languages", () => {
  it.each([
    [
      "competition_frozen",
      "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
    [
      "competition_organizer_contact_missing",
      "Tambahkan minimal satu kontak panitia sebelum menyimpan.",
      "Add at least one committee contact before you save.",
    ],
    ["competition_not_found", "Lomba tidak ditemukan.", "Competition not found."],
    [
      "forbidden",
      "Anda tidak punya akses untuk mengatur biaya pendaftaran.",
      "You do not have access to set the registration fee.",
    ],
    [
      "competition_invalid_value",
      "Periksa biaya, mata uang, dan batas waktu pembayaran lalu coba lagi.",
      "Check the fee, the currency and the payment deadline, then try again.",
    ],
    [
      "competition_fee_locked_after_publish",
      "Biaya pendaftaran tidak dapat diubah setelah lomba terbit.",
      "The registration fee cannot be changed after the competition is published.",
    ],
    [
      "competition_fee_blocked_active_registrations",
      "Biaya pendaftaran tidak dapat diubah karena lomba ini masih memiliki pendaftar aktif. Hubungi tim Lombakita.",
      "The registration fee cannot be changed because this competition still has active registered participants. Contact Lombakita staff.",
    ],
    [
      "competition_changed_during_edit",
      "Lomba ini baru saja diubah atau diterbitkan. Muat ulang halaman lalu coba lagi.",
      "This competition was just changed or published. Reload the page, then try again.",
    ],
    [
      "competition_institution_not_verified",
      "Institusi harus terverifikasi sebelum dapat memungut biaya pendaftaran. Lomba gratis tetap dapat dipublikasikan.",
      "The institution must be verified before it can charge a registration fee. Free competitions can still be published.",
    ],
    [
      "payment_instructions_missing",
      "Informasi pembayaran institusi belum diisi. Pemilik institusi mengisinya di Pengaturan.",
      "The payment details of the institution are not filled in yet. The institution owner fills them in under Settings.",
    ],
    [
      "fee_rule_not_in_force",
      "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
      "The Lombakita service fee rate is not set up yet, so paid registration cannot be turned on yet. Contact Lombakita staff.",
    ],
    [
      "competition_fee_disclosure_required",
      "Setujui rincian biaya layanan Lombakita sebelum mengaktifkan pendaftaran berbayar.",
      "Approve the Lombakita service fee details before you turn on paid registration.",
    ],
    [
      "competition_fee_not_enabled",
      "Biaya pendaftaran belum aktif.",
      "The registration fee is not active yet.",
    ],
    [
      "no_such_code",
      "Biaya pendaftaran gagal disimpan. Coba lagi.",
      "Could not save the registration fee. Try again.",
    ],
  ])("answers %s", async (code, indonesian, english) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      stubRoutes({ save: () => refusedWith(code) });
      await mountSection(language);

      expect(await save()).toEqual({ ok: false, errorMessage: sentence });
      cleanup();
    }
  });
});

describe("the wait for the payment window in both languages", () => {
  it.each([
    ["id", "Memuat biaya pendaftaran"],
    ["en", "Loading the registration fee"],
  ] as const)("is named in %s", async (language, name) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );

    await mountSection(language);

    expect(screen.getByLabelText(name)).toBeTruthy();
  });
});

describe("a sentence any route can send, on the fee section in English", () => {
  it("reads in English when the save is refused", async () => {
    stubRoutes({ save: () => refusedWith("unauthenticated") });
    await mountSection("en");

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Your session has ended. Sign in again, then try again.",
    });
    cleanup();
  });

  it("reads in English when the section cannot load", async () => {
    stubRoutes({ fee: () => refusedWith("unauthenticated") });

    await mountSection("en");

    expect(screen.getByText("Your session has ended. Sign in again, then try again.")).toBeTruthy();
    cleanup();
  });
});
