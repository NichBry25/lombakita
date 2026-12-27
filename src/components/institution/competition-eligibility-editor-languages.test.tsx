// @vitest-environment jsdom
//
// The eligibility section reads the language of the page.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionEligibilityEditor } from "./competition-eligibility-editor";
import {
  CompetitionEditorPartsContext,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

const reportPart = vi.fn<ReportCompetitionEditorPart>();

beforeEach(() => {
  reportPart.mockClear();
});

const okJson = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });

const refusedWith = (code: string): Response =>
  new Response(JSON.stringify({ error: { code } }), { status: 409 });

const stubRoutes = (
  load: () => Response = () => okJson({ eligibilityNote: null }),
  save: () => Response = () => okJson({}),
) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT" ? save() : load(),
    ),
  );
};

const mountEditor = async (language: AppLanguage = "en") => {
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionEligibilityEditor competitionId="comp_1" expectedUserId="org_1" />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  await act(async () => {});
};

const save = async (): Promise<CompetitionPartSaveResult> => {
  const reports = reportPart.mock.calls.filter(([key]) => key === "eligibility");
  const part = reports[reports.length - 1]?.[1];
  if (!part) throw new Error("the eligibility editor reported no part");
  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await part.save();
  });
  if (!result) throw new Error("the save gave no result");
  return result;
};

describe("the eligibility section in English", () => {
  it("shows its heading, hint and note field", async () => {
    stubRoutes();

    await mountEditor();

    expect(screen.getByRole("heading", { level: 2, name: "Eligibility" })).toBeTruthy();
    expect(
      screen.getByText("This is descriptive and does not stop anyone from registering."),
    ).toBeTruthy();
    const field = screen.getByLabelText("Eligibility note");
    expect(field.getAttribute("placeholder")).toBe(
      "Example: priority for senior high and vocational school students.",
    );
    fireEvent.change(field, { target: { value: "Siswa SMA" } });
    expect((field as HTMLTextAreaElement).value).toBe("Siswa SMA");
  });

  it("says that it could not load, in the toast and in place", async () => {
    stubRoutes(() => refusedWith("forbidden"));

    await mountEditor();

    expect(screen.getByText("Could not load the eligibility information.")).toBeTruthy();
    expect(
      screen.getByText("Could not load the eligibility. Reload the page, then try again."),
    ).toBeTruthy();
  });

  it("says that the save could not be sent", async () => {
    stubRoutes(undefined, () => {
      throw new TypeError("offline");
    });
    await mountEditor();

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Could not save the information because of a connection problem.",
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
    [
      "forbidden",
      "Anda tidak memiliki akses ke lomba institusi ini.",
      "You do not have access to the competitions of this institution.",
    ],
    [
      "competition_eligibility_invalid_payload",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    [
      "competition_eligibility_invalid_value",
      "Informasi kelayakan terlalu panjang. Persingkat lalu coba lagi.",
      "The eligibility information is too long. Shorten it, then try again.",
    ],
    [
      "competition_changed_during_edit",
      "Lomba ini baru saja diubah atau diterbitkan. Muat ulang halaman lalu coba lagi.",
      "This competition was just changed or published. Reload the page, then try again.",
    ],
    [
      "competition_audience_cannot_be_emptied",
      "Untuk tidak bisa dikosongkan setelah lomba terbit. Biarkan minimal satu pilihan.",
      "“For” cannot be emptied after the competition is published. Keep at least one option.",
    ],
    [
      "competition_public_edit_blocked_trust_removed",
      "Status tepercaya akun Anda dicabut staf, jadi isi lomba yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
      "Staff removed the trusted status of your account, so you cannot change the content of a published competition. You can still manage contacts, announcements, proofs of transfer and results.",
    ],
    [
      "no_such_code",
      "Gagal menyimpan informasi. Coba lagi.",
      "Could not save the information. Try again.",
    ],
  ])("answers %s", async (code, indonesian, english) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      stubRoutes(undefined, () => refusedWith(code));
      await mountEditor(language);

      expect(await save()).toEqual({ ok: false, errorMessage: sentence });
      cleanup();
    }
  });
});

describe("a sentence any route can send, on the eligibility section in English", () => {
  it("reads in English when the save is refused", async () => {
    stubRoutes(undefined, () => refusedWith("unauthenticated"));
    await mountEditor("en");

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Your session has ended. Sign in again, then try again.",
    });
    cleanup();
  });
});
