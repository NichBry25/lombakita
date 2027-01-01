"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { isRegistrationEndPast } from "@/lib/competitions/competition-timeline";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CAPTAIN_OFFER_WORDS } from "@/lib/language/words/captain-offer-words";
import { COMPETITION_ACTION_WORDS } from "@/lib/language/words/competition-action-words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { REGISTRATION_PAGE_WORDS } from "@/lib/language/words/registration-page-words";
import { TEAM_CARD_WORDS, type TeamCardWords } from "@/lib/language/words/team-card-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import { getTeamRoleLabel } from "@/lib/access/role-labels";
import { formatDisplayToken } from "@/lib/text/capitalize";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import {
  Button,
  Feedback,
  FormActionBar,
  FormField,
  FormHelp,
  FormInput,
  FormLabel,
  FormTextareaWithLimit,
  Icon,
  IconButton,
  InfoHint,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";

type Member = {
  membershipId: string;
  role: "captain" | "member" | string;
  // Null for a member whose account is deleted.
  name: string | null;
  isViewer: boolean;
  accountDeleted: boolean;
};

type PendingInvitation = {
  id: string;
  expiresAt: string;
  // Whom the invitation is for, told to the captain only.
  invitee?: string;
};

type TeamSnapshot = {
  id: string;
  name: string;
  viewerIsCaptain: boolean;
  status: "forming" | "submitted" | "cancelled" | string;
};

type Props = {
  competitionId: string;
  // The cabang a new team is created in. Absent for a competition that holds none.
  categoryId?: string | null;
  competitionMode: "individual" | "team" | "both" | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  registrationOpen: boolean;
  expectedUserId: string;
  initialTeam: TeamSnapshot | null;
  initialMembers: Member[];
  initialPendingInvitations: PendingInvitation[];
  // DEC-0131's third predicate, resolved server-side from ANY member's registration row: a bukti
  // transfer exists on the team's payment group in ANY status. When true the team cancel control is
  // WITHHELD. A team pays once, so this is a fact about the team, not about the captain.
  cancellationClosedByPaymentProof: boolean;
  // DEC-0170, same rule as the individual path: with the organiser unable to take payment there is
  // nothing a new team can usefully do, so the controls are WITHHELD rather than left to be refused.
  //
  // THAT INCLUDES CREATING THE TEAM AT ALL, not only registering it. This flag reached the roster's
  // register action and stopped there, so a candidate could still form a team, become its captain
  // and invite people into it for a competition that cannot accept a registration. The individual
  // path withheld its one control while the team path withheld its last one. Individual and team
  // are siblings on every condition in this lane, entry paths included.
  registrationWithheld: boolean;
  // A free competition counts open invites when a team registers, and a registered free team keeps
  // taking invites until registration closes. A paid competition still needs every member joined.
  isFreeCompetition: boolean;
  // Invites still pending and not expired, counted by the page on the server.
  openInvitationCount: number;
  registrationClosesAt: string | null;
  // A payment proof was sent for a cancelled registration of this team, so the server will not
  // register it again. The register control is withheld and a sentence stands in its place.
  registerAgainClosedByPaymentProof: boolean;
  // The offer the captain made that its member has not answered, shown with a way to take it back.
  captainOffer?: { id: string; toName: string } | null;
  // Whether the captain may pass the role now: registration open, not frozen, and no unfinished
  // team payment. The server refuses each of these too. Absent means no.
  offersCaptainRole?: boolean;
  // Whether registration is open by its dates and state. Unlike registrationOpen it stays true while
  // the organiser cannot take payment, which does not stop a captain cancelling an invite. Absent
  // means no.
  registrationWindowOpen?: boolean;
  // The fee the page shows, sent with the registration so the server can refuse another one.
  // Absent states none.
  shownFeeAmount?: number | null;
};

type SurfaceCopy = Partial<Record<string, string>>;

const teamErrorCopyOf = (language: AppLanguage): SurfaceCopy => {
  const registrationRefusals = wordsIn(REGISTRATION_PAGE_WORDS, language).refusals;
  const sharedRefusals = wordsIn(COMPETITION_REFUSAL_WORDS, language);
  const saveWords = wordsIn(COMPETITION_ACTION_WORDS, language).save;
  return {
    ...wordsIn(CAPTAIN_OFFER_WORDS, language),
    ...wordsIn(TEAM_CARD_WORDS, language).refusals,
    team_category_required: registrationRefusals.registration_category_required,
    team_category_not_found: registrationRefusals.registration_category_not_found,
    cabang_cancelled: registrationRefusals.cabang_cancelled,
    team_competition_not_found: saveWords.competitionNotFound,
    team_competition_not_published: registrationRefusals.competition_not_published,
    team_competition_registration_closed: registrationRefusals.registration_deadline_passed,
    registration_window_closed: registrationRefusals.registration_deadline_passed,
    team_host_of_competition: wordsIn(COMPETITION_PAGE_WORDS, language).hostCannotJoin,
    institution_suspended: sharedRefusals.institution_suspended,
    competition_frozen: sharedRefusals.competition_frozen,
    competition_registration_paused: sharedRefusals.competition_registration_paused,
    registration_fee_changed: sharedRefusals.registration_fee_changed,
    rate_limited: sharedRefusals.rate_limited,
    registration_payment_unavailable: registrationRefusals.registration_payment_unavailable,
    registration_removed_by_host: registrationRefusals.registration_removed_by_host,
  };
};

// On an invitation the already-member refusal is about the invitee, not the caller.
const teamInviteErrorCopyOf = (language: AppLanguage): SurfaceCopy => ({
  ...teamErrorCopyOf(language),
  team_candidate_already_member: wordsIn(TEAM_CARD_WORDS, language).inviteeAlreadyMember,
});

// A size limit the competition does not set has no number to name, so that refusal shows the
// action's fallback.
const teamSizeErrorCopy = (
  minTeamSize: number | null,
  maxTeamSize: number | null,
  isFreeCompetition: boolean,
  words: TeamCardWords,
): SurfaceCopy => {
  const copy: SurfaceCopy = {};
  if (minTeamSize !== null) {
    const reason = isFreeCompetition
      ? words.belowMinimumWithInvites(minTeamSize)
      : words.belowMinimumJoined(minTeamSize);
    copy.team_size_insufficient = `${reason}.`;
  }
  if (maxTeamSize !== null) {
    const reason = isFreeCompetition
      ? words.aboveMaximumWithInvites(maxTeamSize)
      : words.aboveMaximumJoined(maxTeamSize);
    copy.team_size_exceeded = `${reason}.`;
  }
  return copy;
};

const getTeamStatusLabel = (status: string, words: TeamCardWords): string => {
  const statusLabels: Record<string, string> = words.statuses;
  return statusLabels[status] ?? formatDisplayToken(status);
};

const readRefusalMessage = async (
  res: Response,
  surfaceCopy: SurfaceCopy,
  fallback: string,
  language: AppLanguage,
): Promise<string> => {
  const code = await readErrorCode(res);
  return errorMessageFor(code, surfaceCopy, fallback, language);
};

export function CompetitionTeamSection(props: Props) {
  const words = useWords(TEAM_CARD_WORDS);
  // Section only meaningful when the competition supports teams.
  const supportsTeams = props.competitionMode === "team" || props.competitionMode === "both";
  if (!supportsTeams) return null;

  if (props.initialTeam) return <TeamRoster {...props} team={props.initialTeam} />;
  if (props.registrationWithheld) {
    /* Stands where the create-team form would have been, for the same reason the individual card
       carries its own sentence: a card with its form removed and nothing in its place says only
       that something is missing. */
    return (
      <section className="page-card registration-path-card team-registration-card">
        <div className="page-card-head">
          <h2>{words.cardHeading}</h2>
        </div>
        <Feedback tone="neutral">{words.creationWithheld}</Feedback>
      </section>
    );
  }
  return <CreateTeamForm {...props} />;
}

function CreateTeamForm(props: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(TEAM_CARD_WORDS);
  const refusalWords = useWords(COMPETITION_REFUSAL_WORDS);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const { categoryId } = props;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await sessionFetch(
        props.expectedUserId,
        `/api/v1/competitions/${props.competitionId}/teams`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name, categoryId }),
        },
      );
      if (!res.ok) {
        const errorCopy = teamErrorCopyOf(language);
        const message = await readRefusalMessage(res, errorCopy, words.failures.create, language);
        addToast({ type: "error", message });
        return;
      }
      router.refresh();
      setName("");
    } catch {
      addToast({ type: "error", message: refusalWords.requestNotSent });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="page-card registration-path-card team-registration-card">
      <div className="page-card-head">
        <h2 className="form-label-row">
          <span id="create-team-heading">{words.createTeam}</span>
          <InfoHint text={words.captainAfterCreating} />
        </h2>
      </div>
      <form onSubmit={onSubmit}>
        <div className="field-with-action">
          <FormInput
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={words.teamNamePlaceholder}
            aria-labelledby="create-team-heading"
            required
          />
          <IconButton
            type="submit"
            icon="arrow-right"
            variant="fill"
            label={words.createTeam}
            loading={busy}
          />
        </div>
      </form>
    </section>
  );
}

