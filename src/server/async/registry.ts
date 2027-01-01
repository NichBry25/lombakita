import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/registry");

import type { Job } from "bullmq";
import {
  ASYNC_JOB_NAMES,
  ASYNC_JOB_QUEUE_BY_NAME,
  type AsyncJobName,
  type AsyncJobPayloadByName,
  type AsyncQueueName,
} from "@/server/async/contracts";
import { processProbeJob } from "@/server/async/jobs/probe";
import { processCompetitionSearchSyncJob } from "@/server/async/jobs/competition-search-sync";
import { processResultPublishedJob } from "@/server/async/jobs/result-published";
import { processRegistrationConfirmedJob } from "@/server/async/jobs/registration-confirmed";
import { processRegistrationCancelledJob } from "@/server/async/jobs/registration-cancelled";
import { processSubmissionReceivedJob } from "@/server/async/jobs/submission-received";
import { processCompetitionEditedJob } from "@/server/async/jobs/competition-edited";
import { processCompetitionEventStartMovedJob } from "@/server/async/jobs/competition-event-start-moved";
import { processCompetitionCancelledJob } from "@/server/async/jobs/competition-cancelled";
import { processCompetitionCategoryCancelledJob } from "@/server/async/jobs/competition-category-cancelled";
import { processInstitutionInvitationDispatchJob } from "@/server/async/jobs/institution-invitation-dispatch";
import { processTeamInvitationDispatchJob } from "@/server/async/jobs/team-invitation-dispatch";
import { processRecruiterVerificationRejectedJob } from "@/server/async/jobs/recruiter-verification-rejected";
import { processRecruiterVerificationApprovedJob } from "@/server/async/jobs/recruiter-verification-approved";
import { processRegistrationDocumentRequestedJob } from "@/server/async/jobs/registration-document-requested";
import { processRegistrationDocumentReviewedJob } from "@/server/async/jobs/registration-document-reviewed";
import { processRegistrationDocumentsRequestedJob } from "@/server/async/jobs/registration-documents-requested";
import { processPaymentProofSubmittedJob } from "@/server/async/jobs/payment-proof-submitted";
import { processPaymentOutcomeJob } from "@/server/async/jobs/payment-outcome";
import { processPaymentPayerBarredJob } from "@/server/async/jobs/payment-payer-barred";
import { processRetentionPurgeJob } from "@/server/async/jobs/retention-purge";
import { processPaymentExpirySweepJob } from "@/server/async/jobs/payment-expiry-sweep";
import { processEmailEgressProbeJob } from "@/server/async/jobs/email-egress-probe";
import { processTeamCloseCheckJob } from "@/server/async/jobs/team-close-check";
import { processTeamJoinReminderJob } from "@/server/async/jobs/team-join-reminder";
import { processTeamCancelledBelowMinimumJob } from "@/server/async/jobs/team-cancelled-below-minimum";
import { processHostTrustRemovedJob } from "@/server/async/jobs/host-trust-removed";
import { processNameProofSweepJob } from "@/server/async/jobs/name-proof-sweep";
import { processInstitutionTickNoticeJob } from "@/server/async/jobs/institution-tick-notice";
import { processCompetitionFreezeNoticeJob } from "@/server/async/jobs/competition-freeze-notice";
import { processParticipantRemovedJob } from "@/server/async/jobs/participant-removed";
import { processParticipantRemovalUndoneJob } from "@/server/async/jobs/participant-removal-undone";
import { processTeamCaptainChangedJob } from "@/server/async/jobs/team-captain-changed";
import { processTeamCaptainOfferAnsweredJob } from "@/server/async/jobs/team-captain-offer-answered";
import { processTeamCaptainOfferReceivedJob } from "@/server/async/jobs/team-captain-offer-received";
import { processRepostNoticeJob } from "@/server/async/jobs/repost-notice";
import { processSavedListingReminderSweepJob } from "@/server/async/jobs/saved-listing-reminder-sweep";
import { processSavedListingReminderJob } from "@/server/async/jobs/saved-listing-reminder";
import { processOrganizerActivityJob } from "@/server/async/jobs/organizer-activity";
import { processPendingNoticeSweepJob } from "@/server/async/jobs/pending-notice-sweep";
import { processRegistrantReminderSweepJob } from "@/server/async/jobs/registrant-reminder-sweep";
import { processRegistrantReminderJob } from "@/server/async/jobs/registrant-reminder";
import { processFeeRuleChangeFanoutJob } from "@/server/async/jobs/fee-rule-change-fanout";
import { processFeeRuleChangeNoticeJob } from "@/server/async/jobs/fee-rule-change-notice";
import { processInstagramWorkerRunJob } from "@/server/async/jobs/instagram-worker-run";

