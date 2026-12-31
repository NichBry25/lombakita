import type { ReactNode } from "react";
import { DetailList, Feedback, Panel } from "@/components/ui";
import { competitionCardFeeText } from "@/components/competitions/competition-card-fee";
import { formatWib } from "@/lib/dates/date-format";
import {
  deriveCTAState,
  type PublicCompetitionDetail,
} from "@/server/competitions/competition-public-service";
import {
  getStudentRegistration,
  hasPaymentProofOnCancelledIndividualRegistrations,
} from "@/server/registrations/registration-service";
import type { RepostCategoryView } from "@/server/reposts/repost-public-read";
import { getTeamForCompetitionAndCandidate } from "@/server/teams/team-service";
import { toViewerCaptainOffer, toViewerTeam } from "@/server/teams/team-view";
import { hasFormingTeamSentPaymentProof } from "@/server/teams/team-registration-service";
import { readTeamCaptainHandOverState } from "@/server/teams/team-captain-offer-service";
import { resolveCancelAffordanceState } from "@/server/finance/cancel-affordance";
import { resolveChargingReadinessBySlug } from "@/server/finance/charging-readiness";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_ACTION_WORDS } from "@/lib/language/words/competition-action-words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { REGISTRATION_PAGE_WORDS } from "@/lib/language/words/registration-page-words";
import { hasPaidCabang, isPaidCompetition } from "@/lib/competitions/paid-competition";
import { getDb } from "@/server/db/client";
import { findOpenRemovalReason } from "@/server/participants/participant-removal-service";
import { IndividualRegistrationSection } from "./individual-section";
import { CompetitionTeamSection } from "./team-section";

// With no cabang the reads are the whole competition's, as for a competition that holds none.
const readOwnRegistration = (
  userId: string,
  competitionId: string,
  cabang: RepostCategoryView | null,
) =>
  cabang
    ? getStudentRegistration(userId, competitionId, getDb(), cabang.id)
    : getStudentRegistration(userId, competitionId);

const readOwnTeam = (userId: string, competitionId: string, cabang: RepostCategoryView | null) =>
  cabang
    ? getTeamForCompetitionAndCandidate(userId, competitionId, getDb(), cabang.id)
    : getTeamForCompetitionAndCandidate(userId, competitionId);

const readCancelledProofBlock = (
  userId: string,
  competitionId: string,
  cabang: RepostCategoryView | null,
) =>
  cabang
    ? hasPaymentProofOnCancelledIndividualRegistrations(userId, competitionId, getDb(), cabang.id)
    : hasPaymentProofOnCancelledIndividualRegistrations(userId, competitionId);

const ctaStateOfCabang = (
  competition: PublicCompetitionDetail,
  cabang: RepostCategoryView,
  now: Date,
) =>
  deriveCTAState(
    competition.registrationStartAt,
    cabang.registrationEndAt,
    now,
    cabang.cancelledAt ?? competition.cancelledAt,
    competition.underReview || competition.registrationPaused,
  );

type OwnRegistration = Awaited<ReturnType<typeof readOwnRegistration>>;
type OwnTeam = Awaited<ReturnType<typeof readOwnTeam>>;
type HandOverState = Awaited<ReturnType<typeof readTeamCaptainHandOverState>>;

// Everything the registration cards of one candidate in one lomba (or one of its cabang) show.
export type RegistrationCardsState = {
  competition: PublicCompetitionDetail;
  cabang: RepostCategoryView | null;
  userId: string;
  mode: PublicCompetitionDetail["mode"];
  ctaState: PublicCompetitionDetail["ctaState"];
  registrationClosesAt: Date | null;
  minimumParticipantEntries: number | null;
  isPaid: boolean;
  supportsTeams: boolean;
  supportsIndividual: boolean;
  ownRegistration: OwnRegistration;
  // The registration the candidate holds now, their own row or their row of a registered team.
  // Null when they hold none: never registered, cancelled, or a team still forming.
  heldRegistrationId: string | null;
  registerAgainClosedByPaymentProof: boolean;
  ownTeam: OwnTeam;
  teamRegisterAgainClosedByPaymentProof: boolean;
  handOverState: HandOverState | null;
  individualCancellationClosed: boolean;
  teamRowCancellationClosed: boolean;
  teamCancellationClosed: boolean;
  paidRegistrationUnavailable: boolean;
  removedByHostReason: string | null;
  openInvitationCount: number;
};

