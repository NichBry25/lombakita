"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Feedback,
  FormInput,
  FormLabel,
  FormTextarea,
  IconButton,
  Panel,
  SelectField,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  describePartLoadFailure,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

const MAX_DOCUMENTS = 10;

const SAVE_ERROR_COPY: Partial<Record<string, string>> = {
  competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
  forbidden: "Anda tidak memiliki akses ke kompetisi institusi ini.",
  competition_documents_invalid_payload:
    "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  competition_documents_invalid_value:
    "Periksa daftar dokumen lalu coba lagi. Nama dokumen tidak boleh kosong atau kembar.",
  competition_document_not_found: "Dokumen tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  competition_document_locked:
    "Dokumen yang sudah diminta ke peserta tidak dapat diubah atau dihapus. Muat ulang halaman lalu coba lagi.",
  competition_document_list_closed: "Daftar dokumen tidak dapat diubah setelah acara dimulai.",
  competition_document_add_closed_until_start:
    "Dokumen baru tidak dapat ditambahkan sejak pendaftaran ditutup sampai acara dimulai.",
};

const SAVE_FALLBACK = "Gagal menyimpan daftar dokumen. Coba lagi.";

type DocumentScope = "each_member" | "once_per_team";

const SCOPE_OPTIONS: Array<{ value: DocumentScope; label: string }> = [
  { value: "each_member", label: "Setiap anggota tim" },
  { value: "once_per_team", label: "Satu kali per tim" },
];

type DocumentRow = {
  id: string | null;
  title: string;
  note: string;
  scope: DocumentScope;
  isLocked: boolean;
};

type DocumentsResponse = {
  documents: Array<{
    id: string;
    title: string;
    note: string | null;
    scope: DocumentScope;
    isLocked: boolean;
  }>;
  takesTeams: boolean;
  listClosed: boolean;
  addingPausedUntilStart: boolean;
};

const emptyRow = (): DocumentRow => ({
  id: null,
  title: "",
  note: "",
  scope: "each_member",
  isLocked: false,
});

const isBlankDocument = (row: DocumentRow): boolean =>
  row.title.trim() === "" && row.note.trim() === "";

const documentRowsEqual = (a: DocumentRow[], b: DocumentRow[]): boolean =>
  a.length === b.length &&
  a.every((row, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      row.id === other.id &&
      row.title === other.title &&
      row.note === other.note &&
      row.scope === other.scope
    );
  });

