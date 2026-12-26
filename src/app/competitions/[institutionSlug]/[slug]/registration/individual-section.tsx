"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  Feedback,
  FormField,
  FormLabel,
  FormTextareaWithLimit,
  InfoHint,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_ACTION_WORDS } from "@/lib/language/words/competition-action-words";
import { COMPETITION_LABEL_WORDS } from "@/lib/language/words/competition-label-words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { REGISTRATION_PAGE_WORDS } from "@/lib/language/words/registration-page-words";
import { SESSION_MISMATCH_CODE, sessionFetch } from "@/lib/session/session-fetch";

type RegistrationStatus = "confirmed" | "cancelled" | "pending_payment";

type Registration = {
  id: string;
  status: RegistrationStatus;
};

type CTAState = "open" | "closed" | "not_yet_open";

type Props = {
  competitionId: string;
  competitionTitle: string;
  // The cabang this section registers in. Absent for a competition that holds none.
  categoryId?: string | null;
  ctaState: CTAState;
  initialRegistration: Registration | null;
  expectedUserId: string;
  modeLabel: string;
  // DEC-0131's third predicate, resolved server-side: a bukti transfer exists on this
  // registration's payment group in ANY status. When true the cancel control is WITHHELD, not
  // rendered disabled, and not rendered and then refused.
  cancellationClosedByPaymentProof: boolean;
  // The row is a team row, so the individual cancel is withheld and the team section is the way
  // out. Separate from the proof flag: its sentence speaks of a sent transfer proof.
  cancellationClosedForTeamRow: boolean;
  // The organiser cannot take payment, so a new entrant has nothing to do here. The register
  // control is WITHHELD rather than disabled, and the sentence explaining its absence takes its
  // place. A disabled "Daftar" invites a candidate to look for the permission that would enable it,
  // and no permission of theirs would.
  registrationWithheld: boolean;
  registerAgainClosedByPaymentProof: boolean;
  // The fee the page shows, sent with the registration so the server can refuse another one.
  // Absent states none.
  shownFeeAmount?: number | null;
};

const refusalMessagesOf = (language: AppLanguage): Record<string, string> => {
  const sharedRefusals = wordsIn(COMPETITION_REFUSAL_WORDS, language);
  return {
    ...wordsIn(REGISTRATION_PAGE_WORDS, language).refusals,
    registration_host_of_competition: wordsIn(COMPETITION_PAGE_WORDS, language).hostCannotJoin,
    institution_suspended: sharedRefusals.institution_suspended,
    competition_frozen: sharedRefusals.competition_frozen,
    competition_registration_paused: sharedRefusals.competition_registration_paused,
    registration_fee_changed: sharedRefusals.registration_fee_changed,
    rate_limited: sharedRefusals.rate_limited,
    competition_not_found: wordsIn(COMPETITION_ACTION_WORDS, language).save.competitionNotFound,
    [SESSION_MISMATCH_CODE]: sharedRefusals.session_user_mismatch,
  };
};

const messageFor = (code: string | undefined, language: AppLanguage): string =>
  (code && refusalMessagesOf(language)[code]) ??
  wordsIn(COMPETITION_REFUSAL_WORDS, language).somethingWentWrong;

const describeRegisterAgain = (
  registerAgainClosedByPaymentProof: boolean,
  ctaState: CTAState,
  registrationWithheld: boolean,
  language: AppLanguage,
): string => {
  const words = wordsIn(REGISTRATION_PAGE_WORDS, language);
  if (registerAgainClosedByPaymentProof) return words.registerAgainClosedByProof;
  if (ctaState !== "open") return words.registerAgainOnlyWhileOpen;
  if (registrationWithheld) return words.registerAgainWaitsForPayment;
  return words.registerAgainAvailable;
};

const CANCEL_FORM_ID = "cancel-registration-form";

// The pop-up footer submits this form. An empty reason shows the field error and sends nothing.
function CancelReasonForm({
  competitionTitle,
  onConfirm,
}: {
  competitionTitle: string;
  onConfirm: (reason: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const words = useWords(REGISTRATION_PAGE_WORDS);
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmed = reason.trim();
  const reasonError =
    hasTriedToSubmit && trimmed.length === 0 ? words.cancelReasonMissing : undefined;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmed.length === 0) return;
    void runModalTask(() => onConfirm(trimmed));
  };

  return (
    <form id={CANCEL_FORM_ID} noValidate onSubmit={submit} className="stack-md">
      <p>{words.cancelDialogSummary(competitionTitle)}</p>
      <FormField>
        <FormLabel htmlFor="cancel-registration-reason" required>
          {words.cancelReasonLabel}
        </FormLabel>
        <FormTextareaWithLimit
          id="cancel-registration-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={4}
          maxLength={500}
          placeholder={words.cancelReasonPlaceholder}
          error={reasonError}
        />
      </FormField>
    </form>
  );
}

