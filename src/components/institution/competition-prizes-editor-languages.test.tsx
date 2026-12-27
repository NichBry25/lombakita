// @vitest-environment jsdom
//
// The prizes of a branch read the language of the page.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionPrizesEditor } from "./competition-prizes-editor";
import {
  CompetitionEditorPartsContext,
  type CompetitionEditorPart,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

const STORED_PRIZE = {
  id: "prize_1",
  rankLabel: "Juara 1",
  title: "Medali Emas",
  cashAmount: "100000.00",
  isCertificate: true,
  description: null,
};

const reportPart = vi.fn<ReportCompetitionEditorPart>();

beforeEach(() => {
  reportPart.mockClear();
});

const okJson = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });

const refusedWith = (code: string): Response =>
  new Response(JSON.stringify({ error: { code } }), { status: 409 });

const stubRoutes = ({
  list = () => okJson({ prizes: [STORED_PRIZE], locked: false }),
  save = () => okJson({ ok: true }),
}: {
  list?: () => Response;
  save?: () => Response;
} = {}) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT" ? save() : list(),
    ),
  );
};

const mountEditor = async (
  language: AppLanguage = "en",
  onLockReasonChange?: (reason: string | null) => void,
) => {
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionPrizesEditor
            competitionId="comp_1"
            expectedUserId="org_1"
            categoryId="cat_1"
            categoryTitle="Biologi"
            onLockReasonChange={onLockReasonChange}
          />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  await act(async () => {});
};

const prizesPart = (): CompetitionEditorPart => {
  const reports = reportPart.mock.calls.filter(([key]) => key === "prizes:cat_1");
  const part = reports[reports.length - 1]?.[1];
  if (!part) throw new Error("the prizes editor reported no part");
  return part;
};

const save = async (): Promise<CompetitionPartSaveResult> => {
  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await prizesPart().save();
  });
  if (!result) throw new Error("the save gave no result");
  return result;
};

const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("the prizes in English", () => {
  it("names the fields of a stored prize and deletes it", async () => {
    stubRoutes();

    await mountEditor();

    expect(prizesPart().label).toBe("Prizes of branch Biologi");
    expect(screen.getByLabelText("Rank (for example First place)")).toBeTruthy();
    expect(screen.getByLabelText(/^Prize name/)).toBeTruthy();
    expect(screen.getByLabelText(/^Cash amount \(Rp\)/)).toBeTruthy();
    expect(screen.getByLabelText("Includes a certificate")).toBeTruthy();
    expect(screen.getByLabelText("Description")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete prize 1" }));
    expect(screen.queryByRole("button", { name: "Delete prize 1" })).toBeNull();
  });

  it("adds a prize and asks for its title, then for its reward", async () => {
    stubRoutes({ list: () => okJson({ prizes: [], locked: false }) });
    await mountEditor();

    fireEvent.click(screen.getByRole("button", { name: "Add prize" }));
    type("Description", "Trophy");
    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Check the prize details, then try again. Every prize needs a title.",
    });

    type(/^Prize name/, "Gold");
    expect(await save()).toEqual({
      ok: false,
      errorMessage:
        "Check the prize details, then try again. Every prize needs a cash amount or a certificate.",
    });
  });

  it("says that there are no prizes on a locked empty list", async () => {
    stubRoutes({ list: () => okJson({ prizes: [], locked: true }) });

    await mountEditor();

    expect(screen.getByText("No prizes yet.")).toBeTruthy();
  });

  it("shows a locked prize with its certificate and its amount", async () => {
    stubRoutes({ list: () => okJson({ prizes: [STORED_PRIZE], locked: true }) });

    await mountEditor();

    expect(screen.getByText("Certificate")).toBeTruthy();
    expect(screen.getByText(/100,000/)).toBeTruthy();
  });

  it.each([
    [{ locked: true }, "Prizes cannot be changed after the competition is published."],
    [
      { locked: true, correctionsOnly: true },
      "After the competition is published, you can only add prizes, raise their amounts or correct their titles.",
    ],
  ])("hands the reason of the lock %o to the branch row", async (lock, reason) => {
    stubRoutes({ list: () => okJson({ prizes: [STORED_PRIZE], ...lock }) });
    const onLockReasonChange = vi.fn();

    await mountEditor("en", onLockReasonChange);

    expect(onLockReasonChange).toHaveBeenLastCalledWith(reason);
  });

  it("names the floor of a stored amount in the English form", async () => {
    stubRoutes({
      list: () => okJson({ prizes: [STORED_PRIZE], locked: true, correctionsOnly: true }),
    });
    await mountEditor();

    type(/^Cash amount/, "5");

    expect(document.querySelector(".form-error")?.textContent).toMatch(
      /^The prize amount cannot be lower than .*100,000.*\.$/,
    );
  });

  it("says that it could not load, in the toast and in place", async () => {
    stubRoutes({ list: () => refusedWith("forbidden") });

    await mountEditor();

    expect(screen.getByText("Could not load the prizes.")).toBeTruthy();
    expect(
      screen.getByText("Could not load the prizes. Reload the page, then try again."),
    ).toBeTruthy();
  });

  it("says that the save could not be sent", async () => {
    stubRoutes({
      save: () => {
        throw new TypeError("offline");
      },
    });
    await mountEditor();
    type("Description", "Trophy");

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Could not save the prizes because of a connection problem.",
    });
  });
});

