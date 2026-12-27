"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  ChoiceCard,
  FormError,
  FormField,
  FormHelp,
  FormLabel,
  FormLabelText,
  FormTextareaWithLimit,
  Icon,
  focusFirstInvalidField,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { addressInLanguage } from "@/lib/language/english-address";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import {
  COMPETITION_REPORT_REASONS,
  REPORT_NOTE_MAX_LENGTH,
  type CompetitionReportReason,
} from "@/server/competitions/competition-report-core";
import { competitionReportReasonLabelsOf } from "@/lib/competitions/competition-freeze-copy";
import {
  COMPETITION_REQUEST_WORDS,
  type ReportWords,
} from "@/lib/language/words/competition-request-words";

const REPORT_FORM_ID = "report-competition-form";

const reportErrorCopyOf = (words: ReportWords): Partial<Record<string, string>> => ({
  report_note_required: words.noteRequired,
  report_note_too_long: words.noteTooLong,
  report_already_sent: words.alreadyReported,
  report_by_host: words.reportedByHost,
  report_competition_not_found: words.competitionNotReportable,
});

type ReportInput = { reason: CompetitionReportReason; note: string | null };

// The pop-up footer submits this form. A missing reason, or Lainnya without a note, shows its
// field error and sends nothing.
function ReportForm({ onSubmit }: { onSubmit: (input: ReportInput) => Promise<ModalOutcome> }) {
  const runModalTask = useModalTask();
  const words = useWords(COMPETITION_REQUEST_WORDS).report;
  const language = useLanguage();
  const reasonLabels = competitionReportReasonLabelsOf(language);
  const [reason, setReason] = useState<CompetitionReportReason | null>(null);
  const [note, setNote] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedNote = note.trim();
  const showsReasonError = hasTriedToSubmit && reason === null;
  const showsNoteError = hasTriedToSubmit && reason === "lainnya" && trimmedNote.length === 0;
  // A refused submit moves focus to the first field it marks, after the render that marks it.
  const formRef = useRef<HTMLFormElement>(null);
  const [errorFocusRequest, setErrorFocusRequest] = useState(0);
  useEffect(() => {
    if (errorFocusRequest === 0) return;
    focusFirstInvalidField(formRef.current);
  }, [errorFocusRequest]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (reason === null || (reason === "lainnya" && trimmedNote.length === 0)) {
      setErrorFocusRequest((request) => request + 1);
      return;
    }
    const noteToSend = trimmedNote.length === 0 ? null : trimmedNote;
    void runModalTask(() => onSubmit({ reason, note: noteToSend }));
  };

  return (
    <form id={REPORT_FORM_ID} ref={formRef} noValidate onSubmit={submit} className="stack-md">
      <p>
        {words.lead}{" "}
        <Link
          href={addressInLanguage(language, "/panduan#pedoman")}
          target="_blank"
          rel="noopener noreferrer"
        >
          {words.guidelinesLink}
        </Link>
        .
      </p>
      <FormField>
        <FormLabelText as="p" id="report-reason-label" required>
          {words.reasonGroupLabel}
        </FormLabelText>
        <div
          role="radiogroup"
          aria-labelledby="report-reason-label"
          aria-invalid={showsReasonError ? true : undefined}
          aria-describedby={showsReasonError ? "report-reason-error" : undefined}
          tabIndex={-1}
          className="report-reason-grid"
        >
          {COMPETITION_REPORT_REASONS.map((option) => (
            <ChoiceCard
              key={option}
              title={reasonLabels[option]}
              selected={reason === option}
              onSelect={() => setReason(option)}
            />
          ))}
        </div>
        {showsReasonError ? (
          <FormError id="report-reason-error">{words.reasonMissing}</FormError>
        ) : null}
      </FormField>
      <FormField>
        <FormLabel htmlFor="report-note">{words.noteLabel}</FormLabel>
        <FormHelp>{words.noteHelp}</FormHelp>
        <FormTextareaWithLimit
          id="report-note"
          value={note}
          maxLength={REPORT_NOTE_MAX_LENGTH}
          rows={4}
          error={showsNoteError ? words.noteRequired : undefined}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </form>
  );
}

// A refusal stays inside the pop-up so the reporter can change the reason or the note and send
// again.
export function ReportCompetitionButton({
  competitionId,
  expectedUserId,
  initialReported,
}: {
  competitionId: string;
  expectedUserId: string;
  initialReported: boolean;
}) {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const words = useWords(COMPETITION_REQUEST_WORDS).report;
  const language = useLanguage();
  const { requestNotSent } = useWords(SHARED_REFUSAL_WORDS);
  const [reported, setReported] = useState(initialReported);

  const sendReport = async (input: ReportInput): Promise<ModalOutcome> => {
    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/reports`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
        },
      );
      if (!response.ok) {
        const code = await readErrorCode(response);
        if (code === "report_already_sent") setReported(true);
        const errorCopy = reportErrorCopyOf(words);
        return { ok: false, message: errorMessageFor(code, errorCopy, words.sendFailed, language) };
      }
      setReported(true);
      addToast({ type: "success", message: words.sent });
      return { ok: true };
    } catch {
      return { ok: false, message: requestNotSent };
    }
  };

  const openReport = () => {
    openModal({
      title: words.dialogTitle,
      wide: true,
      formId: REPORT_FORM_ID,
      body: <ReportForm onSubmit={sendReport} />,
      actions: [{ label: words.cancel }, { label: words.send, variant: "primary" }],
    });
  };

  // Once sent, the cell shrinks to a tick. A press only repeats that the report is in.
  if (reported) {
    return (
      <Button
        type="button"
        variant="link"
        size="sm"
        aria-label={words.reportedName}
        title={words.reportedName}
        leadingIcon={<Icon name="check" size="sm" />}
        onClick={() => addToast({ type: "info", message: words.alreadyReported })}
      />
    );
  }
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      leadingIcon={<Icon name="alert-triangle" size="sm" />}
      onClick={openReport}
    >
      {words.openButton}
    </Button>
  );
}
