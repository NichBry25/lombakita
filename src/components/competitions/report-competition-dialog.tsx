"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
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
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import {
  COMPETITION_REPORT_REASONS,
  REPORT_NOTE_MAX_LENGTH,
  type CompetitionReportReason,
} from "@/server/competitions/competition-report-core";
import { COMPETITION_REPORT_REASON_LABELS } from "@/lib/competitions/competition-freeze-copy";

const REPORT_FORM_ID = "report-competition-form";

const NOTE_REQUIRED_MESSAGE = "Tulis catatan untuk alasan Lainnya.";

const ALREADY_REPORTED_MESSAGE = "Kamu sudah melaporkan kompetisi ini.";

const REPORT_ERROR_COPY: Partial<Record<string, string>> = {
  report_note_required: NOTE_REQUIRED_MESSAGE,
  report_note_too_long: "Catatan terlalu panjang. Maksimal 1000 karakter.",
  report_already_sent: ALREADY_REPORTED_MESSAGE,
  report_by_host: "Penyelenggara tidak dapat melaporkan kompetisinya sendiri.",
  report_competition_not_found: "Kompetisi ini tidak dapat dilaporkan.",
};

const REPORT_FALLBACK = "Laporan gagal dikirim. Coba lagi.";
const REPORT_SENT_MESSAGE = "Laporan terkirim. Staf Lombakita akan memeriksanya.";
const REASON_GROUP_LABEL = "Alasan";
const REASON_MISSING_MESSAGE = "Pilih alasan laporan.";

type ReportInput = { reason: CompetitionReportReason; note: string | null };

// The pop-up footer submits this form. A missing reason, or Lainnya without a note, shows its
// field error and sends nothing.
function ReportForm({ onSubmit }: { onSubmit: (input: ReportInput) => Promise<ModalOutcome> }) {
  const runModalTask = useModalTask();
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
        Laporan dibaca staf Lombakita. Penyelenggara tidak melihat siapa yang melapor.{" "}
        <Link href="/panduan#pedoman" target="_blank" rel="noopener noreferrer">
          Baca pedoman kompetisi
        </Link>
        .
      </p>
      <FormField>
        <FormLabelText as="p" id="report-reason-label" required>
          {REASON_GROUP_LABEL}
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
              title={COMPETITION_REPORT_REASON_LABELS[option]}
              selected={reason === option}
              onSelect={() => setReason(option)}
            />
          ))}
        </div>
        {showsReasonError ? (
          <FormError id="report-reason-error">{REASON_MISSING_MESSAGE}</FormError>
        ) : null}
      </FormField>
      <FormField>
        <FormLabel htmlFor="report-note">Catatan</FormLabel>
        <FormHelp>Wajib diisi jika memilih Lainnya. Maksimal 1000 karakter.</FormHelp>
        <FormTextareaWithLimit
          id="report-note"
          value={note}
          maxLength={REPORT_NOTE_MAX_LENGTH}
          rows={4}
          error={showsNoteError ? NOTE_REQUIRED_MESSAGE : undefined}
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
        return { ok: false, message: errorMessageFor(code, REPORT_ERROR_COPY, REPORT_FALLBACK) };
      }
      setReported(true);
      addToast({ type: "success", message: REPORT_SENT_MESSAGE });
      return { ok: true };
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    }
  };

  const openReport = () => {
    openModal({
      title: "Laporkan kompetisi ini",
      wide: true,
      formId: REPORT_FORM_ID,
      body: <ReportForm onSubmit={sendReport} />,
      actions: [{ label: "Batal" }, { label: "Kirim", variant: "primary" }],
    });
  };

  // Once sent, the cell shrinks to a tick. A press only repeats that the report is in.
  if (reported) {
    return (
      <Button
        type="button"
        variant="link"
        size="sm"
        aria-label="Sudah dilaporkan"
        title="Sudah dilaporkan"
        leadingIcon={<Icon name="check" size="sm" />}
        onClick={() => addToast({ type: "info", message: ALREADY_REPORTED_MESSAGE })}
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
      Laporkan
    </Button>
  );
}