export type AsyncJobProcessor<Name extends AsyncJobName = AsyncJobName> = (
  job: Job<AsyncJobPayloadByName[Name], void, Name>,
) => Promise<void>;

export type AsyncJobRegistration<Name extends AsyncJobName = AsyncJobName> = {
  queueName: AsyncQueueName;
  jobName: Name;
  process: AsyncJobProcessor<Name>;
};

const defineAsyncJob = <Name extends AsyncJobName>(
  jobName: Name,
  process: AsyncJobProcessor<Name>,
): AsyncJobRegistration<Name> => {
  return {
    queueName: ASYNC_JOB_QUEUE_BY_NAME[jobName],
    jobName,
    process,
  };
};

export const ASYNC_JOB_REGISTRATIONS = [
  defineAsyncJob(ASYNC_JOB_NAMES.probePing, processProbeJob),
  defineAsyncJob(ASYNC_JOB_NAMES.competitionSearchSync, processCompetitionSearchSyncJob),
  defineAsyncJob(ASYNC_JOB_NAMES.resultPublished, processResultPublishedJob),
  defineAsyncJob(ASYNC_JOB_NAMES.registrationConfirmed, processRegistrationConfirmedJob),
  defineAsyncJob(ASYNC_JOB_NAMES.registrationCancelled, processRegistrationCancelledJob),
  defineAsyncJob(ASYNC_JOB_NAMES.submissionReceived, processSubmissionReceivedJob),
  defineAsyncJob(ASYNC_JOB_NAMES.competitionEdited, processCompetitionEditedJob),
  defineAsyncJob(ASYNC_JOB_NAMES.competitionEventStartMoved, processCompetitionEventStartMovedJob),
  defineAsyncJob(ASYNC_JOB_NAMES.competitionCancelled, processCompetitionCancelledJob),
  defineAsyncJob(
    ASYNC_JOB_NAMES.competitionCategoryCancelled,
    processCompetitionCategoryCancelledJob,
  ),
  defineAsyncJob(
    ASYNC_JOB_NAMES.institutionInvitationDispatch,
    processInstitutionInvitationDispatchJob,
  ),
  defineAsyncJob(ASYNC_JOB_NAMES.teamInvitationDispatch, processTeamInvitationDispatchJob),
  defineAsyncJob(
    ASYNC_JOB_NAMES.recruiterVerificationRejected,
    processRecruiterVerificationRejectedJob,
  ),
  defineAsyncJob(
    ASYNC_JOB_NAMES.recruiterVerificationApproved,
    processRecruiterVerificationApprovedJob,
  ),
  defineAsyncJob(
    ASYNC_JOB_NAMES.registrationDocumentRequested,
    processRegistrationDocumentRequestedJob,
  ),
  defineAsyncJob(
    ASYNC_JOB_NAMES.registrationDocumentReviewed,
    processRegistrationDocumentReviewedJob,
  ),
  defineAsyncJob(
    ASYNC_JOB_NAMES.registrationDocumentsRequested,
    processRegistrationDocumentsRequestedJob,
  ),
  defineAsyncJob(ASYNC_JOB_NAMES.retentionPurge, processRetentionPurgeJob),
  defineAsyncJob(ASYNC_JOB_NAMES.paymentExpirySweep, processPaymentExpirySweepJob),
  defineAsyncJob(ASYNC_JOB_NAMES.emailEgressProbe, processEmailEgressProbeJob),
  defineAsyncJob(ASYNC_JOB_NAMES.paymentProofSubmitted, processPaymentProofSubmittedJob),
  defineAsyncJob(ASYNC_JOB_NAMES.paymentOutcome, processPaymentOutcomeJob),
  defineAsyncJob(ASYNC_JOB_NAMES.paymentPayerBarred, processPaymentPayerBarredJob),
  defineAsyncJob(ASYNC_JOB_NAMES.teamCloseCheck, processTeamCloseCheckJob),
  defineAsyncJob(ASYNC_JOB_NAMES.teamJoinReminder, processTeamJoinReminderJob),
  defineAsyncJob(ASYNC_JOB_NAMES.teamCancelledBelowMinimum, processTeamCancelledBelowMinimumJob),
  defineAsyncJob(ASYNC_JOB_NAMES.hostTrustRemoved, processHostTrustRemovedJob),
  defineAsyncJob(ASYNC_JOB_NAMES.nameProofSweep, processNameProofSweepJob),
  defineAsyncJob(ASYNC_JOB_NAMES.institutionTickNotice, processInstitutionTickNoticeJob),
  defineAsyncJob(ASYNC_JOB_NAMES.competitionFreezeNotice, processCompetitionFreezeNoticeJob),
  defineAsyncJob(ASYNC_JOB_NAMES.participantRemoved, processParticipantRemovedJob),
  defineAsyncJob(ASYNC_JOB_NAMES.participantRemovalUndone, processParticipantRemovalUndoneJob),
  defineAsyncJob(ASYNC_JOB_NAMES.teamCaptainChanged, processTeamCaptainChangedJob),
  defineAsyncJob(ASYNC_JOB_NAMES.teamCaptainOfferReceived, processTeamCaptainOfferReceivedJob),
  defineAsyncJob(ASYNC_JOB_NAMES.teamCaptainOfferAnswered, processTeamCaptainOfferAnsweredJob),
  defineAsyncJob(ASYNC_JOB_NAMES.repostNotice, processRepostNoticeJob),
  defineAsyncJob(ASYNC_JOB_NAMES.savedListingReminderSweep, processSavedListingReminderSweepJob),
  defineAsyncJob(ASYNC_JOB_NAMES.savedListingReminder, processSavedListingReminderJob),
  defineAsyncJob(ASYNC_JOB_NAMES.organizerActivity, processOrganizerActivityJob),
  defineAsyncJob(ASYNC_JOB_NAMES.pendingNoticeSweep, processPendingNoticeSweepJob),
  defineAsyncJob(ASYNC_JOB_NAMES.registrantReminderSweep, processRegistrantReminderSweepJob),
  defineAsyncJob(ASYNC_JOB_NAMES.registrantReminder, processRegistrantReminderJob),
  defineAsyncJob(ASYNC_JOB_NAMES.feeRuleChangeFanout, processFeeRuleChangeFanoutJob),
  defineAsyncJob(ASYNC_JOB_NAMES.feeRuleChangeNotice, processFeeRuleChangeNoticeJob),
  defineAsyncJob(ASYNC_JOB_NAMES.instagramWorkerRun, processInstagramWorkerRunJob),
] as const;

const getUniqueQueueNames = (): AsyncQueueName[] => {
  return [...new Set(ASYNC_JOB_REGISTRATIONS.map((item) => item.queueName))];
};

export const getRegisteredQueueNames = (): AsyncQueueName[] => {
  return getUniqueQueueNames();
};

export const getQueueRegistrations = (queueName: AsyncQueueName): AsyncJobRegistration[] => {
  return ASYNC_JOB_REGISTRATIONS.filter(
    (item) => item.queueName === queueName,
  ) as AsyncJobRegistration[];
};

export const getRegistrationByJobName = (
  jobName: AsyncJobName,
): AsyncJobRegistration | undefined => {
  return ASYNC_JOB_REGISTRATIONS.find((item) => item.jobName === jobName) as
    | AsyncJobRegistration
    | undefined;
};
