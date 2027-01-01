"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import type { CompetitionResultStatus } from "@/server/db/schema";
import type { ResultErrorCode } from "@/server/participants/result-service";
import { useToast } from "@/components/ui/primitives";
import {
  Button,
  CheckboxField,
  FormInput,
  FormLabelText,
  FormTextarea,
  Icon,
} from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { RESULT_FORM_WORDS } from "@/lib/language/words/result-form-words";
import { resolveSessionMismatchMessage, sessionFetch } from "@/lib/session/session-fetch";

async function readResultErrorMessage(
  res: Response,
  fallback: string,
  language: AppLanguage,
): Promise<string> {
  const body: { error?: { code?: ResultErrorCode } } | null = await res.json().catch(() => null);
  const code = body?.error?.code;
  if (!code) return fallback;
  const refusals: Partial<Record<ResultErrorCode, string>> = wordsIn(RESULT_FORM_WORDS, language)
    .result.refusals;
  const sentence = refusals[code] ?? fallback;
  return resolveSessionMismatchMessage(code, sentence, language);
}

type Props = {
  expectedUserId: string;
  apiBasePath: string;
  initialStatus: CompetitionResultStatus;
  initialLabel: string | null;
  initialNotes: string | null;
  initialIsWinner: boolean;
  registrationType: "individual" | "team";
  teamName: string | null;
  activeMemberCount: number | null;
};

// Institution admin tooling acting on another user's registration. Each change is recorded under
// the caller's account, so each request names the account of the page.
export function ResultForm({
  expectedUserId,
  apiBasePath,
  initialStatus,
  initialLabel,
  initialNotes,
  initialIsWinner,
  registrationType,
  teamName,
  activeMemberCount,
}: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(RESULT_FORM_WORDS);
  const winnerHelpId = useId();
  const headingId = useId();
  const [label, setLabel] = useState<string>(initialLabel ?? "");
  const [notes, setNotes] = useState<string>(initialNotes ?? "");
  const [isWinner, setIsWinner] = useState<boolean>(initialIsWinner);
  const [status, setStatus] = useState<CompetitionResultStatus>(initialStatus);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);

  const handleSaveDraft = async () => {
    setSaving(true);
    try {
      const res = await sessionFetch(expectedUserId, apiBasePath, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resultLabel: label.trim() || null,
          resultNotes: notes.trim() || null,
          isWinner,
        }),
      });
      if (!res.ok) {
        addToast({
          type: "error",
          message: await readResultErrorMessage(res, words.saveFailed, language),
        });
        return;
      }
      addToast({ type: "success", message: words.result.savedAsDraft });
      router.refresh();
    } catch {
      addToast({ type: "error", message: words.saveConnectionFailed });
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    try {
      const url = `${apiBasePath}/publish`;
      const res = await sessionFetch(expectedUserId, url, { method: "POST" });
      if (!res.ok) {
        addToast({
          type: "error",
          message: await readResultErrorMessage(res, words.result.publishFailed, language),
        });
        return;
      }
      setStatus("published");
      addToast({ type: "success", message: words.result.published });
      router.refresh();
    } catch {
      addToast({ type: "error", message: words.result.publishConnectionFailed });
    } finally {
      setPublishing(false);
    }
  };

  const handleUnpublish = async () => {
    setUnpublishing(true);
    try {
      const url = `${apiBasePath}/unpublish`;
      const res = await sessionFetch(expectedUserId, url, { method: "POST" });
      if (!res.ok) {
        addToast({
          type: "error",
          message: await readResultErrorMessage(res, words.result.unpublishFailed, language),
        });
        return;
      }
      setStatus("draft");
      addToast({ type: "success", message: words.result.unpublished });
      router.refresh();
    } catch {
      addToast({ type: "error", message: words.result.unpublishConnectionFailed });
    } finally {
      setUnpublishing(false);
    }
  };

  const teamContext =
    registrationType === "team" && teamName ? (
      <p className="participant-team-context">
        {words.teamLead}
        <span className="team-name">{teamName}</span>
        {activeMemberCount !== null && (
          <span className="record-meta">{words.result.memberCount(activeMemberCount)}</span>
        )}
        <span className="record-meta">{words.result.publishUpdatesTeam}</span>
      </p>
    ) : null;

  if (status === "published") {
    return (
      <section className="brand-band palm-block result-block" aria-labelledby={headingId}>
        <div className="result-block-head">
          <h2 id={headingId}>{words.result.heading}</h2>
          <span className="result-block-status">
            <Icon name="check" size="sm" aria-hidden="true" />
            {words.result.publishedStatus}
          </span>
        </div>
        {teamContext}
        <div className="result-block-row">
          <dl className="result-block-values">
            <div>
              <dt>{words.result.labelName}</dt>
              <dd className="result-block-label">{label}</dd>
            </div>
            <div>
              <dt>{words.result.notesName}</dt>
              {/* One line: a long note is cut with an ellipsis and read in full on hover. */}
              <dd className="result-block-note" title={notes || undefined}>
                {notes || "—"}
              </dd>
            </div>
          </dl>
          <Button variant="outline" type="button" onClick={handleUnpublish} loading={unpublishing}>
            {words.result.unpublishButton}
          </Button>
        </div>
        {isWinner ? <p className="result-block-footnote">{words.result.shownAsWinner}</p> : null}
      </section>
    );
  }

  return (
    <section className="page-card participant-result-card" aria-labelledby={headingId}>
      <div className="page-card-head">
        <h2 id={headingId}>{words.result.heading}</h2>
        <span className="page-card-head-action">
          <span className="status-badge" data-status="awaiting">
            {words.result.draftStatus}
          </span>
        </span>
      </div>

      {teamContext}

      <label className="form-field">
        <FormLabelText required>{words.result.labelName}</FormLabelText>
        <FormInput
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={words.result.labelPlaceholder}
        />
        <span className="form-help">{words.result.labelHint}</span>
      </label>

      <label className="form-field">
        <FormLabelText optional>{words.result.notesName}</FormLabelText>
        <FormTextarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} />
      </label>

      <div className="form-field">
        <CheckboxField
          checked={isWinner}
          onChange={(e) => setIsWinner(e.target.checked)}
          aria-describedby={winnerHelpId}
        >
          {words.result.winnerCheckbox}
        </CheckboxField>
        <span className="form-help" id={winnerHelpId}>
          {words.result.winnerHelp}
        </span>
      </div>

      <div className="card-actions">
        <Button variant="outline" type="button" onClick={handleSaveDraft} loading={saving}>
          {words.saveButton}
        </Button>
        <Button type="button" onClick={handlePublish} loading={publishing} disabled={!label.trim()}>
          {words.result.publishButton}
        </Button>
      </div>
    </section>
  );
}