export function IndividualRegistrationSection({
  competitionId,
  competitionTitle,
  categoryId = null,
  ctaState,
  initialRegistration,
  expectedUserId,
  modeLabel,
  cancellationClosedByPaymentProof,
  cancellationClosedForTeamRow,
  registrationWithheld,
  registerAgainClosedByPaymentProof,
  shownFeeAmount,
}: Props) {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(REGISTRATION_PAGE_WORDS);
  const pageWords = useWords(COMPETITION_PAGE_WORDS);
  const labelWords = useWords(COMPETITION_LABEL_WORDS);
  const refusalWords = useWords(COMPETITION_REFUSAL_WORDS);
  const [registration, setRegistration] = useState<Registration | null>(initialRegistration);
  const [loading, setLoading] = useState(false);

  const handleRegister = async () => {
    setLoading(true);
    try {
      const res = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/registrations`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ categoryId, expectedFeeAmount: shownFeeAmount }),
        },
      );
      const body = (await res.json()) as { registration?: Registration; error?: { code?: string } };
      if (!res.ok || !body.registration) {
        addToast({ type: "error", message: messageFor(body.error?.code, language) });
      } else {
        setRegistration(body.registration);
        router.refresh();
      }
    } catch {
      addToast({ type: "error", message: refusalWords.networkWentWrong });
    } finally {
      setLoading(false);
    }
  };

  const submitCancel = async (reason: string): Promise<ModalOutcome> => {
    if (!registration) {
      return { ok: false, message: messageFor("registration_not_found", language) };
    }
    try {
      const res = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/registrations/${registration.id}`,
        {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cancellationReason: reason }),
        },
      );
      const body = (await res.json()) as {
        registration?: Registration;
        error?: { code?: string };
      };
      if (!res.ok || !body.registration) {
        return { ok: false, message: messageFor(body.error?.code, language) };
      }
      setRegistration(body.registration);
      addToast({ type: "success", message: words.canceledMessage });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: refusalWords.networkWentWrong };
    }
  };

  const handleCancel = () => {
    if (!registration) return;
    openModal({
      title: words.cancelDialogTitle,
      wide: true,
      formId: CANCEL_FORM_ID,
      body: <CancelReasonForm competitionTitle={competitionTitle} onConfirm={submitCancel} />,
      actions: [
        { label: words.keepRegistration },
        { label: words.cancelRegistration, variant: "primary", tone: "danger" },
      ],
    });
  };

  const registerButton = (
    <Button
      onClick={handleRegister}
      loading={loading}
      disabled={ctaState !== "open"}
      variant="primary"
      size="lg"
    >
      {modeLabel}
    </Button>
  );

  const offersRegisterAgain =
    !registerAgainClosedByPaymentProof && ctaState === "open" && !registrationWithheld;

  const cancelWithheld = cancellationClosedForTeamRow || cancellationClosedByPaymentProof;
  const cancelWithheldSentence = cancellationClosedForTeamRow
    ? words.refusals.registration_team_row_use_team_flow
    : words.cancelClosedByProof;

  const isConfirmed = registration?.status === "confirmed";
  const isCancelled = registration?.status === "cancelled";
  // Any other state, a pending payment included, keeps the register control as before.
  const isOtherState = !isConfirmed && !isCancelled;
  const offersRegister = isOtherState && !registrationWithheld;

  return (
    <section className="page-card registration-path-card">
      <div className="page-card-head">
        <h2>{labelWords.mode.individual}</h2>
        <div className="page-card-head-action">
          {isConfirmed ? (
            <span className="status-badge" data-status="open">
              {pageWords.registered}
            </span>
          ) : null}
          {isCancelled ? (
            <span className="status-badge" data-status="closed">
              {words.registrationCanceled}
            </span>
          ) : null}
          {offersRegister || (isCancelled && offersRegisterAgain) ? registerButton : null}
        </div>
      </div>

      {isConfirmed && !cancelWithheld ? (
        <div className="registration-card-line">
          <Button
            onClick={handleCancel}
            loading={loading}
            variant="link"
            size="sm"
            className="danger-link"
          >
            {words.cancelRegistration}
          </Button>
          <InfoHint text={words.cancellationPolicy} />
        </div>
      ) : null}
      {/* WITHHELD, not disabled. A disabled cancel button next to a registration the candidate
          believes they have paid for reads as a permission they might be able to obtain; the rule
          is that the decision has left their hands, and the sentence says so. */}
      {isConfirmed && cancelWithheld ? (
        <Feedback tone="neutral">{cancelWithheldSentence}</Feedback>
      ) : null}
      {isCancelled ? (
        <p className="muted-copy">
          {describeRegisterAgain(
            registerAgainClosedByPaymentProof,
            ctaState,
            registrationWithheld,
            language,
          )}
        </p>
      ) : null}
      {/* Stands where the register control would have been. An empty card is the same failure the
          withholding exists to avoid: it removes the control and leaves the candidate to work out
          why on their own. */}
      {isOtherState && registrationWithheld ? (
        <Feedback tone="neutral">{words.individualWithheld}</Feedback>
      ) : null}
    </section>
  );
}