const TEAM_CANCEL_FORM_ID = "cancel-team-registration-form";

// The pop-up footer submits this form. An empty reason shows the field error and sends nothing.
function TeamCancelReasonForm({
  onConfirm,
}: {
  onConfirm: (reason: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const words = useWords(TEAM_CARD_WORDS);
  const reasonWords = useWords(REGISTRATION_PAGE_WORDS);
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmed = reason.trim();
  const reasonError =
    hasTriedToSubmit && trimmed.length === 0 ? reasonWords.cancelReasonMissing : undefined;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmed.length === 0) return;
    void runModalTask(() => onConfirm(trimmed));
  };

  return (
    <form id={TEAM_CANCEL_FORM_ID} noValidate onSubmit={submit} className="stack-md">
      <p>{words.cancelDialogBody}</p>
      <FormField>
        <FormLabel htmlFor="cancel-team-registration-reason" required>
          {reasonWords.cancelReasonLabel}
        </FormLabel>
        <FormTextareaWithLimit
          id="cancel-team-registration-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={4}
          maxLength={500}
          placeholder={reasonWords.cancelReasonPlaceholder}
          error={reasonError}
        />
      </FormField>
    </form>
  );
}

const teamCancelRefusalsOf = (language: AppLanguage): SurfaceCopy => {
  const registrationRefusals = wordsIn(REGISTRATION_PAGE_WORDS, language).refusals;
  return {
    cancellation_reason_required: registrationRefusals.cancellation_reason_required,
    cancellation_reason_too_long: registrationRefusals.cancellation_reason_too_long,
    cancellation_not_supported_for_paid: registrationRefusals.cancellation_not_supported_for_paid,
    cancellation_disabled_by_institution: registrationRefusals.cancellation_disabled_by_institution,
    cancellation_window_closed: registrationRefusals.cancellation_window_closed,
  };
};

