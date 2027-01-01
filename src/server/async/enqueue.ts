import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/enqueue");

import { createHash } from "node:crypto";
import {
  ASYNC_JOB_NAMES,
  ASYNC_JOB_QUEUE_BY_NAME,
  type AsyncJobName,
  type AsyncJobPayloadByName,
  type CompetitionCategoryCancelledPayload,
  type CompetitionEditedPayload,
  type CompetitionFreezeNoticePayload,
  type FeeRuleChangeFanoutPayload,
  type FeeRuleChangeNoticePayload,
  type InstitutionTickNoticePayload,
  type OrganizerActivityPayload,
  type PaymentOutcomePayload,
  type PaymentPayerBarredPayload,
  type ParticipantRemovalUndonePayload,
  type ParticipantRemovedPayload,
  type PaymentProofSubmittedPayload,
  type RegistrantReminderPayload,
  type RepostNoticePayload,
  type SavedListingReminderPayload,
  type TeamCancelledBelowMinimumPayload,
  type TeamCaptainChangedPayload,
  type TeamCaptainOfferAnsweredPayload,
  type TeamCaptainOfferReceivedPayload,
} from "@/server/async/contracts";
import { stampEnqueueEnvironment } from "@/server/async/enqueue-environment";
import { buildAsyncJobId, sanitizeIdempotencyKey } from "@/server/async/idempotency";
import { logEnqueueAccepted, logEnqueueRequested } from "@/server/async/observability";
import { getAsyncQueue } from "@/server/async/queue";

export type EnqueueAsyncJobInput<Name extends AsyncJobName> = {
  jobName: Name;
  payload: AsyncJobPayloadByName[Name];
  idempotencyKey: string;
};

export type EnqueueAsyncJobResult<Name extends AsyncJobName> = {
  queueName: (typeof ASYNC_JOB_QUEUE_BY_NAME)[Name];
  jobName: Name;
  jobId: string;
  idempotencyKey: string;
  duplicate: boolean;
};

export const enqueueAsyncJob = async <Name extends AsyncJobName>(
  input: EnqueueAsyncJobInput<Name>,
): Promise<EnqueueAsyncJobResult<Name>> => {
  const { jobName, payload } = input;
  const idempotencyKey = sanitizeIdempotencyKey(input.idempotencyKey);
  const queueName = ASYNC_JOB_QUEUE_BY_NAME[jobName];
  const jobId = buildAsyncJobId(jobName, idempotencyKey);

  if (jobId.includes(":")) {
    throw new Error(`Cannot enqueue ${jobName}: custom job id cannot contain ':'`);
  }

  const queue = getAsyncQueue(queueName);

  const existingJob = await queue.getJob(jobId);
  const duplicate = Boolean(existingJob);

  logEnqueueRequested({
    queueName,
    jobName,
    jobId,
    idempotencyKey,
    duplicate,
  });

  const jobOptions = stampEnqueueEnvironment({ jobId });
  const acceptedJob = await queue.add(jobName, payload, jobOptions);

  logEnqueueAccepted({
    queueName,
    jobName,
    jobId,
    idempotencyKey,
    duplicate,
  });

  return {
    queueName,
    jobName,
    jobId: acceptedJob.id ?? jobId,
    idempotencyKey,
    duplicate,
  };
};

export const enqueueProbeJob = async (input: {
  probeId: string;
  triggeredBy: "script";
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.probePing>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.probePing,
    idempotencyKey: input.probeId,
    payload: {
      probeId: input.probeId,
      requestedAt: new Date().toISOString(),
      triggeredBy: input.triggeredBy,
    },
  });
};

// Include the enqueue epoch so a retained job does not suppress later syncs.
export const enqueueCompetitionSearchSync = async (input: {
  competitionId: string;
  action: "upsert" | "remove";
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.competitionSearchSync>> => {
  const epoch = Date.now();

  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.competitionSearchSync,
    idempotencyKey: `${input.competitionId}__${input.action}__${epoch}`,
    payload: {
      competitionId: input.competitionId,
      action: input.action,
    },
  });
};

// Idempotency key: registrationId — deduplicates repeated confirmed events for the same row.
// Fire-and-forget — callers must catch errors.
export const enqueueRegistrationConfirmed = async (input: {
  registrationId: string;
  studentId: string;
  competitionId: string;
  registrationType: "individual" | "team";
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.registrationConfirmed>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.registrationConfirmed,
    idempotencyKey: input.registrationId,
    payload: {
      registrationId: input.registrationId,
      studentId: input.studentId,
      competitionId: input.competitionId,
      registrationType: input.registrationType,
    },
  });
};