describe("every refusal in both languages", () => {
  it.each([
    [
      "forbidden",
      "Anda tidak memiliki akses ke lomba institusi ini.",
      "You do not have access to the competitions of this institution.",
    ],
    [
      "competition_prizes_invalid_payload",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    [
      "competition_prizes_invalid_value",
      "Periksa data hadiah lalu coba lagi.",
      "Check the prize details, then try again.",
    ],
    [
      "competition_prizes_locked_after_publish",
      "Hadiah tidak dapat diubah setelah lomba terbit.",
      "Prizes cannot be changed after the competition is published.",
    ],
    [
      "competition_prizes_held_by_registrations",
      "Hadiah tidak dapat diubah karena lomba ini masih memiliki pendaftar aktif. Hubungi tim Lombakita.",
      "Prizes cannot be changed because this competition still has active registered participants. Contact Lombakita staff.",
    ],
    [
      "competition_organizer_contact_missing",
      "Tambahkan minimal satu kontak panitia sebelum menyimpan.",
      "Add at least one committee contact before you save.",
    ],
    [
      "competition_changed_during_edit",
      "Lomba ini baru saja diubah atau diterbitkan. Muat ulang halaman lalu coba lagi.",
      "This competition was just changed or published. Reload the page, then try again.",
    ],
    [
      "competition_public_edit_blocked_trust_removed",
      "Status tepercaya akun Anda dicabut staf, jadi isi lomba yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
      "Staff removed the trusted status of your account, so you cannot change the content of a published competition. You can still manage contacts, announcements, proofs of transfer and results.",
    ],
    ["no_such_code", "Gagal menyimpan hadiah. Coba lagi.", "Could not save the prizes. Try again."],
  ])("answers %s", async (code, indonesian, english) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      stubRoutes({ save: () => refusedWith(code) });
      await mountEditor(language);
      fireEvent.click(document.querySelector<HTMLButtonElement>(".list-editor-add button")!);
      fireEvent.change(document.getElementById("prize-title-cat_1-1")!, {
        target: { value: "Perak" },
      });
      fireEvent.click(document.getElementById("prize-cert-cat_1-1")!);

      expect(await save()).toEqual({ ok: false, errorMessage: sentence });
      cleanup();
    }
  });
});

describe("a sentence any route can send, on the prizes in English", () => {
  it("reads in English when the save is refused", async () => {
    stubRoutes({ save: () => refusedWith("unauthenticated") });
    await mountEditor("en");

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Your session has ended. Sign in again, then try again.",
    });
    cleanup();
  });
});

describe("a branch that is gone", () => {
  const GONE = {
    id: "Cabang tidak ditemukan di lomba ini.",
    en: "The branch was not found in this competition.",
  };
  const goneAnswer = () => refusedWith("competition_category_not_found");

  it.each(["id", "en"] as const)("is named by a refused save in %s", async (language) => {
    stubRoutes({ save: goneAnswer });
    await mountEditor(language);
    type(language === "id" ? "Deskripsi" : "Description", "Trophy");

    expect(await save()).toEqual({ ok: false, errorMessage: GONE[language] });
  });

  it.each(["id", "en"] as const)("is named by a refused load in %s", async (language) => {
    stubRoutes({ list: goneAnswer });

    await mountEditor(language);

    expect(screen.getByText(GONE[language])).toBeTruthy();
  });

  it.each([
    ["id", "Gagal memuat hadiah."],
    ["en", "Could not load the prizes."],
  ] as const)("is not named by a load refused for another code in %s", async (language, shown) => {
    stubRoutes({ list: () => refusedWith("no_such_code") });

    await mountEditor(language);

    expect(screen.getByText(shown)).toBeTruthy();
  });

  it.each([
    ["id", "Gagal menyimpan hadiah. Coba lagi."],
    ["en", "Could not save the prizes. Try again."],
  ] as const)("leaves a code without a sentence general in %s", async (language, shown) => {
    stubRoutes({ save: () => refusedWith("no_such_code") });
    await mountEditor(language);
    type(language === "id" ? "Deskripsi" : "Description", "Trophy");

    expect(await save()).toEqual({ ok: false, errorMessage: shown });
  });
});