export const loadRegistrationCardsState = async (input: {
  competition: PublicCompetitionDetail;
  cabang: RepostCategoryView | null;
  institutionSlug: string;
  userId: string;
  now: Date;
}): Promise<RegistrationCardsState> => {
  const { competition, cabang, institutionSlug, userId, now } = input;
  const mode = cabang ? cabang.mode : competition.mode;
  const ctaState = cabang ? ctaStateOfCabang(competition, cabang, now) : competition.ctaState;
  const registrationClosesAt = cabang ? cabang.registrationEndAt : competition.registrationEndAt;
  const minimumParticipantEntries = cabang
    ? cabang.minimumParticipantEntries
    : competition.minimumParticipantEntries;
  const isPaid = cabang ? hasPaidCabang([cabang]) : isPaidCompetition(competition.feeAmount);
  const supportsTeams = mode === "team" || mode === "both";
  const supportsIndividual = mode === "individual" || mode === "both";

  // A member of a registered team holds a row of their own, so this is read for every mode.
  const latestRegistration = await readOwnRegistration(userId, competition.id, cabang);
  const heldRegistrationId =
    latestRegistration !== null && latestRegistration.status !== "cancelled"
      ? latestRegistration.id
      : null;
  const ownRegistration = supportsIndividual ? latestRegistration : null;
  const registerAgainClosedByPaymentProof =
    supportsIndividual && (await readCancelledProofBlock(userId, competition.id, cabang));

  // Team side: load team snapshot so the section renders fully server-side. After every client
  // mutation the section calls router.refresh() which re-runs the page and re-fetches all of this.
  const ownTeam = supportsTeams ? await readOwnTeam(userId, competition.id, cabang) : null;

  // Asked only of a forming team, the one state in which the register control is offered.
  const teamRegisterAgainClosedByPaymentProof =
    ownTeam !== null &&
    ownTeam.team.status === "forming" &&
    (await hasFormingTeamSentPaymentProof(ownTeam.team.id, competition.id));

  // The captain's hand-over: the offer still open, and whether the team's unfinished payment holds
  // the role where it is. The offer controls stay with the captain until the registration closes.
  const handOverState =
    ownTeam !== null && ownTeam.team.captainId === userId && ownTeam.team.status !== "cancelled"
      ? await readTeamCaptainHandOverState(ownTeam.team)
      : null;

  // Whether either cancel control may be offered at all (DEC-0131). Resolved through the same
  // predicate the two cancel services call, so the page cannot offer what the server refuses.
  const { individualCancellationClosed, teamRowCancellationClosed, teamCancellationClosed } =
    await resolveCancelAffordanceState({
      individualRegistration: ownRegistration,
      team: ownTeam?.team ?? null,
    });

  // DEC-0170, on the candidate's side of the same state. Verification can be revoked after a
  // competition was priced and published, so a paid competition whose organiser cannot currently
  // take payment is a state a candidate can genuinely arrive at, and the server WILL refuse the
  // registration. Asked here so the refusal is explained before the click rather than discovered by
  // it. The candidate is told only that payment is unavailable; which condition
  // failed is the organiser's business and is not surfaced.
  const paidRegistrationUnavailable =
    isPaid &&
    !(await resolveChargingReadinessBySlug(institutionSlug, new Date(), getDb(), competition.id))
      .ready;

  const removedByHostReason = await findOpenRemovalReason(getDb(), userId, competition.id);

  // The invites a free team's registration counts: pending and not expired.
  const openInvitationCount = ownTeam
    ? ownTeam.pendingInvitations.filter((invitation) => invitation.expiresAt > now).length
    : 0;

  return {
    competition,
    cabang,
    userId,
    mode,
    ctaState,
    registrationClosesAt,
    minimumParticipantEntries,
    isPaid,
    supportsTeams,
    supportsIndividual,
    ownRegistration,
    heldRegistrationId,
    registerAgainClosedByPaymentProof,
    ownTeam,
    teamRegisterAgainClosedByPaymentProof,
    handOverState,
    individualCancellationClosed,
    teamRowCancellationClosed,
    teamCancellationClosed,
    paidRegistrationUnavailable,
    removedByHostReason,
    openInvitationCount,
  };
};

