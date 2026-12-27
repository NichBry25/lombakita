// @vitest-environment jsdom
//
// The requested documents of a competition read the language of the page.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionRequiredDocumentsEditor } from "./competition-required-documents-editor";
import {
  CompetitionEditorPartsContext,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

const STORED = {
  id: "doc_1",
  title: "Kartu pelajar",
  note: null,
  scope: "each_member",
  isLocked: false,
};

const listOf = (overrides: Record<string, unknown> = {}) => ({
  documents: [STORED],
  takesTeams: true,
  listClosed: false,
  addingPausedUntilStart: false,
  ...overrides,
});

const reportPart = vi.fn<ReportCompetitionEditorPart>();

beforeEach(() => {
  reportPart.mockClear();
});

const okJson = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });

const refusedWith = (code: string): Response =>
  new Response(JSON.stringify({ error: { code } }), { status: 409 });

const stubRoutes = ({
  list = () => okJson(listOf()),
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
          <CompetitionRequiredDocumentsEditor competitionId="comp_1" expectedUserId="org_1" />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  await act(async () => {});
};

const save = async (): Promise<CompetitionPartSaveResult> => {
  const reports = reportPart.mock.calls.filter(([key]) => key === "documents");
  const part = reports[reports.length - 1]?.[1];
  if (!part) throw new Error("the documents editor reported no part");
  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await part.save();
  });
  if (!result) throw new Error("the save gave no result");
  return result;
};

describe("the requested documents in English", () => {
  it("shows the heading, the hint and the fields of a stored document", async () => {
    stubRoutes();

    await mountEditor();

    expect(screen.getByRole("heading", { name: "Participant documents" })).toBeTruthy();
    expect(
      screen.getByText(
        "Documents already requested from participants cannot be changed or deleted.",
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText(/^Document name/)).toBeTruthy();
    expect(screen.getByRole("combobox").getAttribute("aria-label")).toContain(
      "Requested from (document 1): Every team member",
    );
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.getByRole("option", { name: "Once per team" })).toBeTruthy();
  });

  it("adds a note, adds a document and deletes one", async () => {
    stubRoutes();
    await mountEditor();

    fireEvent.click(screen.getByRole("button", { name: "Add note to document 1" }));
    expect(screen.getByLabelText("Note for participants")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add document" }));
    expect(screen.getByRole("button", { name: "Delete document 2" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete document 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete document 1" }));

    expect(screen.getByText("No documents have been requested yet.")).toBeTruthy();
  });

  it("says why a requested document cannot change", async () => {
    stubRoutes({ list: () => okJson(listOf({ documents: [{ ...STORED, isLocked: true }] })) });

    await mountEditor();

    expect(
      screen.getByText(
        "Already requested from participants, so this document cannot be changed or deleted.",
      ),
    ).toBeTruthy();
  });

  it("names the limit on its full list", async () => {
    const documents = Array.from({ length: 10 }, (_, index) => ({
      ...STORED,
      id: `doc_${index}`,
    }));
    stubRoutes({ list: () => okJson(listOf({ documents })) });

    await mountEditor();

    const add = screen.getByRole("button", { name: "Add document" });
    expect(add.getAttribute("data-tooltip")).toBe("Up to 10 documents");
  });

  it.each([
    [{ listClosed: true }, "The document list cannot be changed after the event starts."],
    [
      { addingPausedUntilStart: true },
      "Registration has closed, so new documents cannot be added. Participants can still upload the requested documents until the event starts.",
    ],
  ])("says why nothing can be added for %o", async (state, sentence) => {
    stubRoutes({ list: () => okJson(listOf(state)) });

    await mountEditor();

    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it("says that it could not load, in the toast and in place", async () => {
    stubRoutes({ list: () => refusedWith("forbidden") });

    await mountEditor();

    expect(screen.getByText("Could not load the document list.")).toBeTruthy();
    expect(
      screen.getByText("Could not load the documents. Reload the page, then try again."),
    ).toBeTruthy();
  });

  it("asks for the name of a document that has a note", async () => {
    stubRoutes({
      list: () => okJson(listOf({ documents: [{ ...STORED, title: "", note: "x" }] })),
    });
    await mountEditor();

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Check the document list, then try again. Every document needs a name.",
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
      errorMessage: "Could not save the document list because of a connection problem.",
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
      "competition_documents_invalid_payload",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    [
      "competition_documents_invalid_value",
      "Periksa daftar dokumen lalu coba lagi. Nama dokumen tidak boleh kosong atau kembar.",
      "Check the document list, then try again. A document name cannot be empty or used twice.",
    ],
    [
      "competition_document_not_found",
      "Dokumen tidak ditemukan. Muat ulang halaman lalu coba lagi.",
      "Document not found. Reload the page, then try again.",
    ],
    [
      "competition_document_locked",
      "Dokumen yang sudah diminta ke peserta tidak dapat diubah atau dihapus. Muat ulang halaman lalu coba lagi.",
      "A document already requested from participants cannot be changed or deleted. Reload the page, then try again.",
    ],
    [
      "competition_document_list_closed",
      "Daftar dokumen tidak dapat diubah setelah acara dimulai.",
      "The document list cannot be changed after the event starts.",
    ],
    [
      "competition_document_add_closed_until_start",
      "Dokumen baru tidak dapat ditambahkan sejak pendaftaran ditutup sampai acara dimulai.",
      "New documents cannot be added from the time registration closes until the event starts.",
    ],
    [
      "no_such_code",
      "Gagal menyimpan daftar dokumen. Coba lagi.",
      "Could not save the document list. Try again.",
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

describe("a sentence any route can send, on the requested documents in English", () => {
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
