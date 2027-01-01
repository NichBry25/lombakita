import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/contracts");

export const ASYNC_QUEUE_NAMES = {
  infrastructure: "infrastructure",
  competition: "competition",
  results: "results",
  notifications: "notifications",
} as const;

export type AsyncQueueName = (typeof ASYNC_QUEUE_NAMES)[keyof typeof ASYNC_QUEUE_NAMES];

export const ASYNC_JOB_NAMES = {
  probePing: "infrastructure.probe.ping",
  competitionSearchSync: "competition.search.sync",
  resultPublished: "result.published",
  registrationConfirmed: "registration.confirmed",
  registrationCancelled: "registration.cancelled",
  submissionReceived: "submission.received",
  competitionEdited: "competition.edited",
  competitionEventStartMoved: "competition.event_start_moved",
  competitionCancelled: "competition.cancelled",
  competitionCategoryCancelled: "competition.category_cancelled",
  institutionInvitationDispatch: "institution.invitation.dispatch",
  teamInvitationDispatch: "team.invitation.dispatch",
  recruiterVerificationRejected: "recruiter.verification.rejected",
  recruiterVerificationApproved: "recruiter.verification.approved",
  registrationDocumentRequested: "registration.document.requested",
  registrationDocumentReviewed: "registration.document.reviewed",
  registrationDocumentsRequested: "registration.documents_requested",
  retentionPurge: "retention.purge",
  paymentExpirySweep: "payment.expiry.sweep",
  emailEgressProbe: "email.egress.probe",
  paymentProofSubmitted: "payment.proof.submitted",
  paymentOutcome: "payment.outcome",
  paymentPayerBarred: "payment.payer.barred",
  teamCloseCheck: "team.close.check",
  teamJoinReminder: "team.join.reminder",
  teamCancelledBelowMinimum: "team.cancelled.below_minimum",
  hostTrustRemoved: "host.trust.removed",
  nameProofSweep: "name.proof.sweep",
  institutionTickNotice: "institution.tick.notice",
  competitionFreezeNotice: "competition.freeze.notice",
  participantRemoved: "participant.removed",
  participantRemovalUndone: "participant.removal_undone",
  teamCaptainChanged: "team.captain_changed",
  teamCaptainOfferReceived: "team.captain_offer_received",
  teamCaptainOfferAnswered: "team.captain_offer_answered",
  repostNotice: "repost.notice",
  savedListingReminderSweep: "saved.listing.reminder.sweep",
  savedListingReminder: "saved.listing.reminder",
  organizerActivity: "organizer.activity",
  pendingNoticeSweep: "pending.notice.sweep",
  registrantReminderSweep: "registrant.reminder.sweep",
  registrantReminder: "registrant.reminder",
  feeRuleChangeFanout: "fee.rule.change.fanout",
  feeRuleChangeNotice: "fee.rule.change.notice",
  instagramWorkerRun: "instagram.worker.run",
} as const;

export type AsyncJobName = (typeof ASYNC_JOB_NAMES)[keyof typeof ASYNC_JOB_NAMES];

export type AsyncProbeJobPayload = {
  probeId: string;
  requestedAt: string;
  triggeredBy: "script";
};

export type CompetitionSearchSyncPayload = {
  competitionId: string;
  action: "upsert" | "remove";
};

// Notification trigger for published results.
export type ResultPublishedPayload = {
  registrationId: string;
  competitionId: string;
  teamId?: string;
};

// Transactional notification payloads.
// Workers do DB lookups for recipient email and competition title at dispatch time.
export type RegistrationConfirmedPayload = {
  registrationId: string;
  studentId: string;
  competitionId: string;
  registrationType: "individual" | "team";
};

export type RegistrationCancelledPayload = {
  registrationId: string;
  studentId: string;
  competitionId: string;
  registrationType: "individual" | "team";
};

// One job per recipient: an individual entry notifies the uploader, a team entry notifies every
// active member. `version` is part of the idempotency key so each upload or replace notifies again.
export type SubmissionReceivedPayload = {
  submissionId: string;
  registrationId: string;
  competitionId: string;
  uploaderUserId: string;
  recipientUserId: string;
  version: number;
  fileName: string;
};

