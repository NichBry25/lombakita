"use client";

import { useCallback, useEffect, useState } from "react";
import { Feedback, FormTextarea, InfoHint } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  describePartLoadFailure,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import {
  COMPETITION_AUDIENCE_CANNOT_BE_EMPTIED_REASON,
  COMPETITION_CHANGED_DURING_EDIT_REASON,
  PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON,
} from "@/lib/competitions/publish-locks";
import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

const SAVE_ERROR_COPY: Partial<Record<string, string>> = {
  competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
  forbidden: "Anda tidak memiliki akses ke lomba institusi ini.",
  competition_eligibility_invalid_payload:
    "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  competition_eligibility_invalid_value:
    "Informasi kelayakan terlalu panjang. Persingkat lalu coba lagi.",
  competition_changed_during_edit: COMPETITION_CHANGED_DURING_EDIT_REASON,
  competition_audience_cannot_be_emptied: COMPETITION_AUDIENCE_CANNOT_BE_EMPTIED_REASON,
  competition_public_edit_blocked_trust_removed: PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON,
};

const SAVE_FALLBACK = "Gagal menyimpan informasi. Coba lagi.";

export const CompetitionEligibilityEditor = ({
  competitionId,
  expectedUserId,
}: {
  competitionId: string;
  expectedUserId: string;
}) => {
  const { addToast } = useToast();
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
        addToast({ type: "error", message: "Gagal memuat informasi kelayakan." });
        return;
      }
      const loaded = (await response.json()) as { eligibilityNote: string | null };
      setNote(loaded.eligibilityNote ?? "");
      setSavedNote(loaded.eligibilityNote ?? "");
      setHasLoaded(true);
    } catch {
      addToast({ type: "error", message: "Gagal memuat informasi kelayakan." });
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
        return { ok: false, errorMessage: errorMessageFor(code, SAVE_ERROR_COPY, SAVE_FALLBACK) };
      }
      setSavedNote(sentNote);
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: "Gagal menyimpan informasi karena gangguan koneksi." };
    }
  };

  useCompetitionEditorPart("eligibility", isDirty, saveNote);

  return (
    <section className="content-section stack-md" aria-labelledby="competition-eligibility-heading">
      <span className="form-label-row">
        <h2 id="competition-eligibility-heading" className="section-title">
          Kelayakan
        </h2>
        <InfoHint text="Bersifat deskriptif dan tidak membatasi siapa pun untuk mendaftar." />
      </span>

      {isLoading ? (
        <p className="muted-copy">Memuat…</p>
      ) : !hasLoaded ? (
        <Feedback tone="error">{describePartLoadFailure("eligibility", "id")}</Feedback>
      ) : (
        <div className="form-field">
          <label className="sr-only" htmlFor="competition-eligibility-note">
            Catatan kelayakan
          </label>
          <FormTextarea
            id="competition-eligibility-note"
            rows={4}
            value={note}
            maxLength={2000}
            placeholder="Contoh: diutamakan untuk siswa SMA/SMK."
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      )}
    </section>
  );
};
