"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Feedback, FormTextarea, InfoHint } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  describePartLoadFailure,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

export const CompetitionEligibilityEditor = ({
  competitionId,
  expectedUserId,
}: {
  competitionId: string;
  expectedUserId: string;
}) => {
  const { addToast } = useToast();
  const language = useLanguage();
  const sectionWords = useWords(COMPETITION_SECTION_WORDS);
  const words = sectionWords.audience;
  // The loader reads the language from here, so a change of language does not load the note again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });
  const [note, setNote] = useState("");
  const [savedNote, setSavedNote] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);

  const loadNote = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`/api/v1/competitions/${competitionId}/eligibility`, {
        cache: "no-store",
        credentials: "include",
      });
      if (!response.ok) {
        const { loadFailed } = wordsIn(COMPETITION_SECTION_WORDS, languageRef.current).audience;
        addToast({ type: "error", message: loadFailed });
        return;
      }
      const loaded = (await response.json()) as { eligibilityNote: string | null };
      setNote(loaded.eligibilityNote ?? "");
      setSavedNote(loaded.eligibilityNote ?? "");
      setHasLoaded(true);
    } catch {
      const { loadFailed } = wordsIn(COMPETITION_SECTION_WORDS, languageRef.current).audience;
      addToast({ type: "error", message: loadFailed });
    } finally {
      setIsLoading(false);
    }
  }, [competitionId, addToast]);

  useEffect(() => {
    void loadNote();
  }, [loadNote]);

  const isDirty = note !== savedNote;

  const saveNote = async (): Promise<CompetitionPartSaveResult> => {
    const sentNote = note;
    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/eligibility`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ eligibilityNote: sentNote }),
        },
      );
      if (!response.ok) {
        const code = await readErrorCode(response);
        return {
          ok: false,
          errorMessage: errorMessageFor(code, words.saveRefusals, words.saveFallback, language),
        };
      }
      setSavedNote(sentNote);
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: words.networkFailed };
    }
  };

  useCompetitionEditorPart("eligibility", isDirty, saveNote);

  return (
    <section className="content-section stack-md" aria-labelledby="competition-eligibility-heading">
      <span className="form-label-row">
        <h2 id="competition-eligibility-heading" className="section-title">
          {words.heading}
        </h2>
        <InfoHint text={words.hint} />
      </span>

      {isLoading ? (
        <p className="muted-copy">{sectionWords.loading}</p>
      ) : !hasLoaded ? (
        <Feedback tone="error">{describePartLoadFailure("eligibility", language)}</Feedback>
      ) : (
        <div className="form-field">
          <label className="sr-only" htmlFor="competition-eligibility-note">
            {words.noteLabel}
          </label>
          <FormTextarea
            id="competition-eligibility-note"
            rows={4}
            value={note}
            maxLength={2000}
            placeholder={words.notePlaceholder}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      )}
    </section>
  );
};