// One cabang's batch of edits. The worker reads the non-cancelled registrations of that cabang at
// job-run time and writes one in-app notification row + one email per recipient (DEC-0076).
// `epoch` is the time of the batch's last edit in epoch milliseconds: it keys the job (DEC-0081)
// and bounds the duplicate check of a repeated run. `changedFields` carries the notify-bucket
// field names so the worker can summarise the change category without leaking old/new values.
export type CompetitionEditedPayload = {
  competitionId: string;
  categoryId: string;
  changedFields: string[];
  epoch: number;
};

export type OrganizerActivityPayload = {
  categoryId: string;
  activityKind: OrganizerActivityKind;
  count: number;
  epoch: number;
};

// A timer fires this one. The payload carries the fire time only for log correlation.
export type PendingNoticeSweepPayload = {
  scheduledFor: string;
};

export type CompetitionEventStartMovedPayload = {
  competitionId: string;
  newEventStartAtIso: string;
};

export type CompetitionCancelledPayload = {
  competitionId: string;
  epoch: number;
};

// The notice of a cancelled cabang. Its recipients are read at run time from the rows the cancel
// wrote at epoch.
export type CompetitionCategoryCancelledPayload = {
  competitionId: string;
  categoryId: string;
  epoch: number;
};

// Queued dual-channel invite send. The worker derives the email variant from the
// invitation's CURRENT status (pending → "you have an invite, open your inbox"; pending_claim →
// "create an account to accept", linking /auth/login?invite=<rawToken>). The raw token is carried
// here because only its SHA-256 hash is persisted; it grants no acceptance (acceptance is in-app,
// session-id matched) — its sole use is the claim-signup link's invited-email prefill.
export type InstitutionInvitationDispatchPayload = {
  invitationId: string;
  rawToken: string;
};

export type TeamInvitationDispatchPayload = {
  invitationId: string;
  rawToken: string;
};

// Recruiter trust verification rejected, or a host check turned down. The reason and the reopen
// choice are carried on the payload rather than re-read at job-run time: the row may change before
// the job runs. `epoch` is the decision timestamp folded into the idempotency key (DEC-0081) so each
// distinct decision on the same row produces its own notification.
export type RecruiterVerificationRejectedPayload = {
  submissionId: string;
  userId: string;
  rejectionReason: string;
  resubmissionAllowed: boolean;
  // Present for a staff turn-down of a host check: the guideline item the draft did not meet.
  guidelineItem?: string;
  epoch: number;
};

// Account-level approval to publish, from the staff raise, a review or a host check approval. A host
// check approval names its competition, which the job reads when it runs. epoch makes each enqueue
// unique.
export type RecruiterVerificationApprovedPayload = {
  userId: string;
  competitionId?: string;
  epoch: number;
};

// Staff removed a host's trust. The reason travels on the payload, as a turn-down's note does, so
// the notice says what staff wrote at the time. epoch makes each removal its own notice.
export type HostTrustRemovedPayload = {
  userId: string;
  reason: string;
  epoch: number;
};

// Staff froze a competition or lifted its freeze. One job per audience, because the organizer's
// notice carries the staff note and the participants' does not. Recipients are read when the job
// runs. epoch makes each freeze and each lift its own notice. The fraud kind goes to the organizer
// only, because participants get the cancelled notice, and it carries the titles the cascade froze.
// The suspension kind goes to the organizer only and carries no note and no guideline, because
// participants get the frozen notice.
export type CompetitionFreezeNoticeKind =
  | "frozen"
  | "frozen_with_suspension"
  | "lifted"
  | "cancelled_for_fraud";
export type CompetitionFreezeNoticeAudience = "organizer" | "participants";
export type CompetitionFreezeNoticePayload = {
  competitionId: string;
  kind: CompetitionFreezeNoticeKind;
  audience: CompetitionFreezeNoticeAudience;
  guidelineItem?: string;
  note?: string;
  dateCheckRequired?: boolean;
  frozenCompetitionTitles?: string[];
  epoch: number;
};

// Participant document verification. Both payloads carry their content rather than a pointer, for
// the same reason the recruiter rejection does: by the time the worker runs the request may have
// been answered, extended, or reopened, and re-reading the row would announce the wrong thing.
// `epoch` folds the event timestamp into the idempotency key so a re-request or a second verdict on
// the same request each notify (DEC-0081).
export type RegistrationDocumentRequestedPayload = {
  requestId: string;
  userId: string;
  competitionTitle: string;
  institutionName: string;
  title: string;
  instructions: string | null;
  dueAtIso: string;
  epoch: number;
};

