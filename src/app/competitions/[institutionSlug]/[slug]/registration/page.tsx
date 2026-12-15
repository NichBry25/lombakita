import { notFound, redirect } from "next/navigation";
import { isSelfServiceRole, sessionHasRole } from "@/lib/access/roles";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import {
  deriveCTAState,
  getPublicCompetitionDetail,
  type PublicCompetitionDetail,
} from "@/server/competitions/competition-public-service";
import {
  getStudentRegistration,
  hasPaymentProofOnCancelledIndividualRegistrations,
} from "@/server/registrations/registration-service";
import type { RepostCategoryView } from "@/server/reposts/repost-public-read";
import { getTeamForCompetitionAndCandidate } from "@/server/teams/team-service";
import { hasFormingTeamSentPaymentProof } from "@/server/teams/team-registration-service";
import { readTeamCaptainHandOverState } from "@/server/teams/team-captain-offer-service";
import { resolveCancelAffordanceState } from "@/server/finance/cancel-affordance";
import { resolveChargingReadinessBySlug } from "@/server/finance/charging-readiness";
import {
  COMPETITION_UNDER_REVIEW_BODY,
  COMPETITION_UNDER_REVIEW_TITLE,
  REGISTRATION_PAUSED_NOTE,
} from "@/lib/competitions/competition-freeze-copy";
import { hasPaidCabang, isPaidCompetition } from "@/lib/competitions/paid-competition";
import { getDb } from "@/server/db/client";
import { findOpenRemovalReason } from "@/server/participants/participant-removal-service";
import { removedByHostNotice } from "@/server/participants/participant-removal-core";
import { CabangChoiceList } from "./cabang-choice";
import { IndividualRegistrationSection } from "./individual-section";
import { CompetitionTeamSection } from "./team-section";

const MINIMUM_PARTICIPANTS_WARNING =
  "Lomba ini hanya dipastikan berjalan jika jumlah peserta minimum tercapai saat pendaftaran ditutup.";
import { Feedback, PageHeader, TileHeader } from "@/components/ui";
import { CompetitionTopicTile } from "@/components/institution/competition-edit-frame";

const CABANG_CHOICE_TITLE = "Pilih cabang lomba";

type CabangSelection =
  | { kind: "no_cabang" }
  | { kind: "choice_needed" }
  | { kind: "chosen"; cabang: RepostCategoryView };

const firstQueryValue = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

// A parameter that names no cabang of the competition is a missing page, never the choice list.
const selectCabang = (
  cabang: RepostCategoryView[],
  requestedCabangId: string | undefined,
): CabangSelection => {
  if (cabang.length === 0) return { kind: "no_cabang" };
  if (requestedCabangId !== undefined) {
    const named = cabang.find((entry) => entry.id === requestedCabangId);
    if (!named) return notFound();
    return { kind: "chosen", cabang: named };
  }
  const [only] = cabang;
  if (cabang.length === 1 && only) return { kind: "chosen", cabang: only };
  return { kind: "choice_needed" };
};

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

