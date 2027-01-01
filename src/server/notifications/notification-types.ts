// In-app notification type catalogue.
//
// These string values are persisted in `notifications.type` (free-text column, validated here at
// the application layer rather than via a DB enum so new participant-facing event types can ship
// without a destructive enum migration). They use snake_case and are distinct from the BullMQ job
// names in `@/server/async/contracts` (which use dot.case, e.g. `registration.confirmed`): the job
// name identifies the queue message, this type identifies the stored inbox row.
//
// Pure constants/types only — no server-only or DB imports — so it is safe to import from the
// inbox render layer as well as the worker dual-write path.

export const NOTIFICATION_TYPES = {
  registrationConfirmed: "registration_confirmed",
  registrationCancelled: "registration_cancelled",
  submissionReceived: "submission_received",
  resultPublished: "result_published",
  competitionEdited: "competition_edited",
  competitionEventStartMoved: "competition_event_start_moved",
  competitionCancelled: "competition_cancelled",
  competitionCategoryCancelled: "competition_category_cancelled",
  recruiterVerificationRejected: "recruiter_verification_rejected",
  recruiterVerificationApproved: "recruiter_verification_approved",
  registrationDocumentRequested: "registration_document_requested",
  registrationDocumentsRequested: "registration_documents_requested",
  registrationDocumentReviewed: "registration_document_reviewed",
  paymentProofSubmitted: "payment_proof_submitted",
  paymentOutcome: "payment_outcome",
  payerBarred: "payer_barred",
  teamJoinReminder: "team_join_reminder",
  teamCancelledBelowMinimum: "team_cancelled_below_minimum",
  hostTrustRemoved: "host_trust_removed",
  institutionTickNotice: "institution_tick_notice",
  competitionFreezeNotice: "competition_freeze_notice",
  participantRemoved: "participant_removed",
  participantRemovalUndone: "participant_removal_undone",
  teamCaptainChanged: "team_captain_changed",
  teamCaptainOfferReceived: "team_captain_offer_received",
  teamCaptainOfferAnswered: "team_captain_offer_answered",
  repostNotice: "repost_notice",
  savedListingReminder: "saved_listing_reminder",
  organizerActivity: "organizer_activity",
  registrantReminder: "registrant_reminder",
  feeRuleChangeNotice: "fee_rule_change_notice",
} as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES];

// The notice types whose inbox row points at the recipient's registration, so its dashboard row shows news (DEC-0346, DEC-0358).
export type RegistrationLinkedNotificationType =
  | typeof NOTIFICATION_TYPES.resultPublished
  | typeof NOTIFICATION_TYPES.registrationDocumentRequested
  | typeof NOTIFICATION_TYPES.registrationDocumentsRequested
  | typeof NOTIFICATION_TYPES.registrationDocumentReviewed
  | typeof NOTIFICATION_TYPES.paymentOutcome
  | typeof NOTIFICATION_TYPES.participantRemoved
  | typeof NOTIFICATION_TYPES.competitionCancelled
  | typeof NOTIFICATION_TYPES.competitionEventStartMoved
  | typeof NOTIFICATION_TYPES.participantRemovalUndone;

export const NOTIFICATION_TYPE_VALUES = Object.values(NOTIFICATION_TYPES) as NotificationType[];

export const isNotificationType = (value: string): value is NotificationType => {
  return (NOTIFICATION_TYPE_VALUES as string[]).includes(value);
};