/** Why registering is not open now: a staff check, a pause, or the dates. Nothing while it is open. */
export function RegistrationWindowNotice({
  state,
  language,
}: {
  state: RegistrationCardsState;
  language: AppLanguage;
}): ReactNode {
  const { competition, ctaState } = state;
  const words = wordsIn(REGISTRATION_PAGE_WORDS, language);
  const pageWords = wordsIn(COMPETITION_PAGE_WORDS, language);
  if (competition.underReview) {
    return (
      <Feedback tone="warning" lead={pageWords.underReviewTitle}>
        {pageWords.underReviewBody}
      </Feedback>
    );
  }
  if (competition.registrationPaused)
    return <Feedback tone="info">{pageWords.registrationPausedNote}</Feedback>;
  if (ctaState === "open") return null;
  return (
    <Feedback tone="info">
      {ctaState === "not_yet_open" ? words.notOpenYet : words.alreadyClosed}
    </Feedback>
  );
}

/**
 * What a candidate should know before registering: payment that cannot be taken, what the
 * organizer receives, and the minimum.
 */
export function RegistrationAdvisories({
  state,
  language,
}: {
  state: RegistrationCardsState;
  language: AppLanguage;
}) {
  const words = wordsIn(REGISTRATION_PAGE_WORDS, language);
  const hasMinimum = (state.minimumParticipantEntries ?? 0) >= 1;
  const canStillRegister =
    state.ctaState === "open" &&
    state.heldRegistrationId === null &&
    state.removedByHostReason === null &&
    !state.paidRegistrationUnavailable;
  // A proof of transfer already sent can close registering again for one way and not the other.
  const hasOpenWayToRegister =
    (state.supportsIndividual && !state.registerAgainClosedByPaymentProof) ||
    (state.supportsTeams && !state.teamRegisterAgainClosedByPaymentProof);
  const organizerReceives = state.isPaid
    ? words.organizerReceivesPaid
    : words.organizerReceivesFree;
  return (
    <>
      {state.paidRegistrationUnavailable && (
        <div role="alert" className="feedback" data-tone="warning">
          {words.paymentUnavailable}
        </div>
      )}

      {canStillRegister && hasOpenWayToRegister ? (
        <Feedback tone="info">{organizerReceives}</Feedback>
      ) : null}

      {state.ctaState === "open" && hasMinimum ? (
        <Feedback tone="info">{words.minimumParticipantsWarning}</Feedback>
      ) : null}
    </>
  );
}

const feeTextOf = (
  { competition, cabang }: RegistrationCardsState,
  language: AppLanguage,
): string => {
  if (cabang === null) {
    return competitionCardFeeText(
      {
        kind: "hosted",
        amount: competition.feeAmount,
        currency: competition.feeCurrency,
      },
      language,
    );
  }
  const pageWords = wordsIn(COMPETITION_PAGE_WORDS, language);
  if (cabang.todayPrice === null) return pageWords.notStated;
  const priceText = competitionCardFeeText(
    {
      kind: "cabang",
      lowestPriceToday: cabang.todayPrice,
      everyCabangStatesPrice: true,
      statedPricesAllEqual: true,
    },
    language,
  );
  if (cabang.todayPrice === 0 || cabang.feeBasis === null) return priceText;
  return `${priceText} ${pageWords.feeBasis[cabang.feeBasis]}`;
};

const registrationCloseOf = (
  { cabang, registrationClosesAt }: RegistrationCardsState,
  language: AppLanguage,
): ReactNode => {
  if (registrationClosesAt === null) return null;
  const hasTime = cabang === null || cabang.registrationEndHasTime === true;
  return (
    <time dateTime={registrationClosesAt.toISOString()}>
      {formatWib(registrationClosesAt, hasTime ? "longDateTime" : "longDate", language)}
    </time>
  );
};

/** The fee and the close of the registration, above the cards that start it. */
export function RegistrationSummary({
  state,
  now,
  language,
}: {
  state: RegistrationCardsState;
  now: Date;
  language: AppLanguage;
}) {
  const pageWords = wordsIn(COMPETITION_PAGE_WORDS, language);
  const closeValue = registrationCloseOf(state, language);
  const { registrationClosesAt } = state;
  const hasClosed = registrationClosesAt !== null && registrationClosesAt.getTime() < now.getTime();
  const closeLabel = hasClosed ? pageWords.registrationClosed : pageWords.registrationCloses;
  const rows: { label: string; value: ReactNode }[] = [
    { label: pageWords.fee, value: feeTextOf(state, language) },
  ];
  if (closeValue !== null) rows.push({ label: closeLabel, value: closeValue });
  return (
    <Panel as="section" aria-label={pageWords.registrationSummaryName}>
      <DetailList rows={rows} layout="stacked" />
    </Panel>
  );
}

