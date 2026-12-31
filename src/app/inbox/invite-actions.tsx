"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CAPTAIN_OFFER_WORDS } from "@/lib/language/words/captain-offer-words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { INBOX_WORDS } from "@/lib/language/words/inbox-words";
import { REGISTRATION_PAGE_WORDS } from "@/lib/language/words/registration-page-words";
import { TEAM_CARD_WORDS } from "@/lib/language/words/team-card-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";

// Actionable accept/reject controls for an inbox invitation card. Acceptance is in-app
// and session-id matched server-side (the invitation is addressed by id; the server checks
// target_user_id). Mutates the caller's own data, so it uses `sessionFetch` (X-Expected-User-Id;
// CLAUDE.md Rule #16). Confirm + error states go through the shared modal/toast primitive (Rule 20) —
// no inline error state.

type InviteKind = "institution" | "team" | "captain_offer";
type InviteAction = "accept" | "decline";

const ENDPOINT_SEGMENT: Record<InviteKind, string> = {
  institution: "institution",
  team: "team",
  captain_offer: "captain-offer",
};

const inviteErrorCopyOf = (language: AppLanguage): Partial<Record<string, string>> => {
  const refusals = wordsIn(INBOX_WORDS, language).refusals;
  const teamRefusals = wordsIn(TEAM_CARD_WORDS, language).refusals;
  const sharedRefusals = wordsIn(COMPETITION_REFUSAL_WORDS, language);
  const registrationRefusals = wordsIn(REGISTRATION_PAGE_WORDS, language).refusals;
  return {
    ...wordsIn(CAPTAIN_OFFER_WORDS, language),
    invitation_not_found: teamRefusals.team_invite_not_found,
    team_invite_not_found: teamRefusals.team_invite_not_found,
    invitation_not_actionable: teamRefusals.team_invite_not_actionable,
    team_invite_not_actionable: teamRefusals.team_invite_not_actionable,
    invitation_role_verification_required: refusals.invitation_role_verification_required,
    invitation_already_member: refusals.invitation_already_member,
    member_holds_competition_place: refusals.member_holds_competition_place,
    invitation_accept_retry: refusals.invitation_accept_retry,
    invitation_inviter_trust_removed: refusals.invitation_inviter_trust_removed,
    invitation_inviter_not_owner: refusals.invitation_inviter_not_owner,
    account_deactivated: refusals.account_deactivated,
    team_not_found: teamRefusals.team_not_found,
    team_not_forming: refusals.team_not_forming,
    team_competition_registration_closed: refusals.team_competition_registration_closed,
    team_competition_not_published: refusals.team_competition_not_published,
    cabang_cancelled: refusals.cabang_cancelled,
    team_at_capacity: refusals.team_at_capacity,
    team_member_already_registered: refusals.team_member_already_registered,
    team_state_conflict: teamRefusals.team_state_conflict,
    team_invite_candidate_required: refusals.team_invite_candidate_required,
    team_host_of_competition: wordsIn(COMPETITION_PAGE_WORDS, language).hostCannotJoin,
    institution_suspended: sharedRefusals.institution_suspended,
    competition_frozen: sharedRefusals.competition_frozen,
    competition_registration_paused: sharedRefusals.competition_registration_paused,
    team_candidate_already_member: teamRefusals.team_candidate_already_member,
    forbidden: refusals.forbidden,
    registration_removed_by_host: registrationRefusals.registration_removed_by_host,
  };
};

type AnswerWords = (typeof INBOX_WORDS)[AppLanguage]["answer"];

const confirmCopyOf = (
  words: AnswerWords,
): Record<InviteKind, AnswerWords["invitationConfirm"]> => ({
  institution: words.invitationConfirm,
  team: words.invitationConfirm,
  captain_offer: words.captainOfferConfirm,
});

const successToastOf = (words: AnswerWords): Record<InviteKind, Record<InviteAction, string>> => ({
  institution: words.invitationDone,
  team: words.invitationDone,
  captain_offer: words.captainOfferDone,
});

const readErrorMessage = async (
  response: Response,
  action: InviteAction,
  language: AppLanguage,
): Promise<string> => {
  const code = await readErrorCode(response);
  const fallback = wordsIn(INBOX_WORDS, language).answer.failed[action];
  return errorMessageFor(code, inviteErrorCopyOf(language), fallback, language);
};

const readSuccessMessage = async (
  response: Response,
  kind: InviteKind,
  action: InviteAction,
  words: AnswerWords,
): Promise<string> => {
  const plainMessage = successToastOf(words)[kind][action];
  if (kind !== "team" || action !== "accept") return plainMessage;
  // The accept has already succeeded, so an unreadable answer is not reported as a failure.
  const answer = (await response.json().catch(() => null)) as { isRegistered?: unknown } | null;
  if (answer?.isRegistered === true) return words.teamAcceptDone.registered;
  if (answer?.isRegistered === false) return words.teamAcceptDone.notRegistered;
  return plainMessage;
};

type InboxInviteActionsProps = {
  invitationId: string;
  expectedUserId: string;
} & ({ kind: "team"; joinsRegisteredTeam: boolean } | { kind: "institution" | "captain_offer" });

// Accepting a team invitation says what the organizer receives: now for a registered team, and at
// the captain's registration for the others.
const confirmBodyOf = (
  words: AnswerWords,
  props: InboxInviteActionsProps,
  action: InviteAction,
): string => {
  if (props.kind !== "team" || action !== "accept") {
    return confirmCopyOf(words)[props.kind][action].body;
  }
  return props.joinsRegisteredTeam ? words.registeredTeamAcceptBody : words.formingTeamAcceptBody;
};

export function InboxInviteActions(props: InboxInviteActionsProps) {
  const { kind, invitationId, expectedUserId } = props;
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(INBOX_WORDS).answer;
  const refusalWords = useWords(COMPETITION_REFUSAL_WORDS);
  // The confirm pop-up shows the waiting and the failure, so this reports an outcome.
  const run = async (action: InviteAction): Promise<ModalOutcome> => {
    try {
      const res = await sessionFetch(
        expectedUserId,
        `/api/v1/me/invitations/${ENDPOINT_SEGMENT[kind]}/${invitationId}/${action}`,
        { method: "POST" },
      );
      if (!res.ok) {
        // A stale card (already accepted/declined/expired elsewhere) is dropped by refreshing.
        router.refresh();
        return { ok: false, message: await readErrorMessage(res, action, language) };
      }
      addToast({
        type: "success",
        message: await readSuccessMessage(res, kind, action, words),
      });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: refusalWords.networkWentWrong };
    }
  };

  const confirm = (action: InviteAction) => {
    openModal({
      title: confirmCopyOf(words)[kind][action].title,
      body: confirmBodyOf(words, props, action),
      alert: action === "decline",
      actions: [
        { label: words.cancelButton },
        {
          label: action === "accept" ? words.acceptButton : words.declineButton,
          variant: "primary",
          onClick: () => run(action),
        },
      ],
    });
  };

  return (
    <div className="inbox-actions">
      <Button type="button" variant="primary" size="sm" onClick={() => confirm("accept")}>
        {words.acceptButton}
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={() => confirm("decline")}>
        {words.declineButton}
      </Button>
    </div>
  );
}
