"use client";

import { ChangeEvent, useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Feedback,
  FormLabel,
  Icon,
  IconButton,
  StepCard,
  StepCardNote,
  UploadProgressBar,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { AssentNotice } from "@/components/legal/assent-notice";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import {
  CANDIDATE_PAYMENT_WORDS,
  type CandidatePaymentWords,
} from "@/lib/language/words/candidate-payment-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { PAYMENT_NOTICE_WORDS } from "@/lib/language/words/payment-notice-words";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import { useUploadProgress } from "@/lib/media/upload-progress";
import { sessionFetch } from "@/lib/session/session-fetch";
import { formatWib } from "@/lib/dates/date-format";
import {
  PAYMENT_PROOF_ACCEPT_ATTRIBUTE,
  PAYMENT_PROOF_FORMAT_HINT,
  paymentProofMimeTypeForFileName,
  preValidatePaymentProofFile,
} from "@/lib/finance/payment-proof-file";
import {
  PAYMENT_STATUS_TONES,
  asSentence,
  derivePaymentDisplayStatus,
  formatRupiah,
  paymentStatusLabelsOf,
} from "@/lib/finance/payment-display";
import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";
import type { PaymentDerivedStatus } from "@/lib/finance/payment-state";
import { wasWithdrawnByCandidate } from "@/lib/finance/registration-cancellation";
import type { CompetitionRegistrationStatus } from "@/server/db/schema";
import {
  describePaymentDeadline,
  formatTimeRemaining,
  type PaymentDeadlineState,
} from "@/lib/finance/payment-deadline";
import { wordNextStepAfterClosedProof } from "@/lib/finance/next-step-after-closed-proof";

type SurfaceCopy = Partial<Record<string, string>>;

const paymentProofErrorCopyOf = (
  words: CandidatePaymentWords,
  competitionFrozen: string,
): SurfaceCopy => ({
  ...words.refusals,
  manual_proof_file_content_invalid:
    words.refusalsNamingFormats.manual_proof_file_content_invalid(PAYMENT_PROOF_FORMAT_HINT),
  competition_frozen: competitionFrozen,
});

const uploadAddressErrorCopyOf = (
  words: CandidatePaymentWords,
  competitionFrozen: string,
): SurfaceCopy => ({
  ...paymentProofErrorCopyOf(words, competitionFrozen),
  ...words.uploadAddressRefusals,
  manual_proof_object_key_invalid:
    words.refusalsNamingFormats.manual_proof_object_key_invalid(PAYMENT_PROOF_FORMAT_HINT),
});

const recordErrorCopyOf = (
  words: CandidatePaymentWords,
  competitionFrozen: string,
): SurfaceCopy => ({
  ...paymentProofErrorCopyOf(words, competitionFrozen),
  ...words.recordRefusals,
});

export type CandidatePaymentPanelProps = {
  // The place of this card among the steps of the page.
  step: number;
  expectedUserId: string;
  competitionId: string;
  registrationId: string;
  payment: {
    currency: string;
    owedAmount: number;
    priceNow: { amount: number; rise: { amount: number; on: string } | null } | null;
    dueAt: string | null;
    deadlineSuspended: boolean;
    competitionUnderReview: boolean;
    status: PaymentDerivedStatus;
    registrationStatus: CompetitionRegistrationStatus;
    registrationCancellationReason: string | null;
    instructions: {
      bankName: string | null;
      accountNumber: string | null;
      accountHolderName: string | null;
      qris:
        | { kind: "none" }
        | { kind: "hidden" }
        | { kind: "unavailable" }
        | { kind: "shown"; url: string };
      instructionsNote: string | null;
    } | null;
    instructionsHiddenFromViewer: boolean;
    proof: {
      status: ManualPaymentProofStatus;
      submittedAt: string;
      originalFileName: string;
      rejectionReason: string | null;
      resubmissionAllowed: boolean;
    } | null;
    proofSender: { name: string; isViewer: boolean } | null;
    isTeamPayment: boolean;
    isPayer: boolean;
    canSubmitProof: boolean;
    canResubmitProof: boolean;
  };
};

/**
 * What a candidate owes, where to send it, and what became of their evidence.
 *
 * Rendered ABOVE the document and submission panels on the registration page. It is the only one
 * of the three with a deadline that ENDS the registration when it passes, so it leads.
 *
 * The upload control is WITHHELD rather than rendered and refused wherever the candidate cannot
 * act: a proof a teammate already sent, a settled payment, a rejection the organiser barred. The
 * server refuses those cases too; this decides only what is offered. Both `canSubmitProof` and
 * `canResubmitProof` are computed server-side so this component never re-derives a permission.
 */
export function CandidatePaymentPanel({
  step,
  expectedUserId,
  competitionId,
  registrationId,
  payment,
}: CandidatePaymentPanelProps) {
  const router = useRouter();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(CANDIDATE_PAYMENT_WORDS);
  const { competition_frozen: competitionFrozen } = useWords(COMPETITION_REFUSAL_WORDS);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const uploadProgress = useUploadProgress();

  const displayStatus = derivePaymentDisplayStatus(payment);
  const uploadable = payment.canSubmitProof || payment.canResubmitProof;

  const headingId = "payment-panel-heading";
  const instructionsId = "payment-panel-instructions";
  const inputId = "payment-panel-proof-file";

  // A team member's row is not the payer's, so it keeps the full panel.
  const payerWithdrew =
    payment.isPayer &&
    wasWithdrawnByCandidate({
      status: payment.registrationStatus,
      cancellationReason: payment.registrationCancellationReason,
    });

  if (payerWithdrew) return <WithdrawnRegistrationNotice step={step} headingId={headingId} />;

  const handleFileSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;

    if (file) {
      const problem = preValidatePaymentProofFile({ name: file.name, size: file.size }, language);
      if (problem) {
        addToast({ type: "error", message: problem });
        event.target.value = "";
        setSelectedFile(null);
        return;
      }
    }

    setSelectedFile(file);
  };

  const uploadProof = async () => {
    if (!selectedFile || uploadBusy) return;

    // Derived from the extension so it matches what the presigned PUT binds. The browser's own
    // `file.type` is empty for several formats and client-controlled in all of them.
    const contentType = paymentProofMimeTypeForFileName(selectedFile.name);
    if (!contentType) {
      addToast({
        type: "error",
        message:
          words.refusalsNamingFormats.manual_proof_object_key_invalid(PAYMENT_PROOF_FORMAT_HINT),
      });
      return;
    }

    const base = `/api/v1/competitions/${competitionId}/registrations/${registrationId}/payment`;
    setUploadBusy(true);
    uploadProgress.begin([selectedFile]);

    try {
      const presign = await sessionFetch(expectedUserId, `${base}/upload-url`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileName: selectedFile.name, sizeBytes: selectedFile.size }),
      });

      if (!presign.ok) {
        addToast({
          type: "error",
          message: await refusalMessage(
            presign,
            uploadAddressErrorCopyOf(words, competitionFrozen),
            words.uploadAddressFailed,
            language,
          ),
        });
        return;
      }

      const grant = (await presign.json()) as { uploadUrl: string; r2Key: string };

      const put = await sendFileToStorage({
        uploadUrl: grant.uploadUrl,
        contentType,
        file: selectedFile,
        progress: uploadProgress,
      });

      if (!put.ok) {
        addToast({ type: "error", message: words.storageUploadFailed });
        return;
      }

      // POST for a first submission, PUT for a replacement. The two enforce different rules and are
      // deliberately not one upsert: a replacement must pass the organiser's resubmission bar, and
      // the insert path has no bar to respect.
      const record = await sessionFetch(expectedUserId, `${base}/proof`, {
        method: payment.canResubmitProof ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          r2Key: grant.r2Key,
          originalFileName: selectedFile.name,
          fileSizeBytes: selectedFile.size,
          contentType,
        }),
      });

      if (!record.ok) {
        addToast({
          type: "error",
          message: await refusalMessage(
            record,
            recordErrorCopyOf(words, competitionFrozen),
            words.recordFailed,
            language,
          ),
        });
        return;
      }

      addToast({ type: "success", message: words.proofSent });
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      router.refresh();
    } catch {
      addToast({ type: "error", message: words.connectionFailed });
    } finally {
      uploadProgress.end();
      setUploadBusy(false);
    }
  };

  // Resolved once, read twice: the pill above and the row below have to agree, and computing it in
  // two places is how they stop agreeing.
  //
  // `settled` comes from the LEDGER, not from the proof. The proof can read `verified` for a moment
  // before the event folds, and a deadline is about the money rather than about the evidence.
  const settled = payment.status === "succeeded" || payment.status === "refunded";
  // While staff review the competition the expiry is held and the lift moves the deadline, so the
  // panel shows no date the payer could race.
  const deadline: PaymentDeadlineState =
    payment.competitionUnderReview && !settled
      ? { kind: "none" }
      : describePaymentDeadline(payment.dueAt, {
          suspended: payment.deadlineSuspended,
          settled,
        });

  // A payer whose money is settled or whose proof is with the organiser has nothing left to send,
  // so the hold on transfers is not shown to them.
  const proofPendingReview = payment.proof?.status === "pending_review";
  const showsTransferHold = !settled && !proofPendingReview;

  const statusPill =
    // THE PILL IS ABOUT TIME WHENEVER TIME IS RUNNING. A countdown is the one fact on this panel
    // that changes on its own, and it belongs where the reader already looks for the state of the
    // thing. When the clock is stopped there is nothing to count, so the pill falls back to the
    // status it always showed.
    deadline.kind === "remaining" ? (
      <span className="status-badge" data-status={deadline.urgent ? "closing" : "open"}>
        {formatTimeRemaining(deadline.remainingMs, language)}
      </span>
    ) : (
      <span className="status-badge" data-status={PAYMENT_STATUS_TONES[displayStatus]}>
        {paymentStatusLabelsOf(language)[displayStatus]}
      </span>
    );

  const showsInstructions = !payment.competitionUnderReview;
  const pendingReviewNote = proofPendingReview && !payment.competitionUnderReview;

  const footer = uploadable ? (
    <div className="stack-xs">
      <div className="step-card-actions">
        {/* BESIDE the send control. This is the last thing a candidate reads before committing
            money they cannot get back on their own initiative, so it has to be on screen at the
            moment they decide. */}
        <AssentNotice withPaymentTerms />
        <Button
          type="button"
          disabled={!selectedFile}
          loading={uploadBusy}
          onClick={() => void uploadProof()}
          aria-label={words.sendName}
        >
          {words.send}
        </Button>
      </div>
      <UploadProgressBar progress={uploadProgress} />
    </div>
  ) : payment.competitionUnderReview && showsTransferHold ? (
    <StepCardNote icon="alert-triangle">{words.transferOnHold}</StepCardNote>
  ) : pendingReviewNote ? (
    <StepCardNote icon="clock">{words.proofUnderReview}</StepCardNote>
  ) : undefined;

  return (
    <StepCard
      step={step}
      title={words.cardTitle}
      headingId={headingId}
      // The instruction is only true while the control it describes is on the page.
      description={uploadable ? words.transferInstruction : undefined}
      status={statusPill}
      footer={footer}
      footerTone={
        !uploadable && payment.competitionUnderReview && showsTransferHold ? "danger" : "neutral"
      }
    >
      <div className="payment-columns" data-single={!showsInstructions || undefined}>
        <dl className="payment-amount">
          <div>
            <dt>{words.amountLabel}</dt>
            <dd className="payment-amount-value">
              {formatRupiah(
                payment.priceNow?.amount ?? payment.owedAmount,
                payment.currency,
                language,
              )}
            </dd>
          </div>
          {payment.priceNow?.rise ? (
            <div>
              <dt>{words.nextPriceLabel}</dt>
              <dd>
                {words.nextPriceBeforeDate(
                  formatRupiah(payment.priceNow.rise.amount, payment.currency, language),
                )}{" "}
                <time dateTime={payment.priceNow.rise.on}>
                  {formatWib(payment.priceNow.rise.on, "dayMonthShortNumeric", language)}
                </time>
              </dd>
            </div>
          ) : null}
          <PaymentDeadline deadline={deadline} />
        </dl>

        {showsInstructions ? (
          <PaymentInstructions
            instructions={payment.instructions}
            instructionsHiddenFromViewer={payment.instructionsHiddenFromViewer}
            canResubmitProof={payment.canResubmitProof}
            id={instructionsId}
          />
        ) : null}
      </div>

      <PaymentStateNotice payment={payment} />

      {uploadable ? (
        <div className="upload-row" data-no-lead-icon>
          <div className="upload-row-text">
            <FormLabel htmlFor={inputId} required>
              {payment.canResubmitProof ? words.uploadNewLabel : words.uploadLabel}
            </FormLabel>
            <p className="form-help">{words.formatsAndSizeLimit(PAYMENT_PROOF_FORMAT_HINT)}</p>
          </div>
          <div className="upload-row-actions">
            <span className="form-help">
              {selectedFile ? selectedFile.name : words.noFileChosen}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              leadingIcon={<Icon name="upload" size="sm" aria-hidden="true" />}
            >
              {words.chooseFile}
            </Button>
          </div>
          <input
            id={inputId}
            ref={fileInputRef}
            type="file"
            accept={PAYMENT_PROOF_ACCEPT_ATTRIBUTE}
            onChange={handleFileSelect}
            className="sr-only"
            aria-describedby={payment.instructions ? instructionsId : undefined}
          />
        </div>
      ) : null}
    </StepCard>
  );
}