// Idempotency key: registrationId — one cancellation email per registration row.
// Fire-and-forget — callers must catch errors.
export const enqueueRegistrationCancelled = async (input: {
  registrationId: string;
  studentId: string;
  competitionId: string;
  registrationType: "individual" | "team";
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.registrationCancelled>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.registrationCancelled,
    idempotencyKey: input.registrationId,
    payload: {
      registrationId: input.registrationId,
      studentId: input.studentId,
      competitionId: input.competitionId,
      registrationType: input.registrationType,
    },
  });
};

// Idempotency key: submissionId + version + recipient — every upload or replace (a new version)
// notifies each recipient once. Fire-and-forget — callers must catch errors.
export const enqueueSubmissionReceived = async (input: {
  submissionId: string;
  registrationId: string;
  competitionId: string;
  uploaderUserId: string;
  recipientUserId: string;
  version: number;
  fileName: string;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.submissionReceived>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.submissionReceived,
    idempotencyKey: `${input.submissionId}__${input.version}__${input.recipientUserId}`,
    payload: {
      submissionId: input.submissionId,
      registrationId: input.registrationId,
      competitionId: input.competitionId,
      uploaderUserId: input.uploaderUserId,
      recipientUserId: input.recipientUserId,
      version: input.version,
      fileName: input.fileName,
    },
  });
};

// Competition edited fan-out. One cabang's batch is one job, keyed by the cabang and the time of the
// batch's last edit (DEC-0081): job id `competition.edited__{categoryId}__{epoch}`. A true
// same-epoch double-enqueue dedups. The worker re-derives recipients from current DB state.
// Fire-and-forget — callers must catch errors.
export const enqueueCompetitionEdited = async (
  input: CompetitionEditedPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.competitionEdited>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.competitionEdited,
    idempotencyKey: `${input.categoryId}__${input.epoch}`,
    payload: {
      competitionId: input.competitionId,
      categoryId: input.categoryId,
      changedFields: input.changedFields,
      epoch: input.epoch,
    },
  });
};

// Idempotency key: the cabang, the kind and the time of the count's last activity, so one claimed
// count is one job. Callers must catch errors.
export const enqueueOrganizerActivity = async (
  input: OrganizerActivityPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.organizerActivity>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.organizerActivity,
    idempotencyKey: `${input.categoryId}__${input.activityKind}__${input.epoch}`,
    payload: {
      categoryId: input.categoryId,
      activityKind: input.activityKind,
      count: input.count,
      epoch: input.epoch,
    },
  });
};

// Event start moved later. The key carries the new start as epoch milliseconds because an ISO
// string holds ':' and a job id cannot. Fire-and-forget — callers must catch errors.
export const enqueueCompetitionEventStartMoved = async (input: {
  competitionId: string;
  newEventStartAtIso: string;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.competitionEventStartMoved>> => {
  const newEventStartEpochMs = new Date(input.newEventStartAtIso).getTime();

  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.competitionEventStartMoved,
    idempotencyKey: `${input.competitionId}__${newEventStartEpochMs}`,
    payload: {
      competitionId: input.competitionId,
      newEventStartAtIso: input.newEventStartAtIso,
    },
  });
};

// Idempotency key includes the unpublish epoch (DEC-0081): job id
// `competition.cancelled__{competitionId}__{epoch}`. Fire-and-forget — callers must catch errors.
export const enqueueCompetitionCancelled = async (input: {
  competitionId: string;
  epoch: number;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.competitionCancelled>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.competitionCancelled,
    idempotencyKey: `${input.competitionId}__${input.epoch}`,
    payload: {
      competitionId: input.competitionId,
      epoch: input.epoch,
    },
  });
};

// Idempotency key: the cabang and the cancel time, so one cancel is one job. Fire-and-forget,
// callers must catch errors.
export const enqueueCompetitionCategoryCancelled = async (
  input: CompetitionCategoryCancelledPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.competitionCategoryCancelled>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.competitionCategoryCancelled,
    idempotencyKey: `${input.categoryId}__${input.epoch}`,
    payload: {
      competitionId: input.competitionId,
      categoryId: input.categoryId,
      epoch: input.epoch,
    },
  });
};