// One notice for every document a registration row was asked for when it was created, so a
// participant gets a single message however long the host's list is.
export type RegistrationDocumentsRequestedPayload = {
  registrationId: string;
  userId: string;
  competitionTitle: string;
  institutionName: string;
  titles: string[];
  dueAtIso: string;
};

// A bukti transfer has arrived and needs a human to look at it. ORGANISER-ONLY (R13): the payer
// already knows they submitted it, and telling them again the moment they press the button is
// noise. Recipients are resolved at dispatch, not carried on the payload, so a staff member added
// between submission and delivery is still told.
export type PaymentProofSubmittedPayload = {
  paymentId: string;
  proofId: string;
  // WHICH attempt this is. A resubmission REUSES the proof row and bumps `resubmission_count`, so
  // the proof id alone is the same identity for every attempt and a second bukti transfer would be
  // swallowed as a replay of the first, leaving the organiser never told it arrived.
  attempt: number;
  competitionTitle: string;
  // Both slugs, so the email can link to the review queue itself. An organiser who administers
  // more than one institution cannot act on a link to `/institution`.
  institutionSlug: string;
  competitionSlug: string;
  institutionId: string;
  // The member who sent the proof, which for a team's payment need not be the payer.
  senderDisplayName: string;
  // What the payer owes, read when the notice was queued.
  owedAmount: number;
  // Carried only by a job queued before owedAmount existed, which then carries no owedAmount.
  grossAmount?: number;
  currency: string;
};

// A payer who may not send a new proof of transfer, whom only finance staff can release with a void.
// Recipients are read when the job runs.
export type PaymentPayerBarredPayload = {
  paymentId: string;
  proofId: string;
  attempt: number;
  competitionTitle: string;
  payerDisplayName: string;
  newDeadline: string;
  competitionFrozen: boolean;
};

// What became of the money (R13). A verdict goes to the members of the payment group who were
// active when it was given, because a team pays once and a verdict on that payment decides whether
// the team is still entered. An expiry goes to the members whose registrations this expiry
// cancelled. A verdict's recipients are carried on this payload (`recipientUserIds`); an expiry's
// are resolved at delivery.
//
// FOUR OUTCOMES, THREE DIFFERENT ACTORS, and the copy has to name the right one each time.
// `verified` and `rejected` are the organiser's decisions. `expired` has NO human behind it, only
// a deadline passing, which is why its copy says "secara otomatis" and denies the organiser.
// `voided` is LOMBAKITA's decision, not the organiser's: attributing an operator's action to the
// organiser sends the payer to argue with someone who did not take it.
export type PaymentOutcomePayload = {
  paymentId: string;
  registrationId: string;
  // Same reason as the submission payload: reject → resubmit → reject is two distinct verdicts on
  // one payment, and without the attempt the second one is deduplicated away.
  //
  // LOAD-BEARING for `verified` and `rejected`, INERT for `expired`. A payment expires once, so
  // that arm always carries whatever the live proof happens to hold (0 when none was ever filed).
  // Stated because the next reader sees a constant on the expiry path and concludes the field can
  // be dropped, which silently re-collapses the two verdict identities.
  attempt: number;
  competitionTitle: string;
  outcome: "verified" | "rejected" | "expired" | "voided";
  // Present only for `rejected`, and only when the organiser gave one.
  rejectionReason: string | null;
  // Present only for `rejected`: whether the candidate may send new evidence.
  resubmissionAllowed: boolean | null;
  // The deadline for a new proof as ISO text, filled for `rejected` and `voided`. Null when no
  // deadline was written, and the notice then names no next step. Absent on a job queued without
  // the field, whose notice names a next step without a time.
  newDeadline?: string | null;
  // Set for `rejected` and `voided` with a deadline. No proof can be sent while staff check the
  // competition.
  competitionFrozen?: boolean;
  // What the payer owes, read when the notice was queued.
  owedAmount: number;
  // Carried only by a job queued before owedAmount existed, which then carries no owedAmount.
  grossAmount?: number;
  currency: string;
  // The members the verdict is true for, read inside the verdict's own transaction. When the field
  // is absent the job resolves the whole payment group at delivery; `expired` never carries it. An
  // empty list is a recipient list and means nobody is told.
  recipientUserIds?: string[];
};

