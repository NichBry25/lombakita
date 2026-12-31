// @vitest-environment jsdom
//
// The stages part of the competition editor reads the language of the page.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionRoundsEditor } from "./competition-rounds-editor";
import {
  CompetitionEditorPartsContext,
  CompetitionScheduleContext,
  type CompetitionPartSaveResult,
  type CompetitionSchedule,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

const SCHEDULE: CompetitionSchedule = {
  mainPoints: [],
  registrationCloses: [],
  resultAnnouncements: [],
  cabangStepHref: "/edit?langkah=2",
  offersSuggestedStages: false,
};

const STORED_ROUND = {
  title: "Babak final",
  platformLabel: null,
  startsAt: null,
  endsAt: null,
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
  list = () => okJson({ rounds: [STORED_ROUND] }),
  save = () => okJson({}),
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

const mountEditor = async (language: AppLanguage = "en") => {
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionScheduleContext.Provider value={SCHEDULE}>
            <CompetitionRoundsEditor competitionId="comp_1" expectedUserId="org_1" />
          </CompetitionScheduleContext.Provider>
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  await act(async () => {});
};

const save = async (): Promise<CompetitionPartSaveResult> => {
  const reports = reportPart.mock.calls.filter(([key]) => key === "rounds");
  const part = reports[reports.length - 1]?.[1];
  if (!part) throw new Error("the stages editor reported no part");
  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await part.save();
  });
  if (!result) throw new Error("the save gave no result");
  return result;
};

describe("the stages in English", () => {
  it("says that it is loading", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );

    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <CompetitionEditorPartsContext.Provider value={reportPart}>
            <CompetitionScheduleContext.Provider value={SCHEDULE}>
              <CompetitionRoundsEditor competitionId="comp_1" expectedUserId="org_1" />
            </CompetitionScheduleContext.Provider>
          </CompetitionEditorPartsContext.Provider>
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    expect(screen.getByText("Loading stages…")).toBeTruthy();
  });

  it("says that it could not load, in the toast and under the line", async () => {
    stubRoutes({ list: () => refusedWith("forbidden") });

    await mountEditor();

    expect(screen.getByText("Could not load the stages.")).toBeTruthy();
    expect(
      screen.getByText("Could not load the stages & timeline. Reload the page, then try again."),
    ).toBeTruthy();
  });

  it("asks for the title of a stage that has other entries", async () => {
    stubRoutes({
      list: () => okJson({ rounds: [{ ...STORED_ROUND, title: "", platformLabel: "Online" }] }),
    });
    await mountEditor();

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Check the stage details, then try again. Every stage needs a title.",
    });
  });

  it("says that the save could not be sent", async () => {
    stubRoutes({
      save: () => {
        throw new TypeError("offline");
      },
    });
    await mountEditor();

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Could not save the stages because of a connection problem.",
    });
  });
});

describe("a stage with an impossible year", () => {
  const misdated = [
    { ...STORED_ROUND, title: "Babak penyisihan", startsAt: "0202-03-10T10:00:00.000Z" },
    { ...STORED_ROUND, endsAt: "0202-03-12T10:00:00.000Z" },
  ];

  it.each([
    ["id", "Periksa tahun pada Babak penyisihan, Babak final. Isi tahun antara 2000 dan 2100."],
    ["en", "Check the year of Babak penyisihan, Babak final. Enter a year between 2000 and 2100."],
  ] as const)("is not sent, and the sentence names its title in %s", async (language, sentence) => {
    stubRoutes({ list: () => okJson({ rounds: misdated }) });
    await mountEditor(language);

    expect(await save()).toEqual({ ok: false, errorMessage: sentence });
    const sends = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PUT");
    expect(sends).toHaveLength(0);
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
      "competition_rounds_invalid_payload",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    [
      "competition_rounds_invalid_value",
      "Periksa data tahapan lalu coba lagi. Tanggal selesai tidak boleh sebelum tanggal mulai.",
      "Check the stage details, then try again. The end date cannot be before the start date.",
    ],
    [
      "competition_rounds_outside_schedule",
      "Periksa tanggal tahapan. Setiap tahapan harus berada di antara Pendaftaran tutup dan Acara berakhir.",
      "Check the stage dates. Every stage must be between “Registration closes” and “Event end”.",
    ],
    [
      "competition_public_edit_blocked_trust_removed",
      "Status tepercaya akun Anda dicabut staf, jadi isi lomba yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
      "Staff removed the trusted status of your account, so you cannot change the content of a published competition. You can still manage contacts, announcements, proofs of transfer and results.",
    ],
    [
      "no_such_code",
      "Gagal menyimpan tahapan. Coba lagi.",
      "Could not save the stages. Try again.",
    ],
  ])("answers %s", async (code, indonesian, english) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      stubRoutes({ save: () => refusedWith(code) });
      await mountEditor(language);

      expect(await save()).toEqual({ ok: false, errorMessage: sentence });
      cleanup();
    }
  });
});

describe("a sentence any route can send, on the stages in English", () => {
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