// Queued invite send (dual-channel). Idempotency key: invitationId, so a re-invite
// (which creates a NEW invitation row + id) is a distinct job while a double-enqueue of the same
// invitation dedups. Fire-and-forget from the invite-creation path — callers MUST catch errors so
// an enqueue failure never blocks invite creation (the in-app inbox entry is already live via
// target_user_id; the email is the second channel).
export const enqueueInstitutionInvitationDispatch = async (input: {
  invitationId: string;
  rawToken: string;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.institutionInvitationDispatch>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.institutionInvitationDispatch,
    idempotencyKey: input.invitationId,
    payload: {
      invitationId: input.invitationId,
      rawToken: input.rawToken,
    },
  });
};

export const enqueueTeamInvitationDispatch = async (input: {
  invitationId: string;
  rawToken: string;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.teamInvitationDispatch>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.teamInvitationDispatch,
    idempotencyKey: input.invitationId,
    payload: {
      invitationId: input.invitationId,
      rawToken: input.rawToken,
    },
  });
};

// Idempotency key: includes the publish-event timestamp so each genuine publish (including an
// unpublish→republish) is a distinct job that fires, while a true double-enqueue of the SAME
// publish event dedups on the identical timestamp. Base: registrationId for individual,
// {competitionId}__{teamId} for team; suffixed with __{publishedAtEpoch}.
// Fire-and-forget from the publish path — callers must catch errors.
export const enqueueResultPublished = async (input: {
  registrationId: string;
  competitionId: string;
  teamId?: string;
  publishedAt: Date;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.resultPublished>> => {
  const base = input.teamId ? `${input.competitionId}__${input.teamId}` : input.registrationId;
  const idempotencyKey = `${base}__${input.publishedAt.getTime()}`;
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.resultPublished,
    idempotencyKey,
    payload: {
      registrationId: input.registrationId,
      competitionId: input.competitionId,
      ...(input.teamId ? { teamId: input.teamId } : {}),
    },
  });
};

// Idempotency key includes the rejection timestamp (DEC-0081) so a recruiter rejected, reopened,
// and rejected again is notified each time, while a true double-enqueue of the same verdict
// dedups. Fire-and-forget from the review path — callers must catch errors.
export const enqueueRecruiterVerificationRejected = async (input: {
  submissionId: string;
  userId: string;
  rejectionReason: string;
  resubmissionAllowed: boolean;
  guidelineItem?: string;
  epoch: number;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.recruiterVerificationRejected>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.recruiterVerificationRejected,
    idempotencyKey: `${input.submissionId}__${input.epoch}`,
    payload: {
      submissionId: input.submissionId,
      userId: input.userId,
      rejectionReason: input.rejectionReason,
      resubmissionAllowed: input.resubmissionAllowed,
      ...(input.guidelineItem === undefined ? {} : { guidelineItem: input.guidelineItem }),
      epoch: input.epoch,
    },
  });
};

// Fire-and-forget from the approval paths; callers must catch errors.
export const enqueueRecruiterVerificationApproved = async (input: {
  userId: string;
  competitionId?: string;
  epoch: number;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.recruiterVerificationApproved>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.recruiterVerificationApproved,
    idempotencyKey: `${input.userId}__${input.epoch}`,
    payload: {
      userId: input.userId,
      ...(input.competitionId === undefined ? {} : { competitionId: input.competitionId }),
      epoch: input.epoch,
    },
  });
};

// Keyed by the account and the removal time, so each removal notifies once. Fire-and-forget from the
// removal; callers must catch errors.
export const enqueueHostTrustRemoved = async (input: {
  userId: string;
  reason: string;
  epoch: number;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.hostTrustRemoved>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.hostTrustRemoved,
    idempotencyKey: `${input.userId}__${input.epoch}`,
    payload: { userId: input.userId, reason: input.reason, epoch: input.epoch },
  });
};

// Keyed by the competition, the kind, the audience and the decision time, so each freeze and each
// lift tells each audience once. Fire-and-forget from the freeze and the lift; callers must catch
// errors.
export const enqueueCompetitionFreezeNotice = async (
  payload: CompetitionFreezeNoticePayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.competitionFreezeNotice>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.competitionFreezeNotice,
    idempotencyKey: `${payload.competitionId}__${payload.kind}__${payload.audience}__${payload.epoch}`,
    payload,
  });
};