export type RegistrationDocumentReviewedPayload = {
  requestId: string;
  userId: string;
  competitionTitle: string;
  title: string;
  outcome: "accepted" | "rejected" | "revision_requested";
  reviewNote: string | null;
  // Present only when the rejection reopened the request for another attempt.
  dueAtIso: string | null;
  epoch: number;
};

// Not triggered by a request — it fires on a timer (see `retention-scheduler.ts`). Retention is
// time-based by nature: nothing a user does marks a competition's files as due, only the calendar
// passing its event date does. The payload carries the fire time purely so a run can be correlated
// in logs; the job reads the due list itself.
export type RetentionPurgePayload = {
  scheduledFor: string;
};

// No request triggers this one either — it fires on a timer (see `payment-expiry-scheduler.ts`). A
// payment deadline lapsing is a fact about the calendar, not an action anyone takes, and the
// candidate who needs telling is precisely the one not looking at the page, so it cannot be derived
// lazily at read time. The payload carries the fire time only for log correlation; the sweep reads
// the overdue list itself.
export type PaymentExpirySweepPayload = {
  scheduledFor: string;
};

// A scheduled job whose subject is the platform's own ability to send, not a row in the database.
// Nothing a user does can observe whether the worker can still reach the email provider: the next
// signal would otherwise be an organizer whose invitations vanish. It fires on a timer (see
// `email-egress-scheduler.ts`) and reads nothing; the payload carries the fire time only for log
// correlation.
export type EmailEgressProbePayload = {
  scheduledFor: string;
};

// No request triggers this one either. It fires on a timer (see `team-close-check-scheduler.ts`), and the
// payload carries the fire time only for log correlation. The check reads the due teams itself.
export type TeamCloseCheckPayload = {
  scheduledFor: string;
};

// The reminder's words are read at delivery. The payload carries the team and the close the check
// marked, as exact UTC text with microseconds, which delivery compares with the columns in SQL.
export type TeamJoinReminderPayload = {
  teamId: string;
  competitionId: string;
  markedClose: string;
};

// Carries the member count and the minimum that decided the cancellation, so an edit to the minimum
// after the close cannot change what the member is told.
export type TeamCancelledBelowMinimumPayload = {
  registrationId: string;
  studentId: string;
  competitionId: string;
  teamId: string;
  memberCount: number;
  minTeamSize: number;
};

// The removal's words are read at delivery from the removal row, so the host's reason reaches the
// participant exactly as it was logged. The payment sentence is decided inside the removal's
// transaction, where the rows of the payment are read as the removal left them.
export type ParticipantRemovedPayload = {
  removalId: string;
  includePaymentSentence: boolean;
};

export type ParticipantRemovalUndonePayload = {
  removalId: string;
};

export type RepostNoticeKind =
  | "poster_taken_down"
  | "poster_takedown_final"
  | "poster_claimed"
  | "claimant_approved_move"
  | "claimant_approved_take_down"
  | "claimant_refused"
  | "claimant_disputed"
  | "claimant_overturned";

// One notice of a takedown or a claim of a repost, to one recipient. The title and the reason are
// read when the job runs, and note is the staff note of a refusal and nothing else. epoch makes each
// decision its own notice.
export type RepostNoticePayload = {
  recipientUserId: string;
  competitionId: string;
  kind: RepostNoticeKind;
  epoch: number;
  note?: string;
};

// No request triggers this one either. It fires on a timer (see `saved-listing-reminder-scheduler.ts`),
// and the payload carries the fire time only for log correlation. The sweep reads the due reminders itself.
export type SavedListingReminderSweepPayload = {
  scheduledFor: string;
};

// No request triggers this one either. It fires on a timer (see `instagram-worker-scheduler.ts`), and
// the payload carries the fire time only for log correlation. The run reads the promo accounts itself.
export type InstagramWorkerRunPayload = {
  scheduledFor: string;
};

export type SavedListingDeadlineKind = "registration_close" | "submission_deadline";
export type OrganizerActivityKind = "registration" | "document" | "submission";
export type SavedListingReminderKind = "three_days" | "one_day";

// One reminder to one account about one close. The title, the slugs and the cabang are read when the
// job runs. closeAt is the close the reminder was claimed for, as an ISO string.
export type SavedListingReminderPayload = {
  userId: string;
  competitionId: string;
  deadlineKind: SavedListingDeadlineKind;
  reminderKind: SavedListingReminderKind;
  closeAt: string;
};