/** The individual card and the team card of one candidate. A removed person is offered neither. */
export function RegistrationSections({
  state,
  language,
}: {
  state: RegistrationCardsState;
  language: AppLanguage;
}) {
  const {
    competition,
    cabang,
    userId,
    mode,
    ctaState,
    ownRegistration,
    ownTeam,
    handOverState,
    paidRegistrationUnavailable,
  } = state;
  if (state.removedByHostReason !== null) return null;

  const registrationOpen = ctaState === "open";
  // The amount RegistrationSummary names above these cards.
  const shownFeeAmount = cabang ? cabang.todayPrice : competition.feeAmount;
  // Closed by its dates, paused or under review, the page offers no way to start a registration:
  // a person who has none sees the sentence that says why alone, and a person who has one still
  // sees its state.
  const closedToNewRegistrations = ctaState === "closed";
  const offersIndividual = !closedToNewRegistrations || ownRegistration !== null;
  const offersTeam = !closedToNewRegistrations || ownTeam !== null;
  // The team card is a client component, so it takes only what this viewer may see.
  const viewedTeam = ownTeam ? toViewerTeam(ownTeam, userId) : null;
  const teamPendingInvitations = (viewedTeam?.pendingInvitations ?? []).map((invitation) => ({
    ...invitation,
    expiresAt: invitation.expiresAt.toISOString(),
  }));
  const openOffer = handOverState?.openOffer;
  const captainOffer = openOffer ? toViewerCaptainOffer(openOffer) : null;

  return (
    <>
      {state.supportsIndividual && offersIndividual && (
        <IndividualRegistrationSection
          competitionId={competition.id}
          competitionTitle={competition.title}
          categoryId={cabang?.id ?? null}
          ctaState={ctaState}
          initialRegistration={
            ownRegistration ? { id: ownRegistration.id, status: ownRegistration.status } : null
          }
          expectedUserId={userId}
          modeLabel={wordsIn(COMPETITION_ACTION_WORDS, language).register.action}
          cancellationClosedByPaymentProof={state.individualCancellationClosed}
          cancellationClosedForTeamRow={state.teamRowCancellationClosed}
          registrationWithheld={paidRegistrationUnavailable}
          registerAgainClosedByPaymentProof={state.registerAgainClosedByPaymentProof}
          shownFeeAmount={shownFeeAmount}
        />
      )}

      {state.supportsTeams && offersTeam && (
        <CompetitionTeamSection
          competitionId={competition.id}
          categoryId={cabang?.id ?? null}
          competitionMode={mode}
          minTeamSize={cabang ? cabang.minTeamSize : competition.minTeamSize}
          maxTeamSize={cabang ? cabang.maxTeamSize : competition.maxTeamSize}
          registrationOpen={registrationOpen && !paidRegistrationUnavailable}
          registrationWindowOpen={registrationOpen}
          shownFeeAmount={shownFeeAmount}
          expectedUserId={userId}
          cancellationClosedByPaymentProof={state.teamCancellationClosed}
          registrationWithheld={paidRegistrationUnavailable}
          registerAgainClosedByPaymentProof={state.teamRegisterAgainClosedByPaymentProof}
          isFreeCompetition={!state.isPaid}
          openInvitationCount={state.openInvitationCount}
          registrationClosesAt={
            state.registrationClosesAt ? state.registrationClosesAt.toISOString() : null
          }
          initialTeam={
            viewedTeam
              ? {
                  id: viewedTeam.team.id,
                  name: viewedTeam.team.name,
                  viewerIsCaptain: viewedTeam.team.viewerIsCaptain,
                  status: viewedTeam.team.status,
                }
              : null
          }
          initialMembers={viewedTeam?.roster ?? []}
          initialPendingInvitations={teamPendingInvitations}
          captainOffer={captainOffer}
          offersCaptainRole={
            handOverState !== null &&
            registrationOpen &&
            !competition.underReview &&
            !handOverState.paymentIsOpen
          }
        />
      )}
    </>
  );
}