// The two sweep kinds are keyed by the workspace and the due date in epoch seconds, so one proof
// notifies once even when two sweeps race. Every other kind is keyed by the workspace, the kind and
// the decision time. Fire-and-forget from the decisions; callers must catch errors.
const buildInstitutionTickNoticeKey = (
  payload: InstitutionTickNoticePayload,
  dueEpochSeconds: number | undefined,
): string => {
  if (payload.kind === "name_proof_reminder") {
    return `name-proof-reminder-${payload.institutionId}-${dueEpochSeconds}`;
  }

  if (payload.kind === "tick_removed_name_proof") {
    return `name-proof-removed-${payload.institutionId}-${dueEpochSeconds}`;
  }

  return `${payload.institutionId}__${payload.kind}__${payload.epoch}`;
};

export const enqueueInstitutionTickNotice = async (input: {
  payload: InstitutionTickNoticePayload;
  dueEpochSeconds?: number;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.institutionTickNotice>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.institutionTickNotice,
    idempotencyKey: buildInstitutionTickNoticeKey(input.payload, input.dueEpochSeconds),
    payload: input.payload,
  });
};

// The ids of the request and of the recipient are two UUIDs, which with the timestamp exceed the
// job id length limit of sanitizeIdempotencyKey. A digest of the pair keeps both in the key.
const buildRequestRecipientDigest = (requestId: string, userId: string): string =>
  createHash("sha256").update(`${requestId}:${userId}`).digest("hex").slice(0, 32);

// Participant document verification — a named participant is asked for a named document. Keyed by
// request id and recipient plus the request timestamp, so every member told about one team request
// gets their own job, raising a fresh request against the same participant months later notifies
// again, and a true double-enqueue of one request to one person dedups. Fire-and-forget from the
// create path: an enqueue failure must never fail the organizer's HTTP call.
export const enqueueRegistrationDocumentRequested = async (input: {
  requestId: string;
  userId: string;
  competitionTitle: string;
  institutionName: string;
  title: string;
  instructions: string | null;
  dueAtIso: string;
  epoch: number;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.registrationDocumentRequested>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.registrationDocumentRequested,
    idempotencyKey: `${buildRequestRecipientDigest(input.requestId, input.userId)}__${input.epoch}`,
    payload: {
      requestId: input.requestId,
      userId: input.userId,
      competitionTitle: input.competitionTitle,
      institutionName: input.institutionName,
      title: input.title,
      instructions: input.instructions,
      dueAtIso: input.dueAtIso,
      epoch: input.epoch,
    },
  });
};

// A registration row was asked for the documents of the host's list when it was created. Keyed by
// the registration row and the recipient, because the captain's row also tells the other members
// of the team: a row is asked once, so a true double-enqueue to one person dedups. Fire-and-forget
// from the registration paths: an enqueue failure must never fail a registration that committed.
export const enqueueRegistrationDocumentsRequested = async (input: {
  registrationId: string;
  userId: string;
  competitionTitle: string;
  institutionName: string;
  titles: string[];
  dueAtIso: string;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.registrationDocumentsRequested>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.registrationDocumentsRequested,
    idempotencyKey: buildRequestRecipientDigest(input.registrationId, input.userId),
    payload: {
      registrationId: input.registrationId,
      userId: input.userId,
      competitionTitle: input.competitionTitle,
      institutionName: input.institutionName,
      titles: input.titles,
      dueAtIso: input.dueAtIso,
    },
  });
};

// The verdict on a document request. `epoch` is the review timestamp, so a rejection that reopens
// the request and the later verdict on the replacement each notify.
export const enqueueRegistrationDocumentReviewed = async (input: {
  requestId: string;
  userId: string;
  competitionTitle: string;
  title: string;
  outcome: "accepted" | "rejected" | "revision_requested";
  reviewNote: string | null;
  dueAtIso: string | null;
  epoch: number;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.registrationDocumentReviewed>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.registrationDocumentReviewed,
    idempotencyKey: `${input.requestId}__${input.epoch}`,
    payload: {
      requestId: input.requestId,
      userId: input.userId,
      competitionTitle: input.competitionTitle,
      title: input.title,
      outcome: input.outcome,
      reviewNote: input.reviewNote,
      dueAtIso: input.dueAtIso,
      epoch: input.epoch,
    },
  });
};

/**
 * A bukti transfer needs review. Organiser-only (R13).
 *
 * Idempotent on the proof AND ITS ATTEMPT. A resubmission does not create a new proof row. It
 * reuses the existing one and bumps `resubmission_count`, so keying on the proof alone would make
 * every later attempt a duplicate of the first and the organiser would never hear that a
 * replacement transfer arrived. A retry of one attempt is still a duplicate, which is the point.
 */