// Dedicated registration surface. The detail page at `..` is read-only; candidates click
// "Daftar" there which navigates here. This separation keeps reading vs. registering distinct
// flows and gives the registration UI a full surface to host both individual and team paths.
export default async function CompetitionRegistrationPage(props: {
  params: Promise<{ institutionSlug: string; slug: string }>;
  searchParams: Promise<{ cabang?: string | string[] }>;
}) {
  const session = await requireActiveSessionPage({
    callbackPath: props.params.then(
      ({ institutionSlug, slug }) => `/competitions/${institutionSlug}/${slug}/registration`,
    ),
  });
  const { institutionSlug, slug } = await props.params;
  const detailPath = `/competitions/${institutionSlug}/${slug}`;
  const registrationPath = `${detailPath}/registration`;

  // A staff account can never register, so the address has nothing to show it.
  if (!isSelfServiceRole(session.user.role)) redirect(detailPath);

  if (!sessionHasRole(session.user.role, session.user.verifiedRoles, "candidate")) {
    return (
      <main className="page-shell app-page registration-page">
        <PageHeader
          title="Hanya kandidat yang dapat mendaftar"
          description="Akun kandidat yang terverifikasi diperlukan untuk memulai pendaftaran lomba."
          backHref={detailPath}
        />
        <p className="feedback" data-tone="warning">
          Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk mendaftar ke lomba ini.
        </p>
      </main>
    );
  }

  const competition = await getPublicCompetitionDetail(institutionSlug, slug);
  if (!competition) notFound();
  if (competition.channel === "staff_repost" || competition.channel === "manual_repost") {
    notFound();
  }

  const { cabang: requestedCabang } = await props.searchParams;
  const selection = selectCabang(competition.cabang, firstQueryValue(requestedCabang));
  const now = new Date();

  if (selection.kind === "choice_needed") {
    return (
      <main className="page-shell app-page card-stack-page registration-page">
        <TileHeader
          tile={<CompetitionTopicTile topic={competition.topics[0] ?? null} />}
          title={CABANG_CHOICE_TITLE}
          subLine={competition.title}
          backHref={detailPath}
          backName={competition.title}
        />

        {competition.underReview ? (
          <Feedback tone="warning" lead={COMPETITION_UNDER_REVIEW_TITLE}>
            {COMPETITION_UNDER_REVIEW_BODY}
          </Feedback>
        ) : competition.registrationPaused ? (
          <Feedback tone="info">{REGISTRATION_PAUSED_NOTE}</Feedback>
        ) : null}

        <CabangChoiceList
          cabang={competition.cabang}
          registrationPath={registrationPath}
          now={now}
        />
      </main>
    );
  }

  const cabang = selection.kind === "chosen" ? selection.cabang : null;
  const headerTopic = cabang?.topics[0] ?? competition.topics[0] ?? null;
  const mode = cabang ? cabang.mode : competition.mode;
  const ctaState = cabang ? ctaStateOfCabang(competition, cabang, now) : competition.ctaState;
  const registrationClosesAt = cabang ? cabang.registrationEndAt : competition.registrationEndAt;
  const minimumParticipantEntries = cabang
    ? cabang.minimumParticipantEntries
    : competition.minimumParticipantEntries;
  const isPaid = cabang ? hasPaidCabang([cabang]) : isPaidCompetition(competition.feeAmount);
  const supportsTeams = mode === "team" || mode === "both";
  const supportsIndividual = mode === "individual" || mode === "both";

  // Individual side: load the calling candidate's existing registration (if any).
  const initialRegistration = supportsIndividual
    ? await readOwnRegistration(session.user.id, competition.id, cabang)
    : null;
  const registerAgainClosedByPaymentProof =
    supportsIndividual && (await readCancelledProofBlock(session.user.id, competition.id, cabang));

  // Team side: load team snapshot so the section renders fully server-side. After every client
  // mutation the section calls router.refresh() which re-runs this page and re-fetches all of this.
  const teamSnapshot = supportsTeams
    ? await readOwnTeam(session.user.id, competition.id, cabang)
    : null;
  const teamMembers = teamSnapshot
    ? teamSnapshot.roster.map((m) => ({
        membershipId: m.membershipId,
        userId: m.userId,
        role: m.role,
        displayName: m.displayName,
        email: m.email,
      }))
    : [];
  const teamPendingInvitations = teamSnapshot
    ? teamSnapshot.pendingInvitations.map((p) => ({
        id: p.id,
        tokenHash: p.tokenHash,
        invitedEmail: p.invitedEmail,
        expiresAt: p.expiresAt.toISOString(),
      }))
    : [];

  // Asked only of a forming team, the one state in which the register control is offered.
  const teamRegisterAgainClosedByPaymentProof =
    teamSnapshot !== null &&
    teamSnapshot.team.status === "forming" &&
    (await hasFormingTeamSentPaymentProof(teamSnapshot.team.id, competition.id));

  // The captain's hand-over: the offer still open, and whether the team's unfinished payment holds
  // the role where it is. The offer controls stay with the captain until the registration closes.
  const handOverState =
    teamSnapshot !== null &&
    teamSnapshot.team.captainId === session.user.id &&
    teamSnapshot.team.status !== "cancelled"
      ? await readTeamCaptainHandOverState(teamSnapshot.team)
      : null;

  // Whether either cancel control may be offered at all (DEC-0131). Resolved through the same
  // predicate the two cancel services call, so the page cannot offer what the server refuses.
  const { individualCancellationClosed, teamRowCancellationClosed, teamCancellationClosed } =
    await resolveCancelAffordanceState({
      individualRegistration: initialRegistration,
      team: teamSnapshot?.team ?? null,
    });

  // DEC-0170, on the candidate's side of the same state. Verification can be revoked after a
  // competition was priced and published, so a paid competition whose organiser cannot currently
  // take payment is a state a candidate can genuinely arrive at, and the server WILL refuse the
  // registration. Asked here so the refusal is explained before the click rather than discovered by
  // it. The candidate is told only that payment is unavailable; which of the three conditions
  // failed is the organiser's business and is not surfaced.
  const paidRegistrationUnavailable =
    isPaid && !(await resolveChargingReadinessBySlug(institutionSlug)).ready;

  const removedByHostReason = await findOpenRemovalReason(getDb(), session.user.id, competition.id);
  const registrationOpen = ctaState === "open";
  // Closed by its dates, paused or under review, the page offers no way to start a registration:
  // a person who has none sees the sentence that says why alone, and a person who has one still
  // sees its state.
  const closedToNewRegistrations = ctaState === "closed";
  const offersIndividual = !closedToNewRegistrations || initialRegistration !== null;
  const offersTeam = !closedToNewRegistrations || teamSnapshot !== null;
  const hasMinimum = (minimumParticipantEntries ?? 0) >= 1;
  const headerNamesCabang = cabang !== null && competition.cabang.length >= 2;

  // The invites a free team's registration counts: pending and not expired.
  const openInvitationCount = teamSnapshot
    ? teamSnapshot.pendingInvitations.filter((invitation) => invitation.expiresAt > now).length
    : 0;

  return (
    <main className="page-shell app-page card-stack-page registration-page">
      <TileHeader
        tile={<CompetitionTopicTile topic={headerTopic} />}
        title="Status pendaftaran"
        subLine={headerNamesCabang ? `${competition.title} · ${cabang.title}` : competition.title}
        backHref={headerNamesCabang ? registrationPath : detailPath}
        backName={headerNamesCabang ? CABANG_CHOICE_TITLE : competition.title}
      />

      {competition.underReview ? (
        <Feedback tone="warning" lead={COMPETITION_UNDER_REVIEW_TITLE}>
          {COMPETITION_UNDER_REVIEW_BODY}
        </Feedback>
      ) : competition.registrationPaused ? (
        <Feedback tone="info">{REGISTRATION_PAUSED_NOTE}</Feedback>
      ) : !registrationOpen ? (
        <Feedback tone="info">
          {ctaState === "not_yet_open" ? "Pendaftaran belum dibuka." : "Pendaftaran sudah ditutup."}
        </Feedback>
      ) : null}

      {paidRegistrationUnavailable && (
        <div role="alert" className="feedback" data-tone="warning">
          Lomba ini berbayar, tetapi penyelenggaranya belum dapat menerima pembayaran. Anda belum
          dapat mendaftar sekarang. Hubungi penyelenggara atau periksa kembali nanti.
        </div>
      )}

      {registrationOpen && hasMinimum ? (
        <Feedback tone="info">{MINIMUM_PARTICIPANTS_WARNING}</Feedback>
      ) : null}

      {/* A removed person is barred from both paths, so neither is offered. */}
      {removedByHostReason !== null && (
        <Feedback tone="warning">{removedByHostNotice(removedByHostReason)}</Feedback>
      )}

      {supportsIndividual && offersIndividual && removedByHostReason === null && (
        <IndividualRegistrationSection
          competitionId={competition.id}
          competitionTitle={competition.title}
          categoryId={cabang?.id ?? null}
          ctaState={ctaState}
          initialRegistration={
            initialRegistration
              ? { id: initialRegistration.id, status: initialRegistration.status }
              : null
          }
          expectedUserId={session.user.id}
          modeLabel="Daftar"
          cancellationClosedByPaymentProof={individualCancellationClosed}
          cancellationClosedForTeamRow={teamRowCancellationClosed}
          registrationWithheld={paidRegistrationUnavailable}
          registerAgainClosedByPaymentProof={registerAgainClosedByPaymentProof}
        />
      )}

      {supportsTeams && offersTeam && removedByHostReason === null && (
        <CompetitionTeamSection
          competitionId={competition.id}
          categoryId={cabang?.id ?? null}
          competitionMode={mode}
          minTeamSize={cabang ? cabang.minTeamSize : competition.minTeamSize}
          maxTeamSize={cabang ? cabang.maxTeamSize : competition.maxTeamSize}
          registrationOpen={registrationOpen && !paidRegistrationUnavailable}
          expectedUserId={session.user.id}
          cancellationClosedByPaymentProof={teamCancellationClosed}
          registrationWithheld={paidRegistrationUnavailable}
          registerAgainClosedByPaymentProof={teamRegisterAgainClosedByPaymentProof}
          isFreeCompetition={!isPaid}
          openInvitationCount={openInvitationCount}
          registrationClosesAt={registrationClosesAt ? registrationClosesAt.toISOString() : null}
          initialTeam={
            teamSnapshot
              ? {
                  id: teamSnapshot.team.id,
                  name: teamSnapshot.team.name,
                  captainId: teamSnapshot.team.captainId,
                  status: teamSnapshot.team.status,
                }
              : null
          }
          initialMembers={teamMembers}
          initialPendingInvitations={teamPendingInvitations}
          captainOffer={handOverState?.openOffer ?? null}
          offersCaptainRole={
            handOverState !== null &&
            registrationOpen &&
            !competition.underReview &&
            !handOverState.paymentIsOpen
          }
        />
      )}
    </main>
  );
}
