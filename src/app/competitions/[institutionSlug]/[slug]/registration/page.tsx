import { notFound } from "next/navigation";
import { sessionHasRole } from "@/lib/access/roles";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { getPublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import {
  getStudentRegistration,
  hasPaymentProofOnCancelledIndividualRegistrations,
} from "@/server/registrations/registration-service";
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
import { isPaidCompetition } from "@/lib/competitions/paid-competition";
import { getDb } from "@/server/db/client";
import { findOpenRemovalReason } from "@/server/participants/participant-removal-service";
import { removedByHostNotice } from "@/server/participants/participant-removal-core";
import { IndividualRegistrationSection } from "./individual-section";
import { CompetitionTeamSection } from "./team-section";

const MINIMUM_PARTICIPANTS_WARNING =
  "Kompetisi ini hanya dipastikan berjalan jika jumlah peserta minimum tercapai saat pendaftaran ditutup.";
import { Feedback, PageHeader } from "@/components/ui";

// Dedicated registration surface. The detail page at `..` is read-only; candidates click
// "Daftar" there which navigates here. This separation keeps reading vs. registering distinct
// flows and gives the registration UI a full surface to host both individual and team paths.
export default async function CompetitionRegistrationPage({
  params,
}: {
  params: Promise<{ institutionSlug: string; slug: string }>;
}) {
  const session = await requireActiveSessionPage({
    callbackPath: params.then(
      ({ institutionSlug, slug }) => `/competitions/${institutionSlug}/${slug}/registration`,
    ),
  });
  const { institutionSlug, slug } = await params;
  const detailPath = `/competitions/${institutionSlug}/${slug}`;

  if (!sessionHasRole(session.user.role, session.user.verifiedRoles, "candidate")) {
    return (
      <main className="page-shell app-page registration-page">
        <PageHeader
          title="Hanya kandidat yang dapat mendaftar"
          description="Akun kandidat yang terverifikasi diperlukan untuk memulai pendaftaran kompetisi."
          backHref={detailPath}
        />
        <p className="feedback" data-tone="warning">
          Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk mendaftar ke kompetisi
          ini.
        </p>
      </main>
    );
  }

  const competition = await getPublicCompetitionDetail(institutionSlug, slug);
  if (!competition) notFound();
  if (competition.channel === "staff_repost" || competition.channel === "manual_repost") {
    notFound();
  }

  const supportsTeams = competition.mode === "team" || competition.mode === "both";
  const supportsIndividual = competition.mode === "individual" || competition.mode === "both";

  // Individual side: load the calling candidate's existing registration (if any).
  const initialRegistration = supportsIndividual
    ? await getStudentRegistration(session.user.id, competition.id)
    : null;
  const registerAgainClosedByPaymentProof =
    supportsIndividual &&
    (await hasPaymentProofOnCancelledIndividualRegistrations(session.user.id, competition.id));

  // Team side: load team snapshot so the section renders fully server-side. After every client
  // mutation the section calls router.refresh() which re-runs this page and re-fetches all of this.
  const teamSnapshot = supportsTeams
    ? await getTeamForCompetitionAndCandidate(session.user.id, competition.id)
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
    isPaidCompetition(competition.feeAmount) &&
    !(await resolveChargingReadinessBySlug(institutionSlug)).ready;

  const removedByHostReason = await findOpenRemovalReason(getDb(), session.user.id, competition.id);
  const registrationOpen = competition.ctaState === "open";
  const hasMinimum = (competition.minimumParticipantEntries ?? 0) >= 1;

  // The invites a free team's registration counts: pending and not expired.
  const now = new Date();
  const openInvitationCount = teamSnapshot
    ? teamSnapshot.pendingInvitations.filter((invitation) => invitation.expiresAt > now).length
    : 0;

  return (
    <main className="page-shell app-page registration-page">
      <PageHeader
        title="Daftarkan diri"
        description={competition.title}
        backHref={detailPath}
        backName={competition.title}
      />

      {competition.underReview ? (
        <Feedback tone="warning" lead={COMPETITION_UNDER_REVIEW_TITLE}>
          {COMPETITION_UNDER_REVIEW_BODY}
        </Feedback>
      ) : competition.registrationPaused ? (
        <Feedback tone="info">{REGISTRATION_PAUSED_NOTE}</Feedback>
      ) : !registrationOpen ? (
        <Feedback tone="info">
          {competition.ctaState === "not_yet_open"
            ? "Pendaftaran belum dibuka."
            : "Pendaftaran sudah ditutup."}
        </Feedback>
      ) : null}

      {paidRegistrationUnavailable && (
        <div role="alert" className="feedback" data-tone="warning">
          Kompetisi ini berbayar, tetapi penyelenggaranya belum dapat menerima pembayaran. Anda
          belum dapat mendaftar sekarang. Hubungi penyelenggara atau periksa kembali nanti.
        </div>
      )}

      {registrationOpen && hasMinimum ? (
        <Feedback tone="info">{MINIMUM_PARTICIPANTS_WARNING}</Feedback>
      ) : null}

      {/* A removed person is barred from both paths, so neither is offered. */}
      {removedByHostReason !== null && (
        <Feedback tone="warning">{removedByHostNotice(removedByHostReason)}</Feedback>
      )}

      {supportsIndividual && removedByHostReason === null && (
        <IndividualRegistrationSection
          competitionId={competition.id}
          competitionTitle={competition.title}
          ctaState={competition.ctaState}
          initialRegistration={
            initialRegistration
              ? { id: initialRegistration.id, status: initialRegistration.status }
              : null
          }
          expectedUserId={session.user.id}
          modeLabel={competition.mode === "both" ? "Daftar sebagai individu" : "Daftar"}
          cancellationClosedByPaymentProof={individualCancellationClosed}
          cancellationClosedForTeamRow={teamRowCancellationClosed}
          registrationWithheld={paidRegistrationUnavailable}
          registerAgainClosedByPaymentProof={registerAgainClosedByPaymentProof}
        />
      )}

      {supportsTeams && removedByHostReason === null && (
        <CompetitionTeamSection
          competitionId={competition.id}
          competitionMode={competition.mode}
          minTeamSize={competition.minTeamSize}
          maxTeamSize={competition.maxTeamSize}
          registrationOpen={registrationOpen && !paidRegistrationUnavailable}
          expectedUserId={session.user.id}
          cancellationClosedByPaymentProof={teamCancellationClosed}
          registrationWithheld={paidRegistrationUnavailable}
          registerAgainClosedByPaymentProof={teamRegisterAgainClosedByPaymentProof}
          isFreeCompetition={!isPaidCompetition(competition.feeAmount)}
          openInvitationCount={openInvitationCount}
          registrationClosesAt={
            competition.registrationEndAt ? competition.registrationEndAt.toISOString() : null
          }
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