/**
 * The whole panel for a payment whose payer withdrew the registration it belongs to.
 *
 * No deadline, amount, account or QRIS: the person withdrew, so each of them would describe money
 * they no longer owe, and the deadline passing would otherwise be reported as an automatic
 * cancellation nobody withdrew.
 */
function WithdrawnRegistrationNotice({ step, headingId }: { step: number; headingId: string }) {
  const words = useWords(CANDIDATE_PAYMENT_WORDS);

  return (
    <StepCard step={step} title={words.cardTitle} headingId={headingId}>
      <Feedback tone="info">{words.registrationWithdrawn}</Feedback>
    </StepCard>
  );
}

/** This panel's sentence for the refusal's code, or the action's fallback. */
export const refusalMessage = async (
  response: Response,
  surfaceCopy: SurfaceCopy,
  fallback: string,
  language: AppLanguage,
): Promise<string> => {
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: string; message?: string; details?: { senderName?: string } };
  } | null;
  const error = payload?.error;
  if (error?.code === "team_payment_proof_already_sent") {
    const words = wordsIn(CANDIDATE_PAYMENT_WORDS, language);
    const senderName = error.details?.senderName;
    if (senderName) return words.teamProofRefused(shownStoredText(senderName, language));
    return words.teamProofRefusedUnnamed(error.message || fallback);
  }
  return errorMessageFor(error?.code, surfaceCopy, fallback, language);
};