function TeamRoster(props: Props & { team: TeamSnapshot }) {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(TEAM_CARD_WORDS);
  const reasonWords = useWords(REGISTRATION_PAGE_WORDS);
  const refusalWords = useWords(COMPETITION_REFUSAL_WORDS);
  const teamErrorCopy = teamErrorCopyOf(language);
  const { team } = props;
  const isCaptain = team.viewerIsCaptain;
  const status = team.status;

  // The roster runs many one-off actions from the same component. Tracking *which* one is in
  // flight (rather than a single boolean) puts the spinner on the button the user pressed while
  // still locking every other control.
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const busy = pendingAction !== null;
  // a username OR an email; resolved server-side.
  const [inviteIdentifier, setInviteIdentifier] = useState("");
  // Set by the refusal that reloads the page, so the note that replaces the focused register
  // control takes the focus once it renders; a page that opens with the note keeps its focus.
  const focusesRegisterAgainNoteRef = useRef(false);
  const registerAgainNoteRef = useRef<HTMLDivElement>(null);

  const ownMembership = props.initialMembers.find((m) => m.isViewer);

  // In a forming team a deleted account takes no seat. A registered team keeps that seat.
  const seatedMembers =
    status === "forming"
      ? props.initialMembers.filter((m) => !m.accountDeleted)
      : props.initialMembers;
  const memberCount = seatedMembers.length;
  const seatsUsed = memberCount + props.initialPendingInvitations.length;
  const atCapacity = props.maxTeamSize !== null && seatsUsed >= props.maxTeamSize;

  // Submission gate hints (UI-side mirror of server checks; server is authoritative).
  // A free team registers on joined members plus open invites, a paid team on joined members only.
  const registrationSeatCount = props.isFreeCompetition
    ? memberCount + props.openInvitationCount
    : memberCount;
  const submitDisabledReason = (() => {
    if (status !== "forming") return words.statusAlready(getTeamStatusLabel(status, words));
    if (!props.registrationOpen) return words.registrationNotOpen;
    if (props.minTeamSize !== null && registrationSeatCount < props.minTeamSize) {
      return props.isFreeCompetition
        ? words.belowMinimumWithInvites(props.minTeamSize)
        : words.belowMinimumJoined(props.minTeamSize);
    }
    if (props.maxTeamSize !== null && registrationSeatCount > props.maxTeamSize) {
      return props.isFreeCompetition
        ? words.aboveMaximumWithInvites(props.maxTeamSize)
        : words.aboveMaximumJoined(props.maxTeamSize);
    }
    return null;
  })();

  const isRegisteredFreeTeamOpen =
    status === "submitted" && props.isFreeCompetition && props.registrationOpen;
  const takesNewInvites = status === "forming" || isRegisteredFreeTeamOpen;
  // A registered paid team takes no new member, and its captain can still cancel an open invite.
  const takesInviteCancel =
    takesNewInvites || (status === "submitted" && props.registrationWindowOpen === true);
  // A team that cannot register again gains nothing from a new member, so the form is withheld.
  // The server still takes an invite to such a team and the invitee's acceptance.
  const offersInviteForm = takesNewInvites && !props.registerAgainClosedByPaymentProof;

  const submitBlockedNotice =
    isCaptain &&
    submitDisabledReason &&
    status === "forming" &&
    !props.registerAgainClosedByPaymentProof
      ? submitDisabledReason
      : null;

  useEffect(() => {
    if (!isCaptain && ownMembership) {
      addToast({ type: "info", message: words.onlyCaptainRegisters });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCaptain, ownMembership]);

  useEffect(() => {
    if (focusesRegisterAgainNoteRef.current) registerAgainNoteRef.current?.focus();
  }, [props.registerAgainClosedByPaymentProof]);

  const sendTeamRequest = async (
    failureSentence: string,
    url: string,
    init: RequestInit,
    surfaceCopy: SurfaceCopy,
  ): Promise<{ ok: true } | { ok: false; message: string; code?: string | null }> => {
    try {
      const res = await sessionFetch(props.expectedUserId, url, init);
      if (res.ok) return { ok: true };
      const code = await readErrorCode(res);
      return {
        ok: false,
        message: errorMessageFor(code, surfaceCopy, failureSentence, language),
        code,
      };
    } catch {
      return { ok: false, message: failureSentence };
    }
  };

  // Answers whether the server took the request.
  const executeAction = async (
    actionKey: string,
    failureSentence: string,
    url: string,
    init: RequestInit,
    surfaceCopy: SurfaceCopy,
  ): Promise<boolean> => {
    setPendingAction(actionKey);
    const outcome = await sendTeamRequest(failureSentence, url, init, surfaceCopy);
    setPendingAction(null);
    if (outcome.ok) {
      router.refresh();
      return true;
    }
    addToast({ type: "error", message: outcome.message });
    // This refusal holds for as long as the team exists, so the page is read again and the
    // register control gives way to the note.
    if (outcome.code === "team_register_again_closed_by_payment_proof") {
      focusesRegisterAgainNoteRef.current = true;
      router.refresh();
    }
    return false;
  };

  const onInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const wasInvited = await executeAction(
      "invite",
      words.failures.invite,
      `/api/v1/teams/${team.id}/invitations`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ invitedIdentifier: inviteIdentifier }),
      },
      teamInviteErrorCopyOf(language),
    );
    if (wasInvited) setInviteIdentifier("");
  };

  const onCancelInvite = (invitationId: string) =>
    executeAction(
      `cancel-invite:${invitationId}`,
      words.failures.cancelInvitation,
      `/api/v1/teams/${team.id}/invitations/${invitationId}`,
      { method: "DELETE" },
      teamErrorCopy,
    );

  const onOfferCaptainRole = (membershipId: string) =>
    executeAction(
      `offer-captain:${membershipId}`,
      words.failures.offerCaptain,
      `/api/v1/teams/${team.id}/captain-offers`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ membershipId }),
      },
      teamErrorCopy,
    );

  const onWithdrawCaptainOffer = (offerId: string) =>
    executeAction(
      `withdraw-offer:${offerId}`,
      words.failures.withdrawOffer,
      `/api/v1/teams/${team.id}/captain-offers/${offerId}/withdraw`,
      { method: "POST" },
      teamErrorCopy,
    );

  const onRemoveMember = (membershipId: string) =>
    executeAction(
      `remove-member:${membershipId}`,
      words.failures.removeMember,
      `/api/v1/teams/${team.id}/memberships/${membershipId}`,
      { method: "DELETE" },
      teamErrorCopy,
    );

  // The pop-up shows the waiting and the failure, so these two confirm through the request itself
  // and not through the page's toast.
  const runConfirmedTeamRequest = async (
    failureSentence: string,
    url: string,
    surfaceCopy: SurfaceCopy,
  ): Promise<ModalOutcome> => {
    const outcome = await sendTeamRequest(failureSentence, url, { method: "DELETE" }, surfaceCopy);
    if (!outcome.ok) return outcome;
    router.refresh();
    return { ok: true };
  };

  const onDisband = () =>
    openModal({
      title: words.disbandDialogTitle,
      body: words.disbandDialogBody,
      alert: true,
      actions: [
        { label: words.keepTeam },
        {
          label: words.disbandTeam,
          variant: "primary",
          tone: "danger",
          onClick: () =>
            runConfirmedTeamRequest(
              words.failures.disband,
              `/api/v1/teams/${team.id}`,
              teamErrorCopy,
            ),
        },
      ],
    });

  const onLeave = (membershipId: string) => {
    const isClosedToRejoining =
      props.registerAgainClosedByPaymentProof || isRegistrationEndPast(props.registrationClosesAt);
    openModal({
      title: words.leaveDialogTitle,
      body: isClosedToRejoining ? words.leaveForGoodDialogBody : words.leaveDialogBody,
      alert: true,
      actions: [
        { label: words.keepTeam },
        {
          label: words.leave,
          variant: "primary",
          tone: "danger",
          onClick: () =>
            runConfirmedTeamRequest(
              words.failures.leave,
              `/api/v1/teams/${team.id}/memberships/${membershipId}`,
              teamErrorCopy,
            ),
        },
      ],
    });
  };

  const onSubmitTeam = () =>
    executeAction(
      "submit-team",
      words.failures.register,
      `/api/v1/competitions/${props.competitionId}/teams/${team.id}/registrations`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedFeeAmount: props.shownFeeAmount }),
      },
      {
        ...teamErrorCopy,
        ...teamSizeErrorCopy(props.minTeamSize, props.maxTeamSize, props.isFreeCompetition, words),
      },
    );

  const submitTeamCancel = async (reason: string): Promise<ModalOutcome> => {
    try {
      const res = await sessionFetch(
        props.expectedUserId,
        `/api/v1/competitions/${props.competitionId}/teams/${team.id}/registrations`,
        {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cancellationReason: reason }),
        },
      );
      if (!res.ok) {
        const message = await readRefusalMessage(
          res,
          { ...teamErrorCopy, ...teamCancelRefusalsOf(language) },
          words.failures.cancelRegistration,
          language,
        );
        return { ok: false, message };
      }
      addToast({ type: "success", message: words.canceledMessage });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: refusalWords.networkWentWrong };
    }
  };

  const onCancelSubmission = () =>
    openModal({
      title: words.cancelDialogTitle,
      wide: true,
      formId: TEAM_CANCEL_FORM_ID,
      body: <TeamCancelReasonForm onConfirm={submitTeamCancel} />,
      actions: [
        { label: reasonWords.keepRegistration },
        { label: words.cancelTeamRegistration, variant: "primary", tone: "danger" },
      ],
    });

  const memberName = (member: Member): string => member.name ?? words.deletedAccount;
  const showsBar = isCaptain && (status === "forming" || status === "submitted");

  return (
    <>
      <section className="page-card registration-path-card team-registration-card">
        <div className="team-roster-head">
          <div className="page-card-head">
            <h2>{team.name}</h2>
            <span className="status-badge" data-team-status={status}>
              {getTeamStatusLabel(status, words)}
            </span>
          </div>
          <p className="record-meta">
            {words.seatsUsed(seatsUsed, props.maxTeamSize)}
            {props.minTeamSize !== null || props.maxTeamSize !== null
              ? words.seatRange(props.minTeamSize, props.maxTeamSize)
              : ""}
          </p>
          {props.maxTeamSize !== null ? (
            <span className="team-seat-bar" aria-hidden="true">
              {Array.from({ length: props.maxTeamSize }, (_, index) => (
                <span key={index} data-used={index < seatsUsed ? "true" : undefined} />
              ))}
            </span>
          ) : null}
        </div>

        {isRegisteredFreeTeamOpen && props.registrationClosesAt !== null ? (
          <Feedback tone="info">
            {words.registeredNoteBeforeDate}{" "}
            <LocalDate value={props.registrationClosesAt} format="longDateTime" />
            {words.registeredNoteAfterDate}
            {isCaptain ? words.registeredNoteForCaptain : null}
          </Feedback>
        ) : null}

        {atCapacity ? <Feedback tone="warning">{words.refusals.team_at_capacity}</Feedback> : null}
        {submitBlockedNotice ? <Feedback tone="warning">{submitBlockedNotice}</Feedback> : null}

        {isCaptain && props.captainOffer ? (
          <div className="team-offer-line">
            <span>{words.waitingForCaptainAnswer(props.captainOffer.toName)}</span>
            <Button
              onClick={() => onWithdrawCaptainOffer(props.captainOffer!.id)}
              loading={pendingAction === `withdraw-offer:${props.captainOffer.id}`}
              disabled={busy}
              variant="link"
              size="sm"
              className="danger-link"
            >
              {words.takeBackOffer}
            </Button>
          </div>
        ) : null}

        <div className="team-rows">
          <div className="team-row">
            <h3 className="team-row-label">{words.membersHeading}</h3>
            <ul className="team-row-items">
              {props.initialMembers.map((m) => (
                <li key={m.membershipId} className="team-person">
                  <span className="team-avatar" aria-hidden="true">
                    {m.accountDeleted ? (
                      <Icon name="user" size="sm" />
                    ) : (
                      memberName(m).charAt(0).toUpperCase()
                    )}
                  </span>
                  <span className="team-person-name">
                    {memberName(m)}{" "}
                    <span className="team-person-role">{getTeamRoleLabel(m.role, language)}</span>
                  </span>
                  <span className="team-person-actions">
                    {isCaptain &&
                      m.role !== "captain" &&
                      !m.accountDeleted &&
                      props.offersCaptainRole &&
                      !props.captainOffer && (
                        <Button
                          onClick={() => onOfferCaptainRole(m.membershipId)}
                          loading={pendingAction === `offer-captain:${m.membershipId}`}
                          disabled={busy}
                          variant="link"
                          size="sm"
                          aria-label={words.handOverCaptainTo(memberName(m))}
                        >
                          {words.handOverCaptain}
                        </Button>
                      )}
                    {isCaptain && m.role !== "captain" && status === "forming" && (
                      <IconButton
                        icon="trash"
                        label={
                          m.accountDeleted
                            ? words.removeDeletedAccount
                            : words.removeFromTeam(memberName(m))
                        }
                        onClick={() => onRemoveMember(m.membershipId)}
                        loading={pendingAction === `remove-member:${m.membershipId}`}
                        disabled={busy}
                        variant="outline"
                      />
                    )}
                    {!isCaptain && m.isViewer && status === "forming" && (
                      <Button
                        onClick={() => onLeave(m.membershipId)}
                        loading={pendingAction === `leave:${m.membershipId}`}
                        disabled={busy}
                        variant="link"
                        size="sm"
                        className="danger-link"
                      >
                        {words.leave}
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {props.initialPendingInvitations.length > 0 && (
            <div className="team-row">
              <h3 className="team-row-label">{words.sentHeading}</h3>
              <ul className="team-row-items">
                {props.initialPendingInvitations.map((p) => (
                  <li key={p.id} className="team-person">
                    <span className="team-avatar" data-pending="true" aria-hidden="true">
                      <Icon name="mail" size="sm" />
                    </span>
                    <span className="team-person-name">{p.invitee ?? words.invitationSent}</span>
                    {isCaptain && takesInviteCancel && (
                      <span className="team-person-actions">
                        <Button
                          onClick={() => onCancelInvite(p.id)}
                          loading={pendingAction === `cancel-invite:${p.id}`}
                          disabled={busy}
                          variant="link"
                          size="sm"
                          className="danger-link"
                        >
                          {words.cancelInvitation}
                        </Button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {isCaptain && offersInviteForm && (
            <div className="team-row">
              <h3 className="team-row-label" id="team-invite-heading">
                {words.invite}
              </h3>
              <form onSubmit={onInvite} className="team-invite-form">
                <FormInput
                  type="text"
                  value={inviteIdentifier}
                  onChange={(e) => setInviteIdentifier(e.target.value)}
                  placeholder={words.inviteePlaceholder}
                  aria-labelledby="team-invite-heading"
                  aria-describedby={props.isFreeCompetition ? "team-invite-help" : undefined}
                  required
                  disabled={busy || atCapacity}
                />
                <IconButton
                  type="submit"
                  icon="plus"
                  label={words.invite}
                  size="lg"
                  loading={pendingAction === "invite"}
                  disabled={busy || atCapacity}
                  variant="outline"
                />
                {props.isFreeCompetition && (
                  <FormHelp id="team-invite-help">{words.invitedNamesShown}</FormHelp>
                )}
              </form>
            </div>
          )}
        </div>

        {/* Stands where the register control would have been, and only for the captain, like the
            cancel note below. */}
        {isCaptain && status === "forming" && props.registerAgainClosedByPaymentProof && (
          <div ref={registerAgainNoteRef} tabIndex={-1}>
            <Feedback tone="neutral">
              {words.refusals.team_register_again_closed_by_payment_proof}
            </Feedback>
          </div>
        )}

        {/* Stands where the cancel control would have been, and only for the captain. A member who
            never had the control needs no explanation of its absence. */}
        {isCaptain && status === "submitted" && props.cancellationClosedByPaymentProof && (
          <Feedback tone="neutral">{words.cancelClosedByProof}</Feedback>
        )}
      </section>

      {showsBar ? (
        <FormActionBar variant="page" className="registration-team-bar">
          {status === "forming" ? (
            <Button
              onClick={onDisband}
              loading={pendingAction === "disband"}
              disabled={busy}
              variant="link"
              className="team-disband-link"
            >
              {words.disbandTeam}
            </Button>
          ) : (
            <span />
          )}
          <div className="form-action-bar-end">
            {status === "forming" &&
              !props.registrationWithheld &&
              !props.registerAgainClosedByPaymentProof && (
                <Button
                  onClick={onSubmitTeam}
                  loading={pendingAction === "submit-team"}
                  disabled={busy || submitDisabledReason !== null}
                  title={submitDisabledReason ?? ""}
                  variant="primary"
                  size="lg"
                >
                  {words.registerTeam}
                </Button>
              )}
            {status === "submitted" && !props.cancellationClosedByPaymentProof && (
              <Button
                onClick={onCancelSubmission}
                loading={pendingAction === "cancel-submission"}
                disabled={busy}
                variant="link"
                size="lg"
                className="danger-link team-cancel-link"
              >
                {words.cancelTeamRegistration}
              </Button>
            )}
          </div>
        </FormActionBar>
      ) : null}
    </>
  );
}