export type RegistrantReminderKind =
  | "submission_three_days"
  | "submission_one_day"
  | "event_start_one_day";

// No request triggers this one either. It fires on a timer (see `registrant-reminder-scheduler.ts`),
// and the payload carries the fire time only for log correlation. The sweep reads the due reminders itself.
export type RegistrantReminderSweepPayload = {
  scheduledFor: string;
};

// One reminder to one registrant of one cabang. The titles, the slugs and the cabang are read when the
// job runs. dueFor is the deadline the reminder was claimed for, as an ISO string, and epoch is the
// claim time in epoch milliseconds, which bounds the duplicate check of the inbox row.
export type RegistrantReminderPayload = {
  userId: string;
  categoryId: string;
  reminderKind: RegistrantReminderKind;
  dueFor: string;
  epoch: number;
};

// One job per recipient of a captain hand-over: the new captain and every other active member.
export type TeamCaptainChangedPayload = {
  changeId: string;
  teamId: string;
  recipientUserId: string;
  newCaptainUserId: string;
};

// One job to the member a captain offered the role to.
export type TeamCaptainOfferReceivedPayload = {
  offerId: string;
};

export type TeamCaptainOfferAnswer = "accepted" | "declined" | "lapsed";

// One job to the captain who made the offer, when the member answers or the offer lapses.
export type TeamCaptainOfferAnsweredPayload = {
  offerId: string;
  answer: TeamCaptainOfferAnswer;
};

// No request triggers this one either. It fires on a timer (see `name-proof-scheduler.ts`), and the
// payload carries the fire time only for log correlation. The sweep reads the due proofs itself.
export type NameProofSweepPayload = {
  scheduledFor: string;
};

export type InstitutionTickNoticeKind =
  | "tick_granted"
  | "tick_request_turned_down"
  | "tick_revoked"
  | "tick_removed_name_proof"
  | "name_checked"
  | "name_proof_requested"
  | "name_proof_reminder"
  | "renamed_by_staff";

// One notice reaches every active owner of the workspace. reason is the staff note of a turn-down or
// the reason of a revocation, a proof request or a staff rename. dueAt is present on the three proof
// kinds, as the exact UTC text with microseconds of name_proof_due_at, which the reminder compares
// with the column in SQL. epoch makes each staff decision its own notice. inboxWritten is set by the
// job once its inbox rows are written, so a retry after a failed email writes none again.
export type InstitutionTickNoticePayload = {
  institutionId: string;
  kind: InstitutionTickNoticeKind;
  reason?: string;
  dueAt?: string;
  epoch: number;
  inboxWritten?: true;
};

// Finds the institutions a saved fee rule asks and queues one notice for each. It carries the rule
// only, because the institutions are read when the job runs.
export type FeeRuleChangeFanoutPayload = {
  feeRuleId: string;
};

export type FeeRuleChangeNoticeKind = "scheduled" | "cancelled";

// One notice of a fee rule change, to the owners and staff of one institution. inboxWritten is set
// by the job once its inbox rows are written, so a retry after a failed email writes none again.
export type FeeRuleChangeNoticePayload = {
  feeRuleId: string;
  institutionId: string;
  kind: FeeRuleChangeNoticeKind;
  inboxWritten?: true;
};

