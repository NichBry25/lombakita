// @vitest-environment node

import { describe, expect, it } from "vitest";
import { ASYNC_JOB_NAMES, ASYNC_QUEUE_NAMES } from "@/server/async/contracts";
import {
  ASYNC_JOB_REGISTRATIONS,
  getQueueRegistrations,
  getRegisteredQueueNames,
  getRegistrationByJobName,
} from "@/server/async/registry";

describe("async queue registration baseline", () => {
  it("registers all expected jobs across infrastructure, competition, results, and notifications queues", () => {
    // Step 6.5.1 added competition.edited + competition.cancelled; Step 6.5e added
    // institution.invitation.dispatch + team.invitation.dispatch; the recruiter-verification
    // rejection notice added recruiter.verification.rejected; participant document verification
    // added registration.document.requested + registration.document.reviewed — all on the
    // notifications queue. The scheduled jobs are on infrastructure: retention.purge,
    // payment.expiry.sweep, email.egress.probe, team.close.check and name.proof.sweep.
    // institution.tick.notice and competition.freeze.notice are on notifications, and so are
    // participant.removed, participant.removal_undone and team.captain_changed, and so is
    // competition.event_start_moved.
    // competition.category_cancelled and payment.payer.barred are on notifications too.
    expect(ASYNC_JOB_REGISTRATIONS).toHaveLength(45);

    const probe = getRegistrationByJobName(ASYNC_JOB_NAMES.probePing);
    expect(probe).toBeDefined();
    expect(probe?.queueName).toBe(ASYNC_QUEUE_NAMES.infrastructure);

    const instagramWorkerRunJob = getRegistrationByJobName(ASYNC_JOB_NAMES.instagramWorkerRun);
    expect(instagramWorkerRunJob).toBeDefined();
    expect(instagramWorkerRunJob?.queueName).toBe(ASYNC_QUEUE_NAMES.infrastructure);

    const pendingNoticeSweepJob = getRegistrationByJobName(ASYNC_JOB_NAMES.pendingNoticeSweep);
    expect(pendingNoticeSweepJob).toBeDefined();
    expect(pendingNoticeSweepJob?.queueName).toBe(ASYNC_QUEUE_NAMES.infrastructure);

    const syncJob = getRegistrationByJobName(ASYNC_JOB_NAMES.competitionSearchSync);
    expect(syncJob).toBeDefined();
    expect(syncJob?.queueName).toBe(ASYNC_QUEUE_NAMES.competition);

    const resultJob = getRegistrationByJobName(ASYNC_JOB_NAMES.resultPublished);
    expect(resultJob).toBeDefined();
    expect(resultJob?.queueName).toBe(ASYNC_QUEUE_NAMES.results);

    const confirmedJob = getRegistrationByJobName(ASYNC_JOB_NAMES.registrationConfirmed);
    expect(confirmedJob).toBeDefined();
    expect(confirmedJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const cancelledJob = getRegistrationByJobName(ASYNC_JOB_NAMES.registrationCancelled);
    expect(cancelledJob).toBeDefined();
    expect(cancelledJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const receivedJob = getRegistrationByJobName(ASYNC_JOB_NAMES.submissionReceived);
    expect(receivedJob).toBeDefined();
    expect(receivedJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const competitionEditedJob = getRegistrationByJobName(ASYNC_JOB_NAMES.competitionEdited);
    expect(competitionEditedJob).toBeDefined();
    expect(competitionEditedJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const competitionCancelledJob = getRegistrationByJobName(ASYNC_JOB_NAMES.competitionCancelled);
    expect(competitionCancelledJob).toBeDefined();
    expect(competitionCancelledJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const competitionCategoryCancelledJob = getRegistrationByJobName(
      ASYNC_JOB_NAMES.competitionCategoryCancelled,
    );
    expect(competitionCategoryCancelledJob).toBeDefined();
    expect(competitionCategoryCancelledJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const instInviteJob = getRegistrationByJobName(ASYNC_JOB_NAMES.institutionInvitationDispatch);
    expect(instInviteJob).toBeDefined();
    expect(instInviteJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const teamInviteJob = getRegistrationByJobName(ASYNC_JOB_NAMES.teamInvitationDispatch);
    expect(teamInviteJob).toBeDefined();
    expect(teamInviteJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    // The comment above has claimed this job since it shipped, but nothing asserted it.
    const recruiterRejectedJob = getRegistrationByJobName(
      ASYNC_JOB_NAMES.recruiterVerificationRejected,
    );
    expect(recruiterRejectedJob).toBeDefined();
    expect(recruiterRejectedJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const recruiterApprovedJob = getRegistrationByJobName(
      ASYNC_JOB_NAMES.recruiterVerificationApproved,
    );
    expect(recruiterApprovedJob).toBeDefined();
    expect(recruiterApprovedJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const documentRequestedJob = getRegistrationByJobName(
      ASYNC_JOB_NAMES.registrationDocumentRequested,
    );
    expect(documentRequestedJob).toBeDefined();
    expect(documentRequestedJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const documentReviewedJob = getRegistrationByJobName(
      ASYNC_JOB_NAMES.registrationDocumentReviewed,
    );
    expect(documentReviewedJob).toBeDefined();
    expect(documentReviewedJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const documentsRequestedJob = getRegistrationByJobName(
      ASYNC_JOB_NAMES.registrationDocumentsRequested,
    );
    expect(documentsRequestedJob).toBeDefined();
    expect(documentsRequestedJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    // Both manual-lane notices are participant-facing transactional events, so both belong on the
    // notifications queue rather than beside the expiry sweep on infrastructure.
    const proofSubmittedJob = getRegistrationByJobName(ASYNC_JOB_NAMES.paymentProofSubmitted);
    expect(proofSubmittedJob).toBeDefined();
    expect(proofSubmittedJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const paymentOutcomeJob = getRegistrationByJobName(ASYNC_JOB_NAMES.paymentOutcome);
    expect(paymentOutcomeJob).toBeDefined();
    expect(paymentOutcomeJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const payerBarredJob = getRegistrationByJobName(ASYNC_JOB_NAMES.paymentPayerBarred);
    expect(payerBarredJob).toBeDefined();
    expect(payerBarredJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    // Platform maintenance belongs off the notifications queue, whose backlog users feel.
    const retentionJob = getRegistrationByJobName(ASYNC_JOB_NAMES.retentionPurge);
    expect(retentionJob).toBeDefined();
    expect(retentionJob?.queueName).toBe(ASYNC_QUEUE_NAMES.infrastructure);

    // The other maintenance job that fires on a timer: it asks whether this runtime can still send,
    // which is a statement about the platform rather than about any participant's request.
    const egressJob = getRegistrationByJobName(ASYNC_JOB_NAMES.emailEgressProbe);
    expect(egressJob).toBeDefined();
    expect(egressJob?.queueName).toBe(ASYNC_QUEUE_NAMES.infrastructure);

    // The hourly team close check is platform maintenance like the sweeps above, while the two
    // notices it causes are participant events and sit with the other notices.
    const teamCloseCheckJob = getRegistrationByJobName(ASYNC_JOB_NAMES.teamCloseCheck);
    expect(teamCloseCheckJob).toBeDefined();
    expect(teamCloseCheckJob?.queueName).toBe(ASYNC_QUEUE_NAMES.infrastructure);

    const teamJoinReminderJob = getRegistrationByJobName(ASYNC_JOB_NAMES.teamJoinReminder);
    expect(teamJoinReminderJob).toBeDefined();
    expect(teamJoinReminderJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const teamCancelledBelowMinimumJob = getRegistrationByJobName(
      ASYNC_JOB_NAMES.teamCancelledBelowMinimum,
    );
    expect(teamCancelledBelowMinimumJob).toBeDefined();
    expect(teamCancelledBelowMinimumJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const hostTrustRemovedJob = getRegistrationByJobName(ASYNC_JOB_NAMES.hostTrustRemoved);
    expect(hostTrustRemovedJob).toBeDefined();
    expect(hostTrustRemovedJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    const competitionFreezeNoticeJob = getRegistrationByJobName(
      ASYNC_JOB_NAMES.competitionFreezeNotice,
    );
    expect(competitionFreezeNoticeJob).toBeDefined();
    expect(competitionFreezeNoticeJob?.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);

    for (const jobName of [
      ASYNC_JOB_NAMES.participantRemoved,
      ASYNC_JOB_NAMES.participantRemovalUndone,
      ASYNC_JOB_NAMES.teamCaptainChanged,
      ASYNC_JOB_NAMES.teamCaptainOfferReceived,
      ASYNC_JOB_NAMES.teamCaptainOfferAnswered,
      ASYNC_JOB_NAMES.repostNotice,
      ASYNC_JOB_NAMES.savedListingReminder,
      ASYNC_JOB_NAMES.organizerActivity,
      ASYNC_JOB_NAMES.registrantReminder,
    ]) {
      const removalJob = getRegistrationByJobName(jobName);
      expect(removalJob, jobName).toBeDefined();
      expect(removalJob?.queueName, jobName).toBe(ASYNC_QUEUE_NAMES.notifications);
    }

    // The sweep fires on a timer and is platform maintenance, so it sits off the notifications queue.
    const registrantReminderSweepJob = getRegistrationByJobName(
      ASYNC_JOB_NAMES.registrantReminderSweep,
    );
    expect(registrantReminderSweepJob).toBeDefined();
    expect(registrantReminderSweepJob?.queueName).toBe(ASYNC_QUEUE_NAMES.infrastructure);
  });

  it("exposes queue-level processor registrations", () => {
    expect(getRegisteredQueueNames()).toEqual(
      expect.arrayContaining([
        ASYNC_QUEUE_NAMES.infrastructure,
        ASYNC_QUEUE_NAMES.competition,
        ASYNC_QUEUE_NAMES.results,
        ASYNC_QUEUE_NAMES.notifications,
      ]),
    );
    // probe.ping + the nine scheduled jobs: retention.purge, payment.expiry.sweep, email.egress.probe,
    // team.close.check, name.proof.sweep, saved.listing.reminder.sweep, pending.notice.sweep,
    // registrant.reminder.sweep and instagram.worker.run.
    expect(getQueueRegistrations(ASYNC_QUEUE_NAMES.infrastructure)).toHaveLength(10);
    expect(getQueueRegistrations(ASYNC_QUEUE_NAMES.competition)).toHaveLength(1);
    expect(getQueueRegistrations(ASYNC_QUEUE_NAMES.results)).toHaveLength(1);
    expect(getQueueRegistrations(ASYNC_QUEUE_NAMES.notifications)).toHaveLength(33);
  });
});
