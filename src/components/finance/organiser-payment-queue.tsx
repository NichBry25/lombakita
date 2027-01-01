"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  ButtonLink,
  CheckboxField,
  DetailList,
  EmptyState,
  FormError,
  FormField,
  FormLabel,
  FormTextarea,
  Icon,
  SideScrollRow,
} from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { ShortDateWithTime } from "@/components/ui/local-date";
import { asSentence, formatRupiah } from "@/lib/finance/payment-display";
import { PROOF_STATUS_TONES } from "@/lib/finance/proof-display";
import { addressInLanguage } from "@/lib/language/english-address";
import { PROOF_CHECK_WORDS } from "@/lib/language/words/proof-check-words";
import { formatFileSize } from "@/lib/text/format-file-size";
import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

export type OrganiserProofView = {
  proofId: string;
  status: ManualPaymentProofStatus;
  submittedAt: string;
  originalFileName: string;
  fileSizeBytes: number;
  owedAmount: number;
  currency: string;
  dueAt: string | null;
  payerDisplayName: string;
  sentByDisplayName: string;
  priorAttempts: number;
  firstProofSubmittedAt: string | null;
  wasRejectedBefore: boolean;
  rejectionReason: string | null;
  resubmissionAllowed: boolean;
};

const wasSentAfterDeadline = (proof: OrganiserProofView): boolean =>
  proof.dueAt !== null && Date.parse(proof.submittedAt) > Date.parse(proof.dueAt);

// Null unless an earlier proof was sent before the one on the card.
const earlierFirstProofTime = (proof: OrganiserProofView): string | null => {
  const { firstProofSubmittedAt, submittedAt } = proof;
  if (firstProofSubmittedAt === null) return null;
  return Date.parse(firstProofSubmittedAt) < Date.parse(submittedAt) ? firstProofSubmittedAt : null;
};

type Props = {
  expectedUserId: string;
  institutionSlug: string;
  competitionId: string;
  proofs: OrganiserProofView[];
};

/**
 * The organiser's bukti transfer review queue.
 *
 * VERDICT CONTROLS ARE WITHHELD on anything not awaiting review. A verified payment cannot be
 * un-verified here, because reversing it writes a compensating ledger event, which is a
 * finance_ops correction. A rejected one is reopened by the candidate submitting again, not by the
 * organiser. Rendering either control disabled would advertise an action this surface does not own
 * and send the reviewer looking for the permission that would enable it.
 */