export type AsyncJobPayloadByName = {
  [ASYNC_JOB_NAMES.probePing]: AsyncProbeJobPayload;
  [ASYNC_JOB_NAMES.competitionSearchSync]: CompetitionSearchSyncPayload;
  [ASYNC_JOB_NAMES.resultPublished]: ResultPublishedPayload;
  [ASYNC_JOB_NAMES.registrationConfirmed]: RegistrationConfirmedPayload;
  [ASYNC_JOB_NAMES.registrationCancelled]: RegistrationCancelledPayload;
  [ASYNC_JOB_NAMES.submissionReceived]: SubmissionReceivedPayload;
  [ASYNC_JOB_NAMES.competitionEdited]: CompetitionEditedPayload;
  [ASYNC_JOB_NAMES.competitionEventStartMoved]: CompetitionEventStartMovedPayload;
  [ASYNC_JOB_NAMES.competitionCancelled]: CompetitionCancelledPayload;
  [ASYNC_JOB_NAMES.competitionCategoryCancelled]: CompetitionCategoryCancelledPayload;
  [ASYNC_JOB_NAMES.institutionInvitationDispatch]: InstitutionInvitationDispatchPayload;
  [ASYNC_JOB_NAMES.teamInvitationDispatch]: TeamInvitationDispatchPayload;
  [ASYNC_JOB_NAMES.recruiterVerificationRejected]: RecruiterVerificationRejectedPayload;
  [ASYNC_JOB_NAMES.recruiterVerificationApproved]: RecruiterVerificationApprovedPayload;
  [ASYNC_JOB_NAMES.registrationDocumentRequested]: RegistrationDocumentRequestedPayload;
  [ASYNC_JOB_NAMES.registrationDocumentReviewed]: RegistrationDocumentReviewedPayload;
  [ASYNC_JOB_NAMES.registrationDocumentsRequested]: RegistrationDocumentsRequestedPayload;
  [ASYNC_JOB_NAMES.retentionPurge]: RetentionPurgePayload;
  [ASYNC_JOB_NAMES.paymentExpirySweep]: PaymentExpirySweepPayload;
  [ASYNC_JOB_NAMES.emailEgressProbe]: EmailEgressProbePayload;
  [ASYNC_JOB_NAMES.paymentProofSubmitted]: PaymentProofSubmittedPayload;
  [ASYNC_JOB_NAMES.paymentOutcome]: PaymentOutcomePayload;
  [ASYNC_JOB_NAMES.paymentPayerBarred]: PaymentPayerBarredPayload;
  [ASYNC_JOB_NAMES.teamCloseCheck]: TeamCloseCheckPayload;
  [ASYNC_JOB_NAMES.teamJoinReminder]: TeamJoinReminderPayload;
  [ASYNC_JOB_NAMES.teamCancelledBelowMinimum]: TeamCancelledBelowMinimumPayload;
  [ASYNC_JOB_NAMES.hostTrustRemoved]: HostTrustRemovedPayload;
  [ASYNC_JOB_NAMES.nameProofSweep]: NameProofSweepPayload;
  [ASYNC_JOB_NAMES.institutionTickNotice]: InstitutionTickNoticePayload;
  [ASYNC_JOB_NAMES.competitionFreezeNotice]: CompetitionFreezeNoticePayload;
  [ASYNC_JOB_NAMES.participantRemoved]: ParticipantRemovedPayload;
  [ASYNC_JOB_NAMES.participantRemovalUndone]: ParticipantRemovalUndonePayload;
  [ASYNC_JOB_NAMES.teamCaptainChanged]: TeamCaptainChangedPayload;
  [ASYNC_JOB_NAMES.teamCaptainOfferReceived]: TeamCaptainOfferReceivedPayload;
  [ASYNC_JOB_NAMES.teamCaptainOfferAnswered]: TeamCaptainOfferAnsweredPayload;
  [ASYNC_JOB_NAMES.repostNotice]: RepostNoticePayload;
  [ASYNC_JOB_NAMES.savedListingReminderSweep]: SavedListingReminderSweepPayload;
  [ASYNC_JOB_NAMES.savedListingReminder]: SavedListingReminderPayload;
  [ASYNC_JOB_NAMES.organizerActivity]: OrganizerActivityPayload;
  [ASYNC_JOB_NAMES.pendingNoticeSweep]: PendingNoticeSweepPayload;
  [ASYNC_JOB_NAMES.registrantReminderSweep]: RegistrantReminderSweepPayload;
  [ASYNC_JOB_NAMES.registrantReminder]: RegistrantReminderPayload;
  [ASYNC_JOB_NAMES.feeRuleChangeFanout]: FeeRuleChangeFanoutPayload;
  [ASYNC_JOB_NAMES.feeRuleChangeNotice]: FeeRuleChangeNoticePayload;
  [ASYNC_JOB_NAMES.instagramWorkerRun]: InstagramWorkerRunPayload;
};

