"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Feedback,
  FormInput,
  FormLabel,
  FormTextarea,
  IconButton,
  InfoHint,
  SelectField,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  describePartLoadFailure,
  useColleagueRefusal,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import { readColleagueChange } from "@/components/institution/competition-colleague-change";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import {
  DOCUMENT_SCOPE_OPTIONS,
  type DocumentScope,
} from "@/lib/competitions/document-scope-labels";

const MAX_DOCUMENTS = 10;

type DocumentRow = {
  id: string | null;
  title: string;
  note: string;
  scope: DocumentScope;
  isLocked: boolean;
};

type DocumentInput = {
  id: string | null;
  title: string;
  note: string | null;
  scope: DocumentScope;
};

type DocumentsResponse = {
  editedAt: string | null;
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

// One requested document: its number, its name, from whom on a team competition, and a note that
// stays folded behind a "+" button until the organiser opens it or it holds text.
function DocumentEntry({
  row,
  index,
  frozen,
  takesTeams,
  onChange,
  onRemove,
}: {
  row: DocumentRow;
  index: number;
  frozen: boolean;
  takesTeams: boolean;
  onChange: (patch: Partial<DocumentRow>) => void;
  onRemove: () => void;
}) {
  const words = useWords(COMPETITION_SECTION_WORDS).documents;
  const scopeOptions = DOCUMENT_SCOPE_OPTIONS.map(({ value }) => ({
    value,
    label: words.scopes[value],
  }));
  const [showsNote, setShowsNote] = useState(row.note !== "");
  const lockNoteId = `required-document-lock-${index}`;
  return (
    <li className="edit-document-entry">
      <span className="edit-number-mark" aria-hidden="true">
        {index + 1}
      </span>
      <div className="edit-document-fields">
        <div className="edit-document-line">
          <div className="form-field">
            <span className="form-label-row">
              <FormLabel htmlFor={`required-document-title-${index}`} required>
                {words.nameLabel}
              </FormLabel>
              {row.isLocked ? <InfoHint id={lockNoteId} text={words.lockReason} /> : null}
            </span>
            <FormInput
              id={`required-document-title-${index}`}
              value={row.title}
              maxLength={160}
              disabled={frozen}
              aria-describedby={row.isLocked ? lockNoteId : undefined}
              onChange={(event) => onChange({ title: event.target.value })}
            />
          </div>
          {takesTeams ? (
            <div className="form-field">
              <SelectField
                id={`required-document-scope-${index}`}
                label={words.scopeName(index + 1)}
                value={row.scope}
                options={scopeOptions}
                disabled={frozen}
                onChange={(value) => onChange({ scope: value as DocumentScope })}
              />
            </div>
          ) : null}
          {frozen ? null : (
            <IconButton
              icon="trash"
              label={words.deleteName(index + 1)}
              variant="outline"
              className="remove-row-button"
              onClick={onRemove}
            />
          )}
        </div>
        {showsNote ? (
          <div className="form-field">
            <FormLabel htmlFor={`required-document-note-${index}`}>{words.noteLabel}</FormLabel>
            <FormTextarea
              id={`required-document-note-${index}`}
              rows={3}
              value={row.note}
              maxLength={2000}
              disabled={frozen}
              aria-describedby={row.isLocked ? lockNoteId : undefined}
              onChange={(event) => onChange({ note: event.target.value })}
            />
          </div>
        ) : frozen ? null : (
          <IconButton
            icon="plus"
            variant="outline"
            label={words.addNoteName(index + 1)}
            className="panel-icon-button"
            onClick={() => setShowsNote(true)}
          />
        )}
      </div>
    </li>
  );
}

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
  const language = useLanguage();
  const sectionWords = useWords(COMPETITION_SECTION_WORDS);
  const words = sectionWords.documents;
  // The loader reads the language from here, so a change of language does not load the list again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });

  // When the stored list was last edited, as of the read that filled the rows.
  const [editedAt, setEditedAt] = useState<string | null>(null);

  const loadDocuments = useCallback(async (): Promise<boolean> => {
    setIsLoading(true);
    try {
      const response = await fetch(`/api/v1/competitions/${competitionId}/required-documents`, {
        cache: "no-store",
        credentials: "include",
      });
      if (!response.ok) {
        const { loadFailed } = wordsIn(COMPETITION_SECTION_WORDS, languageRef.current).documents;
        addToast({ type: "error", message: loadFailed });
        return false;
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
      setEditedAt(loaded.editedAt);
      setHasLoaded(true);
      return true;
    } catch {
      const { loadFailed } = wordsIn(COMPETITION_SECTION_WORDS, languageRef.current).documents;
      addToast({ type: "error", message: loadFailed });
      return false;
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

  const { isReadingLatest, latestReadFailed, refusedForColleague } = useColleagueRefusal(
    loadDocuments,
    setEditedAt,
  );

  const sendDocuments = async (
    documents: DocumentInput[],
    seenEditedAt: string | null,
  ): Promise<CompetitionPartSaveResult> => {
    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/required-documents`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ documents, seenEditedAt }),
        },
      );
      if (!response.ok) {
        const colleagueChange = await readColleagueChange(response);
        if (colleagueChange !== null) {
          return refusedForColleague(words.saveFallback, colleagueChange, (refusedEditedAt) =>
            sendDocuments(documents, refusedEditedAt),
          );
        }
        const code = await readErrorCode(response);
        return {
          ok: false,
          errorMessage: errorMessageFor(code, words.saveRefusals, words.saveFallback, language),
        };
      }
      await loadDocuments();
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: words.networkFailed };
    }
  };

  const saveDocuments = async (): Promise<CompetitionPartSaveResult> => {
    const sentRows = rows.filter((row) => !isBlankDocument(row));
    if (sentRows.some((row) => row.title.trim() === "")) {
      return { ok: false, errorMessage: words.nameMissing };
    }
    const documents = sentRows.map((row) => ({
      id: row.id,
      title: row.title.trim(),
      note: row.note.trim() || null,
      scope: takesTeams ? row.scope : "each_member",
    }));
    return sendDocuments(documents, editedAt);
  };

  useCompetitionEditorPart("documents", isDirty, saveDocuments);

  const atLimit = rows.length >= MAX_DOCUMENTS;
  const canAdd = hasLoaded && !listClosed && !addingPausedUntilStart;

  return (
    <section className="content-section stack-md" aria-labelledby="required-documents-heading">
      <div className="section-heading">
        <span className="form-label-row">
          <h2 id="required-documents-heading" className="section-title">
            {words.heading}
          </h2>
          <InfoHint text={words.hint} />
        </span>
        {canAdd && !isReadingLatest ? (
          <span className="cabang-card-actions">
            <span className="form-counter">{`${rows.length}/${MAX_DOCUMENTS}`}</span>
            <IconButton
              type="button"
              variant="outline"
              icon="plus"
              label={words.addName}
              tooltip={atLimit ? words.limit(MAX_DOCUMENTS) : undefined}
              disabled={atLimit}
              onClick={() => setRows((previous) => [...previous, emptyRow()])}
            />
          </span>
        ) : null}
      </div>

      {latestReadFailed ? (
        <Feedback tone="error">{describePartLoadFailure("documents", language)}</Feedback>
      ) : null}

      {isLoading ? (
        <p className="muted-copy">{words.loadingLine}</p>
      ) : !hasLoaded ? (
        <Feedback tone="error">{describePartLoadFailure("documents", language)}</Feedback>
      ) : (
        <div className="stack-md">
          {listClosed ? <Feedback tone="info">{words.listClosed}</Feedback> : null}
          {!listClosed && addingPausedUntilStart ? (
            <Feedback tone="info">{words.addingPaused}</Feedback>
          ) : null}
          {rows.length === 0 ? <p className="muted-copy">{words.empty}</p> : null}

          <ol className="edit-document-list">
            {rows.map((row, index) => (
              <DocumentEntry
                key={row.id ?? `new-${index}`}
                row={row}
                index={index}
                frozen={listClosed || row.isLocked}
                takesTeams={takesTeams}
                onChange={(patch) => updateRow(index, patch)}
                onRemove={() => setRows((previous) => previous.filter((_, i) => i !== index))}
              />
            ))}
          </ol>
        </div>
      )}
    </section>
  );
};