/**
 * Where to send the money, as snapshotted when the payment was created.
 *
 * Renders as a definition list rather than prose because the account number is a value the
 * candidate copies digit by digit into a banking app, and a number buried in a sentence is the
 * easiest thing on this page to mistype.
 */
function PaymentInstructions({
  instructions,
  instructionsHiddenFromViewer,
  canResubmitProof,
  id,
}: {
  instructions: CandidatePaymentPanelProps["payment"]["instructions"];
  instructionsHiddenFromViewer: boolean;
  canResubmitProof: boolean;
  id: string;
}) {
  const words = useWords(CANDIDATE_PAYMENT_WORDS);

  // The details are withheld on purpose from a member who did not send the standing proof, so the
  // missing-account warning would tell them something false.
  if (!instructions && instructionsHiddenFromViewer) return null;

  if (!instructions) {
    // A DEFINED STATE, not a blank. A payment whose snapshot is missing predates the snapshot
    // table; the candidate needs to be told to ask rather than left staring at an empty card.
    return <Feedback tone="warning">{words.accountDetailsMissing}</Feedback>;
  }

  const hasBankDetails =
    instructions.bankName !== null ||
    instructions.accountNumber !== null ||
    instructions.accountHolderName !== null;

  // An organizer can type a dash or a hint such as "lihat QRIS" as the account number, so only a
  // number with a digit is one a payer can transfer to.
  const hasCompleteBankAccount =
    Boolean(instructions.bankName) &&
    Boolean(instructions.accountHolderName) &&
    /[0-9]/.test(instructions.accountNumber ?? "");

  const showsQris = instructions.qris.kind === "shown" || instructions.qris.kind === "unavailable";

  // No heading over nothing: a QRIS-only snapshot that the viewer may not scan has no content here.
  if (!hasBankDetails && !showsQris && !instructions.instructionsNote) return null;

  return (
    <div id={id} className="payment-instructions">
      <h3 className="payment-instructions-title">{words.destinationTitle}</h3>

      {hasBankDetails ? (
        <dl className="payment-instructions-pairs">
          {instructions.bankName ? (
            <div>
              <dt>{words.bankLabel}</dt>
              <dd>{instructions.bankName}</dd>
            </div>
          ) : null}
          {instructions.accountNumber ? (
            <div>
              <dt>{words.accountNumberLabel}</dt>
              <dd className="payment-account-number">
                <span className="data-text">{instructions.accountNumber}</span>
                <CopyAccountNumberButton accountNumber={instructions.accountNumber} />
              </dd>
            </div>
          ) : null}
          {instructions.accountHolderName ? (
            <div>
              <dt>{words.accountHolderLabel}</dt>
              <dd>{instructions.accountHolderName}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {/* A shown or unavailable QRIS carries this sentence itself. */}
      {canResubmitProof && hasBankDetails && !showsQris ? (
        <p className="muted-copy">{words.doNotTransferAgain}</p>
      ) : null}

      {instructions.qris.kind === "shown" ? (
        <QrisCode
          key={instructions.qris.url}
          url={instructions.qris.url}
          canResubmitProof={canResubmitProof}
          hasCompleteBankAccount={hasCompleteBankAccount}
        />
      ) : null}

      {instructions.qris.kind === "unavailable" ? (
        <QrisUnavailableLine
          canResubmitProof={canResubmitProof}
          hasCompleteBankAccount={hasCompleteBankAccount}
        />
      ) : null}

      {instructions.instructionsNote ? (
        <p className="payment-instructions-note">
          <Icon name="info" size="sm" aria-hidden="true" />
          <span>{instructions.instructionsNote}</span>
        </p>
      ) : null}
    </div>
  );
}

// The account number is copied digit by digit into a banking app, so one press puts it on the
// clipboard.
function CopyAccountNumberButton({ accountNumber }: { accountNumber: string }) {
  const { addToast } = useToast();
  const words = useWords(CANDIDATE_PAYMENT_WORDS);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(accountNumber);
      addToast({ type: "success", message: words.accountNumberCopied });
    } catch {
      addToast({ type: "error", message: words.accountNumberNotCopied });
    }
  };
  return (
    <IconButton
      icon="copy"
      variant="outline"
      label={words.copyAccountNumber}
      onClick={() => void copy()}
    />
  );
}

/**
 * The organiser's QRIS on a fixed white plate, and the sentence that points at it.
 *
 * The plate stays white in both themes because a transparent QRIS is black modules on nothing, and
 * a phone camera cannot read that against a dark surface. The image loads eagerly: the link lives
 * an hour, and a deferred request made after that would break.
 *
 * An image that fails, whether after the page is interactive or before it, becomes the unavailable
 * line. Signing never checks that the object exists, so a missing object still gets a valid link.
 */
function QrisCode({
  url,
  canResubmitProof,
  hasCompleteBankAccount,
}: {
  url: string;
  canResubmitProof: boolean;
  hasCompleteBankAccount: boolean;
}) {
  const words = useWords(CANDIDATE_PAYMENT_WORDS);
  const [imageFailed, setImageFailed] = useState(false);

  // The error event of an image that failed before hydration has already fired and is not replayed,
  // so the element is checked when it is attached.
  const failIfAlreadyBroken = useCallback((image: HTMLImageElement | null) => {
    if (image && image.complete && image.naturalWidth === 0) {
      setImageFailed(true);
    }
  }, []);

  if (imageFailed) {
    return (
      <QrisUnavailableLine
        canResubmitProof={canResubmitProof}
        hasCompleteBankAccount={hasCompleteBankAccount}
      />
    );
  }

  return (
    <>
      <div className="qris-plate">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={failIfAlreadyBroken}
          src={url}
          alt={words.qrisImageName}
          loading="eager"
          onError={() => setImageFailed(true)}
        />
      </div>
      <p className="muted-copy">{canResubmitProof ? words.doNotTransferAgain : words.qrisScan}</p>
    </>
  );
}

function QrisUnavailableLine({
  canResubmitProof,
  hasCompleteBankAccount,
}: {
  canResubmitProof: boolean;
  hasCompleteBankAccount: boolean;
}) {
  const words = useWords(CANDIDATE_PAYMENT_WORDS);

  return (
    <>
      {canResubmitProof ? <p className="muted-copy">{words.doNotTransferAgain}</p> : null}
      <p className="muted-copy">
        {hasCompleteBankAccount
          ? words.qrisUnavailableUseAccount
          : words.qrisUnavailableContactOrganizer}
      </p>
    </>
  );
}

/**
 * The deadline, and what it currently means.
 *
 * A bare timestamp is not enough on this surface. It cannot say whether the date is tomorrow or
 * next month, and (the case the ruling is about) it cannot say that the deadline has stopped
 * applying because the candidate's evidence is with the organiser. Rendered as a countdown next to
 * a pending proof, a date tells someone who already paid that they are late, which is how a person
 * transfers twice.
 *
 * The instant shown is the payment's own snapshot (DEC-0169). It is never recomputed from the
 * competition's window, so an organiser shortening that window does not move a deadline already
 * promised to someone mid-transfer.
 */
function PaymentDeadline({ deadline }: { deadline: PaymentDeadlineState }) {
  const words = useWords(CANDIDATE_PAYMENT_WORDS);

  if (deadline.kind === "none") return null;

  // The note says what the date means now. A suspended deadline is struck through so a payer whose
  // proof is with the organiser does not read it as a date they are late for.
  const note =
    deadline.kind === "settled"
      ? words.deadlineNotes.settled
      : deadline.kind === "suspended"
        ? words.deadlineNotes.suspended
        : deadline.kind === "passed"
          ? words.deadlineNotes.passed
          : null;

  return (
    <div>
      <dt>{words.deadlineLabel}</dt>
      <dd className="payment-deadline" data-kind={deadline.kind}>
        <span className="payment-deadline-date data-text">
          <LocalDate value={deadline.dueAt} format="shortDateTime" />
        </span>
        {note ? <span className="payment-deadline-note">{note}</span> : null}
      </dd>
    </div>
  );
}

/**
 * What the candidate needs to know about the current state, as page content rather than a toast.
 *
 * A rejection reason is the instruction the candidate works from, so it has to survive a reload.
 * That is precisely the case a toast cannot serve.
 */
function PaymentStateNotice({ payment }: { payment: CandidatePaymentPanelProps["payment"] }) {
  const words = useWords(CANDIDATE_PAYMENT_WORDS);
  const language = useLanguage();
  const sentByAnother = payment.proofSender !== null && !payment.proofSender.isViewer;
  if (sentByAnother) {
    return (
      <>
        <Feedback tone="info">
          {words.teamProofSentBy(shownStoredText(payment.proofSender!.name, language))}
        </Feedback>
        <PaymentOutcomeNotice payment={payment} />
      </>
    );
  }

  if (payment.isTeamPayment && payment.canSubmitProof) {
    return <Feedback tone="info">{words.teamOneTransfer}</Feedback>;
  }

  return <PaymentOutcomeNotice payment={payment} />;
}

function PaymentOutcomeNotice({ payment }: { payment: CandidatePaymentPanelProps["payment"] }) {
  const words = useWords(CANDIDATE_PAYMENT_WORDS);
  const noticeWords = useWords(PAYMENT_NOTICE_WORDS);
  const language = useLanguage();

  // A payer who withdrew never reaches this branch, because the panel shows only the withdrawal
  // notice. Whether the person may register again is the registration card's answer, not this
  // message's: the panel cannot tell an individual payment from a team captain's.
  if (payment.status === "expired") {
    return <Feedback tone="error">{words.expired}</Feedback>;
  }

  if (payment.status === "succeeded") {
    return <Feedback tone="success">{words.verified}</Feedback>;
  }

  if (!payment.proof) return null;

  if (payment.proof.status === "pending_review") {
    // Outside a staff review the card's bar carries this sentence.
    if (!payment.competitionUnderReview) return null;
    return <Feedback tone="info">{words.proofUnderReview}</Feedback>;
  }

  if (payment.proof.status === "verified") return null;

  // While staff review the competition the panel's frozen sentence replaces the guidance after a
  // rejection or a void, which points at a deadline and an upload the panel no longer shows.
  if (payment.competitionUnderReview) return null;

  const registrationCanceled = payment.registrationStatus === "cancelled";
  const wordNextStep = (mayResubmit: boolean): string | null =>
    wordNextStepAfterClosedProof(
      {
        mayResubmit,
        deadline: payment.dueAt,
        competitionFrozen: payment.competitionUnderReview,
        now: new Date(),
        language,
      },
      () => words.deadlineAbove,
    );

  // A void is not a ruling on the evidence, so no reason is shown and a new proof is always allowed.
  if (payment.proof.status === "voided") {
    if (registrationCanceled) return null;
    return (
      <Feedback tone="warning" lead={noticeWords.voided.inboxOpening}>
        {wordNextStep(true)}
      </Feedback>
    );
  }

  // BOTH BRANCHES OF A REJECTION NAME THE DEADLINE, and the barred one needs it more.
  //
  // A rejection gives 24 hours from the decision, at the latest until the event starts. A payer who
  // may not send again also cannot cancel (a proof exists, so that affordance is withheld), which
  // leaves asking Lombakita staff as the only action and the deadline as the only thing moving.
  const { resubmissionAllowed, rejectionReason } = payment.proof;
  const reasonSentence = words.rejectionReason(asSentence(rejectionReason ?? "—"));
  // A canceled registration has nothing left to send or to meet.
  const nextStep = registrationCanceled ? null : wordNextStep(resubmissionAllowed);
  return (
    <Feedback
      tone={resubmissionAllowed ? "warning" : "error"}
      lead={resubmissionAllowed ? words.rejected : words.rejectedForGood}
    >
      {nextStep ? `${reasonSentence} ${nextStep}` : reasonSentence}
    </Feedback>
  );
}