export const ASYNC_JOB_QUEUE_BY_NAME = {
  [ASYNC_JOB_NAMES.probePing]: ASYNC_QUEUE_NAMES.infrastructure,
  [ASYNC_JOB_NAMES.competitionSearchSync]: ASYNC_QUEUE_NAMES.competition,
  [ASYNC_JOB_NAMES.resultPublished]: ASYNC_QUEUE_NAMES.results,
  [ASYNC_JOB_NAMES.registrationConfirmed]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.registrationCancelled]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.submissionReceived]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.competitionEdited]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.competitionEventStartMoved]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.competitionCancelled]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.competitionCategoryCancelled]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.institutionInvitationDispatch]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.teamInvitationDispatch]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.recruiterVerificationRejected]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.recruiterVerificationApproved]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.registrationDocumentRequested]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.registrationDocumentReviewed]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.registrationDocumentsRequested]: ASYNC_QUEUE_NAMES.notifications,
  // Platform maintenance, not a participant-facing event — so it sits on `infrastructure`, away
  // from the notification queue whose backlog matters to users.
  [ASYNC_JOB_NAMES.retentionPurge]: ASYNC_QUEUE_NAMES.infrastructure,
  // Platform maintenance on the same reasoning as the retention sweep: the sweep itself is not
  // participant-facing, so it stays off the notification queue whose backlog users feel. The
  // notifications it causes are enqueued separately, as ordinary participant events.
  [ASYNC_JOB_NAMES.paymentExpirySweep]: ASYNC_QUEUE_NAMES.infrastructure,
  // Platform maintenance on the same reasoning again: the probe's subject is the worker's own
  // egress, which no participant sees, so it stays off the notification queue.
  [ASYNC_JOB_NAMES.emailEgressProbe]: ASYNC_QUEUE_NAMES.infrastructure,
  // Participant-facing, so both sit on the notifications queue, including the one the expiry
  // sweep causes, which is exactly what the note above means by "enqueued separately".
  [ASYNC_JOB_NAMES.paymentProofSubmitted]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.paymentOutcome]: ASYNC_QUEUE_NAMES.notifications,
  // Read by finance staff, who have little time to act, so it sits with the other notices.
  [ASYNC_JOB_NAMES.paymentPayerBarred]: ASYNC_QUEUE_NAMES.notifications,
  // Platform maintenance on the reasoning of the payment expiry sweep. The two notices it causes are
  // participant events, so they sit on the notifications queue.
  [ASYNC_JOB_NAMES.teamCloseCheck]: ASYNC_QUEUE_NAMES.infrastructure,
  [ASYNC_JOB_NAMES.teamJoinReminder]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.teamCancelledBelowMinimum]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.hostTrustRemoved]: ASYNC_QUEUE_NAMES.notifications,
  // Platform maintenance on the reasoning of the team close check. The notices it causes are
  // participant events, so they sit on the notifications queue.
  [ASYNC_JOB_NAMES.nameProofSweep]: ASYNC_QUEUE_NAMES.infrastructure,
  [ASYNC_JOB_NAMES.institutionTickNotice]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.competitionFreezeNotice]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.participantRemoved]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.participantRemovalUndone]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.teamCaptainChanged]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.teamCaptainOfferReceived]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.teamCaptainOfferAnswered]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.repostNotice]: ASYNC_QUEUE_NAMES.notifications,
  // Platform maintenance on the reasoning of the team close check. The notices it causes are
  // participant events, so they sit on the notifications queue.
  [ASYNC_JOB_NAMES.savedListingReminderSweep]: ASYNC_QUEUE_NAMES.infrastructure,
  [ASYNC_JOB_NAMES.savedListingReminder]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.organizerActivity]: ASYNC_QUEUE_NAMES.notifications,
  // Platform maintenance, like the other sweeps. The notices it causes are enqueued separately.
  [ASYNC_JOB_NAMES.pendingNoticeSweep]: ASYNC_QUEUE_NAMES.infrastructure,
  [ASYNC_JOB_NAMES.registrantReminderSweep]: ASYNC_QUEUE_NAMES.infrastructure,
  [ASYNC_JOB_NAMES.registrantReminder]: ASYNC_QUEUE_NAMES.notifications,
  // Both are fee rule notices to organisers: the fanout only queues the notices, which are
  // participant-facing, so both sit on the notifications queue.
  [ASYNC_JOB_NAMES.feeRuleChangeFanout]: ASYNC_QUEUE_NAMES.notifications,
  [ASYNC_JOB_NAMES.feeRuleChangeNotice]: ASYNC_QUEUE_NAMES.notifications,
  // Platform maintenance, like the other sweeps: no participant waits on it, so it stays off the
  // notification queue.
  [ASYNC_JOB_NAMES.instagramWorkerRun]: ASYNC_QUEUE_NAMES.infrastructure,
} as const satisfies Record<AsyncJobName, AsyncQueueName>;