export function OrganiserPaymentQueue({
  expectedUserId,
  institutionSlug,
  competitionId,
  proofs,
}: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  const { openModal } = useModal();
  const language = useLanguage();
  const words = useWords(PROOF_CHECK_WORDS);
  // Keyed by proof id and action, so the spinner sits on the control that was pressed. A shared
  // boolean would spin every row's buttons at once.
  const [pendingAction, setPendingAction] = useState<string | null>(null);

  const base = `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/payment-proofs`;

  const openProofFile = async (proofId: string) => {
    setPendingAction(`view:${proofId}`);
    try {
      const viewPath = `${base}/${proofId}/view`;
      const response = await sessionFetch(expectedUserId, viewPath, { method: "POST" });

      if (!response.ok) {
        const code = await readErrorCode(response);
        addToast({
          type: "error",
          message: errorMessageFor(code, words.refusals, words.fallbacks.open, language),
        });
        return;
      }

      const { url } = (await response.json()) as { url: string };
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      addToast({ type: "error", message: words.proofNotOpened });
    } finally {
      setPendingAction(null);
    }
  };

  // Both verdict pop-ups show the waiting and the failure themselves, so this reports an outcome
  // and leaves the toast for the success only.
  const sendVerdict = async (
    proofId: string,
    body: Record<string, unknown>,
    successMessage: string,
  ): Promise<ModalOutcome> => {
    try {
      const response = await sessionFetch(expectedUserId, `${base}/${proofId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const code = await readErrorCode(response);
        return {
          ok: false,
          message: errorMessageFor(code, words.refusals, words.fallbacks.decision, language),
        };
      }

      addToast({ type: "success", message: successMessage });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: words.decisionNotSent };
    }
  };

  const confirmVerify = (proof: OrganiserProofView) => {
    // Confirmed rather than immediate: verifying writes a `succeeded` ledger event and a fee
    // accrual, and the ledger is append-only, so there is no undo on this surface. The dialog names
    // the amount because that figure is what the organiser is asserting they received.
    //
    // The middle sentence is the operational instruction. The page states it once above the queue
    // as context, and the dialog repeats it at the moment the reviewer commits, because the
    // transfer lands in the institution's own account and their bank statement is the only record
    // that can confirm it.
    //
    // Verifying cannot be undone here, so focus starts on the safe choice and an Enter on open
    // cancels.
    openModal({
      title: words.verifyTitle,
      body: (
        <>
          <p>
            {words.verifyStatement(
              formatRupiah(proof.owedAmount, proof.currency, language),
              proof.payerDisplayName,
            )}
          </p>
          <ButtonLink
            variant="link"
            size="sm"
            href={addressInLanguage(language, "/syarat-ketentuan#biaya-pendaftaran")}
            target="_blank"
            rel="noopener noreferrer"
          >
            {words.paymentRulesLink}
          </ButtonLink>
        </>
      ),
      initialFocus: "safe",
      actions: [
        { label: words.cancel },
        {
          label: words.verify,
          variant: "primary",
          onClick: () => sendVerdict(proof.proofId, { action: "verify" }, words.verified),
        },
      ],
    });
  };

  // The reject decision carries a reason and a resubmission choice that live in form state, so the
  // form owns its fields and the footer submits it.
  const openRejectForm = (proof: OrganiserProofView) => {
    openModal({
      title: words.rejectTitle,
      wide: true,
      formId: rejectFormId(proof.proofId),
      body: <RejectForm proof={proof} onSubmit={sendVerdict} />,
      actions: [{ label: words.cancel }, { label: words.reject, variant: "primary" }],
    });
  };

  if (proofs.length === 0) {
    return (
      <section className="page-card">
        <EmptyState
          kind="nothing-yet"
          size="compact"
          title={words.emptyTitle}
          description={words.emptyDescription}
        />
      </section>
    );
  }

  return (
    <ul className="proof-cards">
      {proofs.map((proof) => {
        const reviewable = proof.status === "pending_review";
        const viewing = pendingAction === `view:${proof.proofId}`;
        const sentBySomeoneElse =
          proof.sentByDisplayName !== null && proof.sentByDisplayName !== proof.payerDisplayName;
        const priorAttemptsLine =
          proof.priorAttempts > 0 ? words.priorAttempts(proof.priorAttempts) : null;
        const firstProofSentAt = earlierFirstProofTime(proof);

        return (
          <li key={proof.proofId} className="page-card proof-card">
            <div className="page-card-head">
              <h2>{proof.payerDisplayName}</h2>
              <span className="page-card-head-action">
                <span className="status-badge" data-status={PROOF_STATUS_TONES[proof.status]}>
                  {words.statuses[proof.status]}
                </span>
              </span>
            </div>

            <dl className="stat-columns">
              <div>
                <dt>{words.amountLabel}</dt>
                <dd>{formatRupiah(proof.owedAmount, proof.currency, language)}</dd>
              </div>
              <div>
                <dt>{words.sentAtLabel}</dt>
                <dd className="stat-columns-date">
                  <ShortDateWithTime value={proof.submittedAt} />
                  {wasSentAfterDeadline(proof) ? (
                    <>
                      {" "}
                      <span className="status-badge" data-status="overdue">
                        {words.late}
                      </span>
                    </>
                  ) : null}
                </dd>
              </div>
              {firstProofSentAt ? (
                <div>
                  <dt>{words.firstProofLabel}</dt>
                  <dd className="stat-columns-date">
                    <ShortDateWithTime value={firstProofSentAt} />
                  </dd>
                </div>
              ) : null}
              {proof.dueAt ? (
                <div>
                  <dt>{words.deadlineLabel}</dt>
                  <dd className="stat-columns-date">
                    <ShortDateWithTime value={proof.dueAt} />
                  </dd>
                </div>
              ) : null}
              {sentBySomeoneElse ? (
                <div>
                  <dt>{words.sentByLabel}</dt>
                  <dd className="stat-columns-date">{proof.sentByDisplayName}</dd>
                </div>
              ) : null}
            </dl>

            <div className="file-row proof-card-rule">
              <span className="file-row-tile" aria-hidden="true">
                <Icon name="file" />
              </span>
              <div className="file-row-text">
                <SideScrollRow as="p" className="file-row-name">
                  {proof.originalFileName}
                </SideScrollRow>
                <div className="file-row-actions">
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    leadingIcon={<Icon name="eye" size="sm" aria-hidden="true" />}
                    loading={viewing}
                    onClick={() => void openProofFile(proof.proofId)}
                  >
                    {words.viewProof}
                  </Button>
                  <span className="record-meta">{formatFileSize(proof.fileSizeBytes)}</span>
                </div>
              </div>
            </div>

            {proof.status === "rejected" && proof.rejectionReason ? (
              <dl className="proof-card-rule proof-card-reason">
                <dt>{words.reasonLabel}</dt>
                <dd>
                  {asSentence(proof.rejectionReason)}
                  {proof.resubmissionAllowed ? words.mayResend : words.mayNotResend}
                </dd>
              </dl>
            ) : null}

            {reviewable || priorAttemptsLine !== null ? (
              <div className="proof-card-rule proof-card-footer">
                {priorAttemptsLine !== null ? (
                  <p className="proof-card-note">
                    <Icon name="info" aria-hidden="true" />
                    {priorAttemptsLine}
                    {firstProofSentAt ? ` ${words.feeIsPriceAtFirstProof}` : null}
                  </p>
                ) : null}
                {reviewable ? (
                  <div className="proof-card-actions">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={words.rejectName}
                      onClick={() => openRejectForm(proof)}
                    >
                      {words.reject}
                    </Button>
                    <Button type="button" size="sm" onClick={() => confirmVerify(proof)}>
                      {words.verify}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const rejectFormId = (proofId: string) => `reject-form-${proofId}`;

/**
 * The rejection reason, what the rejection gives the payer and, from the second rejection on, the
 * organiser's decision to forbid a new proof. The server refuses that at the first rejection.
 *
 * Resubmission defaults to ALLOWED. Barring it strands the payer until finance_ops intervenes, so
 * it is opt-in: a reviewer who simply wants a clearer photograph must not have to notice a checkbox
 * in order to avoid ending someone's registration.
 *
 * The pop-up footer submits this form. An empty reason shows the field error and sends nothing.
 */
function RejectForm({
  proof,
  onSubmit,
}: {
  proof: OrganiserProofView;
  onSubmit: (
    proofId: string,
    body: Record<string, unknown>,
    message: string,
  ) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const words = useWords(PROOF_CHECK_WORDS);
  const [reason, setReason] = useState("");
  const [barred, setBarred] = useState(false);
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);

  const reasonId = `reject-reason-${proof.proofId}`;
  const reasonErrorId = `reject-reason-error-${proof.proofId}`;
  const barredId = `reject-barred-${proof.proofId}`;
  const trimmedReason = reason.trim();
  const showsReasonError = hasTriedToSubmit && trimmedReason.length === 0;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmedReason.length === 0) return;
    void runModalTask(() =>
      onSubmit(
        proof.proofId,
        { action: "reject", reason: trimmedReason, resubmissionAllowed: !barred },
        words.rejected,
      ),
    );
  };

  return (
    <form
      id={rejectFormId(proof.proofId)}
      noValidate
      onSubmit={submit}
      className="stack-md reject-proof-form"
    >
      <DetailList rows={[{ label: words.participantLabel, value: proof.payerDisplayName }]} />

      <p aria-live="polite">{barred ? words.barredWindow : words.newProofWindow}</p>

      <FormField>
        <FormLabel htmlFor={reasonId} required>
          {words.rejectionReasonLabel}
        </FormLabel>
        <FormTextarea
          id={reasonId}
          value={reason}
          rows={3}
          onChange={(event) => setReason(event.target.value)}
          placeholder={words.rejectionReasonPlaceholder}
          aria-invalid={showsReasonError ? true : undefined}
          aria-describedby={showsReasonError ? reasonErrorId : undefined}
        />
        {showsReasonError ? (
          <FormError id={reasonErrorId}>{words.refusals.manual_proof_reason_required}</FormError>
        ) : null}
      </FormField>

      {proof.wasRejectedBefore ? (
        <CheckboxField
          id={barredId}
          checked={barred}
          onChange={(event) => setBarred(event.target.checked)}
        >
          {words.barTick}
        </CheckboxField>
      ) : null}
    </form>
  );
}