export const CompetitionRequiredDocumentsEditor = ({
  competitionId,
  expectedUserId,
}: {
  competitionId: string;
  expectedUserId: string;
}) => {
  const { addToast } = useToast();
  const [rows, setRows] = useState<DocumentRow[]>([]);
  const [savedRows, setSavedRows] = useState<DocumentRow[]>([]);
  const [takesTeams, setTakesTeams] = useState(false);
  const [listClosed, setListClosed] = useState(false);
  const [addingPausedUntilStart, setAddingPausedUntilStart] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);

  const loadDocuments = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`/api/v1/competitions/${competitionId}/required-documents`, {
        cache: "no-store",
        credentials: "include",
      });
      if (!response.ok) {
        addToast({ type: "error", message: "Gagal memuat daftar dokumen." });
        return;
      }
      const loaded = (await response.json()) as DocumentsResponse;
      const loadedRows = loaded.documents.map((document) => ({
        id: document.id,
        title: document.title,
        note: document.note ?? "",
        scope: document.scope,
        isLocked: document.isLocked,
      }));
      setRows(loadedRows);
      setSavedRows(loadedRows);
      setTakesTeams(loaded.takesTeams);
      setListClosed(loaded.listClosed);
      setAddingPausedUntilStart(loaded.addingPausedUntilStart);
      setHasLoaded(true);
    } catch {
      addToast({ type: "error", message: "Gagal memuat daftar dokumen." });
    } finally {
      setIsLoading(false);
    }
  }, [competitionId, addToast]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  const updateRow = (index: number, patch: Partial<DocumentRow>) => {
    setRows((previous) => previous.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const isDirty = !documentRowsEqual(rows, savedRows);

  const saveDocuments = async (): Promise<CompetitionPartSaveResult> => {
    const sentRows = rows.filter((row) => !isBlankDocument(row));
    if (sentRows.some((row) => row.title.trim() === "")) {
      return {
        ok: false,
        errorMessage: "Periksa daftar dokumen lalu coba lagi. Setiap dokumen wajib memiliki nama.",
      };
    }
    const documents = sentRows.map((row) => ({
      id: row.id,
      title: row.title.trim(),
      note: row.note.trim() || null,
      scope: takesTeams ? row.scope : "each_member",
    }));

    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/required-documents`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ documents }),
        },
      );
      if (!response.ok) {
        const code = await readErrorCode(response);
        return { ok: false, errorMessage: errorMessageFor(code, SAVE_ERROR_COPY, SAVE_FALLBACK) };
      }
      await loadDocuments();
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: "Gagal menyimpan daftar dokumen karena gangguan koneksi." };
    }
  };

  useCompetitionEditorPart("documents", isDirty, saveDocuments);

  const atLimit = rows.length >= MAX_DOCUMENTS;

  return (
    <section className="content-section stack-md">
      <div className="stack-xs">
        <h2 className="section-title">Dokumen apa saja yang Anda perlukan dari peserta?</h2>
        <p className="form-help">
          Opsional. Paling banyak 10 dokumen. Dokumen yang sudah diminta ke peserta tidak dapat
          diubah atau dihapus.
        </p>
      </div>

      {isLoading ? (
        <p className="muted-copy">Memuat daftar dokumen…</p>
      ) : !hasLoaded ? (
        <Feedback tone="error">{describePartLoadFailure("documents")}</Feedback>
      ) : (
        <div className="stack-md">
          {listClosed ? (
            <Feedback tone="info">
              Daftar dokumen tidak dapat diubah setelah acara dimulai.
            </Feedback>
          ) : null}
          {!listClosed && addingPausedUntilStart ? (
            <Feedback tone="info">
              Pendaftaran sudah ditutup, jadi dokumen baru tidak dapat ditambahkan. Peserta tetap
              dapat mengunggah dokumen yang sudah diminta sampai acara dimulai.
            </Feedback>
          ) : null}

          <ul className="stack-md">
            {rows.map((row, index) => {
              const rowFrozen = listClosed || row.isLocked;
              const lockNoteId = `required-document-lock-${index}`;
              return (
                <li key={row.id ?? `new-${index}`}>
                  <Panel className="stack-sm">
                    <div className="form-field">
                      <FormLabel htmlFor={`required-document-title-${index}`} required>
                        Nama dokumen
                      </FormLabel>
                      <FormInput
                        id={`required-document-title-${index}`}
                        value={row.title}
                        maxLength={160}
                        disabled={rowFrozen}
                        aria-describedby={row.isLocked ? lockNoteId : undefined}
                        onChange={(event) => updateRow(index, { title: event.target.value })}
                      />
                    </div>
                    <div className="form-field">
                      <FormLabel htmlFor={`required-document-note-${index}`} optional>
                        Catatan untuk peserta
                      </FormLabel>
                      <FormTextarea
                        id={`required-document-note-${index}`}
                        rows={3}
                        value={row.note}
                        maxLength={2000}
                        disabled={rowFrozen}
                        aria-describedby={row.isLocked ? lockNoteId : undefined}
                        onChange={(event) => updateRow(index, { note: event.target.value })}
                      />
                    </div>
                    {takesTeams ? (
                      <div className="form-field">
                        <SelectField
                          id={`required-document-scope-${index}`}
                          label={`Diminta dari (dokumen ${index + 1})`}
                          value={row.scope}
                          options={SCOPE_OPTIONS}
                          disabled={rowFrozen}
                          onChange={(value) => updateRow(index, { scope: value as DocumentScope })}
                        />
                      </div>
                    ) : null}
                    {row.isLocked ? (
                      <p className="form-help" id={lockNoteId}>
                        Sudah diminta ke peserta, jadi dokumen ini tidak dapat diubah atau dihapus.
                      </p>
                    ) : null}
                    {rowFrozen ? null : (
                      <IconButton
                        icon="trash"
                        label={`Hapus dokumen ${index + 1}`}
                        variant="outline"
                        className="remove-row-button"
                        onClick={() =>
                          setRows((previous) => previous.filter((_, i) => i !== index))
                        }
                      />
                    )}
                  </Panel>
                </li>
              );
            })}
          </ul>

          {listClosed || addingPausedUntilStart ? null : (
            <div className="cluster">
              <IconButton
                type="button"
                variant="outline"
                icon="plus"
                label="Tambah dokumen"
                disabled={atLimit}
                aria-describedby={atLimit ? "required-documents-limit" : undefined}
                onClick={() => setRows((previous) => [...previous, emptyRow()])}
              />
              {atLimit ? (
                <p className="form-help" id="required-documents-limit">
                  Paling banyak {MAX_DOCUMENTS} dokumen.
                </p>
              ) : null}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
