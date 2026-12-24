// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CompetitionRequiredDocumentsEditor } from "./competition-required-documents-editor";
import {
  CompetitionEditorPartsContext,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

const okJson = (body: unknown): Response =>
  ({ ok: true, json: async () => body }) as unknown as Response;

const storedDocuments = (takesTeams: boolean, overrides: Record<string, unknown> = {}) => ({
  documents: [
    {
      id: "doc_1",
      title: "Kartu pelajar",
      note: null,
      scope: "each_member",
      isLocked: false,
    },
  ],
  takesTeams,
  listClosed: false,
  addingPausedUntilStart: false,
  ...overrides,
});

const renderEditor = (reportPart: ReportCompetitionEditorPart = vi.fn()) =>
  render(
    <UIPrimitivesProvider>
      <CompetitionEditorPartsContext.Provider value={reportPart}>
        <CompetitionRequiredDocumentsEditor competitionId="comp_1" expectedUserId="org_1" />
      </CompetitionEditorPartsContext.Provider>
    </UIPrimitivesProvider>,
  );

describe("CompetitionRequiredDocumentsEditor", () => {
  it("shows the heading and its hint", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okJson(storedDocuments(false))),
    );

    renderEditor();

    expect(await screen.findByRole("heading", { name: "Dokumen peserta" })).toBeTruthy();
    expect(
      screen.getByText("Dokumen yang sudah diminta ke peserta tidak dapat diubah atau dihapus."),
    ).toBeTruthy();
  });

  it("shows the scope switch only for a competition that takes teams", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okJson(storedDocuments(false))),
    );
    const individualOnly = renderEditor();
    await screen.findByLabelText(/Nama dokumen/);
    expect(screen.queryByRole("combobox")).toBeNull();
    individualOnly.unmount();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okJson(storedDocuments(true))),
    );
    renderEditor();
    const scopeSwitch = await screen.findByRole("combobox");
    expect(scopeSwitch.getAttribute("aria-label")).toContain("Setiap anggota tim");
  });

  it("opens the note of a document from a + icon button named after the document", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okJson(storedDocuments(false))),
    );

    renderEditor();

    const opener = await screen.findByRole("button", { name: "Tambah catatan dokumen 1" });
    expect(opener.textContent).toBe("");
    expect(screen.queryByLabelText("Catatan untuk peserta")).toBeNull();

    fireEvent.click(opener);

    expect(screen.getByLabelText("Catatan untuk peserta")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tambah catatan dokumen 1" })).toBeNull();
  });

  it("locks a row that was already asked for and says why", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        okJson(
          storedDocuments(false, {
            documents: [
              {
                id: "doc_1",
                title: "Kartu pelajar",
                note: null,
                scope: "each_member",
                isLocked: true,
              },
            ],
          }),
        ),
      ),
    );

    renderEditor();

    const title = (await screen.findByLabelText(/Nama dokumen/)) as HTMLInputElement;
    expect(title.disabled).toBe(true);
    expect(
      screen.getByText(
        "Sudah diminta ke peserta, jadi dokumen ini tidak dapat diubah atau dihapus.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hapus dokumen 1" })).toBeNull();
  });

  it("sends the row id with the saved list and reports the part as clean afterwards", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      void input;
      if (init?.method === "PUT")
        return okJson({ ...storedDocuments(false), skippedRegistrations: 0 });
      return okJson(storedDocuments(false));
    });
    vi.stubGlobal("fetch", fetchSpy);
    const reportPart = vi.fn<ReportCompetitionEditorPart>();
    const lastReportedPart = () => {
      const reports = reportPart.mock.calls.filter(([key]) => key === "documents");
      return reports[reports.length - 1]?.[1];
    };

    renderEditor(reportPart);
    const title = await screen.findByLabelText(/Nama dokumen/);
    expect(lastReportedPart()?.isDirty).toBe(false);

    fireEvent.change(title, { target: { value: "Kartu pelajar baru" } });
    expect(lastReportedPart()?.isDirty).toBe(true);

    let result: CompetitionPartSaveResult | undefined;
    await act(async () => {
      result = await lastReportedPart()?.save();
    });

    expect(result).toEqual({ ok: true });
    const putCall = fetchSpy.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(putCall?.[0]).toBe("/api/v1/competitions/comp_1/required-documents");
    expect(new Headers(putCall?.[1]?.headers).get("X-Expected-User-Id")).toBe("org_1");
    expect(JSON.parse(putCall?.[1]?.body as string)).toEqual({
      documents: [{ id: "doc_1", title: "Kartu pelajar baru", note: null, scope: "each_member" }],
    });
  });

  it("stops at 10 documents and says so", async () => {
    const documents = Array.from({ length: 10 }, (_, index) => ({
      id: `doc_${index}`,
      title: `Dokumen ${index}`,
      note: null,
      scope: "each_member",
      isLocked: false,
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okJson(storedDocuments(false, { documents }))),
    );

    renderEditor();

    const addButton = (await screen.findByRole("button", {
      name: "Tambah dokumen",
    })) as HTMLButtonElement;
    expect(addButton.disabled).toBe(true);
    expect(screen.getByText("10/10")).toBeTruthy();
    expect(addButton.getAttribute("data-tooltip")).toBe("Paling banyak 10 dokumen");
  });

  it("says the list cannot change once the event started", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okJson(storedDocuments(false, { listClosed: true }))),
    );

    renderEditor();

    expect(
      await screen.findByText("Daftar dokumen tidak dapat diubah setelah acara dimulai."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tambah dokumen" })).toBeNull();
  });

  it("says no document can be added in the window", async () => {
    const pausedNotice =
      "Pendaftaran sudah ditutup, jadi dokumen baru tidak dapat ditambahkan. Peserta tetap dapat mengunggah dokumen yang sudah diminta sampai acara dimulai.";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okJson(storedDocuments(false, { addingPausedUntilStart: true }))),
    );
    const paused = renderEditor();

    expect(await screen.findByText(pausedNotice)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tambah dokumen" })).toBeNull();
    paused.unmount();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okJson(storedDocuments(false))),
    );
    renderEditor();

    expect(await screen.findByRole("button", { name: "Tambah dokumen" })).toBeTruthy();
    expect(screen.queryByText(pausedNotice)).toBeNull();
  });

  it("shows the window refusal on save", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      void input;
      if (init?.method === "PUT") {
        return new Response(
          JSON.stringify({ error: { code: "competition_document_add_closed_until_start" } }),
          { status: 409 },
        );
      }
      return okJson(storedDocuments(false));
    });
    vi.stubGlobal("fetch", fetchSpy);
    const reportPart = vi.fn<ReportCompetitionEditorPart>();
    const lastReportedPart = () => {
      const reports = reportPart.mock.calls.filter(([key]) => key === "documents");
      return reports[reports.length - 1]?.[1];
    };

    renderEditor(reportPart);
    await screen.findByLabelText(/Nama dokumen/);

    let result: CompetitionPartSaveResult | undefined;
    await act(async () => {
      result = await lastReportedPart()?.save();
    });

    expect(result).toEqual({
      ok: false,
      errorMessage:
        "Dokumen baru tidak dapat ditambahkan sejak pendaftaran ditutup sampai acara dimulai.",
    });
  });

  it("shows the load failure in place of the list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 500 })),
    );

    renderEditor();

    expect(
      await screen.findByText("Dokumen gagal dimuat. Muat ulang halaman lalu coba lagi."),
    ).toBeTruthy();
  });
});