export const enqueuePaymentProofSubmitted = async (
  // The payload type itself rather than a restatement of its fields: this helper forwards `input`
  // verbatim, so a second copy of the shape is one place for the two to drift apart.
  input: PaymentProofSubmittedPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.paymentProofSubmitted>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.paymentProofSubmitted,
    idempotencyKey: `${input.proofId}__${input.attempt}`,
    payload: { ...input },
  });
};

/**
 * What became of the money (R13): a verdict to the members of the payment group who were active
 * when it was given, an expiry to the members whose registrations this expiry cancelled.
 *
 * Idempotent on payment + outcome + attempt. A payment produces more than one outcome over its
 * life, and it can produce the SAME outcome twice: rejected, resubmitted, rejected again. Keying on
 * payment + outcome alone would announce the first refusal and silently drop the second, which is
 * the one the payer most needs, because it sets a new deadline and can forbid another proof.
 */
export const enqueuePaymentOutcome = async (
  input: PaymentOutcomePayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.paymentOutcome>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.paymentOutcome,
    idempotencyKey: `${input.paymentId}__${input.outcome}__${input.attempt}`,
    payload: { ...input },
  });
};

// Idempotent on proof and attempt: a proof that is voided, sent again and barred again is a new
// payer to release.
export const enqueuePaymentPayerBarred = async (
  input: PaymentPayerBarredPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.paymentPayerBarred>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.paymentPayerBarred,
    idempotencyKey: `${input.proofId}__${input.attempt}`,
    payload: { ...input },
  });
};

// Idempotency key: the team and the close the reminder serves, so a reminder re-armed by a moved
// close is a new job. Fire-and-forget, callers must catch errors.
export const enqueueTeamJoinReminder = async (input: {
  teamId: string;
  competitionId: string;
  closesAt: Date;
  markedClose: string;
}): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.teamJoinReminder>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.teamJoinReminder,
    idempotencyKey: `${input.teamId}__${input.closesAt.getTime()}`,
    payload: {
      teamId: input.teamId,
      competitionId: input.competitionId,
      markedClose: input.markedClose,
    },
  });
};

// Idempotency key: registrationId, one notice per cancelled registration row.
// Fire-and-forget, callers must catch errors.
export const enqueueTeamCancelledBelowMinimum = async (
  input: TeamCancelledBelowMinimumPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.teamCancelledBelowMinimum>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.teamCancelledBelowMinimum,
    idempotencyKey: input.registrationId,
    payload: { ...input },
  });
};

// Idempotency key: the removal row, one notice per removed person.
// Fire-and-forget, callers must catch errors.
export const enqueueParticipantRemoved = async (
  input: ParticipantRemovedPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.participantRemoved>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.participantRemoved,
    idempotencyKey: input.removalId,
    payload: { ...input },
  });
};

// Idempotency key: the removal row, one notice per restored person. A removal row is undone once.
// Fire-and-forget, callers must catch errors.
export const enqueueParticipantRemovalUndone = async (
  input: ParticipantRemovalUndonePayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.participantRemovalUndone>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.participantRemovalUndone,
    idempotencyKey: input.removalId,
    payload: { ...input },
  });
};

// Idempotency key: the change (a removal group or an offer) and the recipient, one notice per member
// of the team. Fire-and-forget, callers must catch errors.
export const enqueueTeamCaptainChanged = async (
  input: TeamCaptainChangedPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.teamCaptainChanged>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.teamCaptainChanged,
    idempotencyKey: `${input.changeId}__${input.recipientUserId}`,
    payload: { ...input },
  });
};

// Idempotency key: the offer, one notice to the member it was made to.
// Fire-and-forget, callers must catch errors.
export const enqueueTeamCaptainOfferReceived = async (
  input: TeamCaptainOfferReceivedPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.teamCaptainOfferReceived>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.teamCaptainOfferReceived,
    idempotencyKey: input.offerId,
    payload: { ...input },
  });
};

// Idempotency key: the offer, one notice to the captain when it is answered or lapses.
// Fire-and-forget, callers must catch errors.
export const enqueueTeamCaptainOfferAnswered = async (
  input: TeamCaptainOfferAnsweredPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.teamCaptainOfferAnswered>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.teamCaptainOfferAnswered,
    idempotencyKey: input.offerId,
    payload: { ...input },
  });
};

