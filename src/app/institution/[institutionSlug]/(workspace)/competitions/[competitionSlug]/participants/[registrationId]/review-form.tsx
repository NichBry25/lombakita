"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CompetitionRegistrationReviewStatus } from "@/server/db/schema";
import { REVIEW_STATUS_ORDER } from "../review-status-labels";
import { useToast } from "@/components/ui/primitives";
import { Button, FormLabelText, FormTextarea, SelectField } from "@/components/ui";
import type { ReviewErrorCode } from "@/server/participants/review-service";
import { useWords } from "@/components/language/use-words";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { RESULT_FORM_WORDS } from "@/lib/language/words/result-form-words";
import { useLanguage } from "@/components/language/language-context";
import { resolveSessionMismatchMessage, sessionFetch } from "@/lib/session/session-fetch";

async function readReviewErrorMessage(
  res: Response,
  fallback: string,
  language: AppLanguage,
): Promise<string> {
  const body: { error?: { code?: ReviewErrorCode } } | null = await res.json().catch(() => null);
  const code = body?.error?.code;
  if (!code) return fallback;
  const refusals: Partial<Record<ReviewErrorCode, string>> = wordsIn(RESULT_FORM_WORDS, language)
    .review.refusals;
  const sentence = refusals[code] ?? fallback;
  return resolveSessionMismatchMessage(code, sentence, language);
}

type Props = {
  expectedUserId: string;
  apiPath: string;
  initialStatus: CompetitionRegistrationReviewStatus;
  initialNotes: string | null;
  registrationType: "individual" | "team";
  teamName: string | null;
  activeMemberCount: number | null;
};

// Institution admin tooling acting on another user's registration. The change is recorded under
// the caller's account, so the request names the account of the page.
export function ReviewForm({
  expectedUserId,
  apiPath,
  initialStatus,
  initialNotes,
  registrationType,
  teamName,
  activeMemberCount,
}: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(RESULT_FORM_WORDS);
  const [status, setStatus] = useState<CompetitionRegistrationReviewStatus>(initialStatus);
  const [notes, setNotes] = useState<string>(initialNotes ?? "");
  const [saving, setSaving] = useState(false);

  const onSave = async () => {
    setSaving(true);
    try {
      const res = await sessionFetch(expectedUserId, apiPath, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          internalReviewStatus: status,
          internalNotes: notes.trim() === "" ? null : notes,
        }),
      });
      if (!res.ok) {
        addToast({
          type: "error",
          message: await readReviewErrorMessage(res, words.saveFailed, language),
        });
        return;
      }
      addToast({ type: "success", message: words.review.saved });
      router.refresh();
    } catch {
      addToast({ type: "error", message: words.saveConnectionFailed });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="page-card participant-review-card">
      <div className="page-card-head">
        <h2>{words.review.heading}</h2>
      </div>
      {registrationType === "team" && teamName && (
        <p className="participant-team-context">
          {words.teamLead}
          <span className="team-name">{teamName}</span>
          {activeMemberCount !== null && (
            <span className="record-meta">{words.review.activeMemberCount(activeMemberCount)}</span>
          )}
        </p>
      )}
      <div className="form-field">
        <FormLabelText required>{words.review.statusLabel}</FormLabelText>
        <SelectField
          label={words.review.statusLabel}
          required
          value={status}
          onChange={(value) => setStatus(value as CompetitionRegistrationReviewStatus)}
          options={REVIEW_STATUS_ORDER.map((value) => ({
            value,
            label: words.reviewStatuses[value],
          }))}
        />
      </div>

      <label className="form-field">
        <FormLabelText optional>{words.review.internalNotesLabel}</FormLabelText>
        <FormTextarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={5}
          maxLength={5000}
        />
      </label>

      <div className="card-actions">
        <Button type="button" variant="outline" onClick={onSave} loading={saving}>
          {words.saveButton}
        </Button>
      </div>
    </section>
  );
}