// Keyed by the recipient, the competition, the kind and the decision time, so each decision tells
// each recipient once. Two UUIDs, a kind and a time exceed the job id length limit of
// sanitizeIdempotencyKey, so a digest of them keeps every part in the key. Fire-and-forget from the
// takedown and claim decisions; callers must catch errors.
export const enqueueRepostNotice = async (
  input: RepostNoticePayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.repostNotice>> => {
  const keyParts = [input.recipientUserId, input.competitionId, input.kind, String(input.epoch)];
  const digest = createHash("sha256").update(keyParts.join(":")).digest("hex").slice(0, 32);
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.repostNotice,
    idempotencyKey: digest,
    payload: { ...input },
  });
};

// Keyed by the account, the competition, both kinds and the close time. Those are two UUIDs and
// three more parts, which exceed the job id length limit of sanitizeIdempotencyKey, so a digest of
// them keeps every part in the key. Fire-and-forget from the sweep; callers must catch errors.
export const enqueueSavedListingReminder = async (
  input: SavedListingReminderPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.savedListingReminder>> => {
  const keyParts = [
    input.userId,
    input.competitionId,
    input.deadlineKind,
    input.reminderKind,
    input.closeAt,
  ];
  const digest = createHash("sha256").update(keyParts.join(":")).digest("hex").slice(0, 32);
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.savedListingReminder,
    idempotencyKey: digest,
    payload: { ...input },
  });
};

// Keyed by the registrant, the cabang, the kind and the deadline. Those are two UUIDs and two more
// parts, which exceed the job id length limit of sanitizeIdempotencyKey, so a digest of them keeps
// every part in the key. Fire-and-forget from the sweep; callers must catch errors.
export const enqueueRegistrantReminder = async (
  input: RegistrantReminderPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.registrantReminder>> => {
  const keyParts = [input.userId, input.categoryId, input.reminderKind, input.dueFor];
  const digest = createHash("sha256").update(keyParts.join(":")).digest("hex").slice(0, 32);
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.registrantReminder,
    idempotencyKey: digest,
    payload: { ...input },
  });
};

// Keyed by the rule, so one saved rule queues its notices once. Fire-and-forget from the route;
// callers must catch errors.
export const enqueueFeeRuleChangeFanout = async (
  input: FeeRuleChangeFanoutPayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.feeRuleChangeFanout>> => {
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.feeRuleChangeFanout,
    idempotencyKey: `fee-rule-change-fanout__${input.feeRuleId}`,
    payload: { ...input },
  });
};

// Keyed by the kind and a digest of the rule and the institution, so each institution is told once
// of each change of a rule. Two UUIDs and a kind exceed the job id length limit of
// sanitizeIdempotencyKey, so the digest keeps both ids in the key. The cancel route catches and logs
// a failure to enqueue. The fanout job lets it throw so BullMQ retries the fanout, which the
// per-institution key keeps from notifying anyone twice.
export const enqueueFeeRuleChangeNotice = async (
  input: FeeRuleChangeNoticePayload,
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.feeRuleChangeNotice>> => {
  const digest = buildRequestRecipientDigest(input.feeRuleId, input.institutionId);
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.feeRuleChangeNotice,
    idempotencyKey: `${input.kind}__${digest}`,
    payload: { ...input },
  });
};

// The scheduled notice that a paid publish or a published save moving a cabang close queues. Keyed
// by a digest of the rule, the institution, the lomba and the instant of the change, so neither the
// notice job the fanout keeps for the same rule and institution nor an earlier change of the same
// lomba swallows it. The notice job tells an institution once whoever queued it. The caller
// catches and logs a failure to enqueue.
export const enqueueFeeRuleNoticeAfterLombaChange = async (
  input: FeeRuleChangeNoticePayload,
  change: { competitionId: string; changedAt: Date },
): Promise<EnqueueAsyncJobResult<typeof ASYNC_JOB_NAMES.feeRuleChangeNotice>> => {
  const keyParts = [
    input.feeRuleId,
    input.institutionId,
    change.competitionId,
    change.changedAt.getTime(),
  ];
  const digest = createHash("sha256").update(keyParts.join(":")).digest("hex").slice(0, 32);
  return enqueueAsyncJob({
    jobName: ASYNC_JOB_NAMES.feeRuleChangeNotice,
    idempotencyKey: `lomba-change__${digest}`,
    payload: { ...input },
  });
};
