import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/registration-open-things");

// The state of each thing that one registration can still have open: the submission, an asked
// document and the payment. A state says whether the person can act now, a progress says how far
// the thing is.

import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";
import type { PaymentDerivedStatus } from "@/lib/finance/payment-state";
import { isOpenRequestStatus } from "@/lib/registration-documents/request-status";
import type { RegistrationDocumentRequestStatus } from "@/server/db/schema";

export const SUBMISSION_STATES = ["open", "not_open_yet", "closed", "paused"] as const;
export const ASKED_THING_STATES = ["open", "closed", "paused"] as const;

export const DOCUMENT_PROGRESS = [
  "waiting_for_file",
  "sent",
  "approved",
  "rejected",
  "cancelled",
] as const;

export const PAYMENT_PROGRESS = [
  "paid",
  "expired",
  "refunded",
  "no_proof_sent",
  "proof_waiting_for_check",
  "proof_rejected",
  "new_proof_needed",
] as const;

export type SubmissionState = (typeof SUBMISSION_STATES)[number];
type AskedThingState = (typeof ASKED_THING_STATES)[number];
type DocumentProgress = (typeof DOCUMENT_PROGRESS)[number];
type PaymentProgress = (typeof PAYMENT_PROGRESS)[number];

export const submissionStateOf = (
  submission: {
    competitionUnderReview: boolean;
    isCancelled: boolean;
    eventStartAt: Date | null;
    submissionClosesAt: Date | null;
    windowOpen: boolean;
  },
  now: Date,
): SubmissionState => {
  const { competitionUnderReview, isCancelled, eventStartAt, submissionClosesAt, windowOpen } =
    submission;
  const isPastLastDate =
    submissionClosesAt !== null && now.getTime() > submissionClosesAt.getTime();
  if (isCancelled || isPastLastDate) return "closed";
  if (competitionUnderReview) return "paused";
  if (eventStartAt !== null && now.getTime() < eventStartAt.getTime()) return "not_open_yet";
  return windowOpen ? "open" : "closed";
};

const DOCUMENT_PROGRESS_OF_STATUS: Record<RegistrationDocumentRequestStatus, DocumentProgress> = {
  requested: "waiting_for_file",
  submitted: "sent",
  accepted: "approved",
  rejected: "rejected",
  cancelled: "cancelled",
};

// A due date that has passed does not close a request, so no date is read here.
export const documentStandingOf = (document: {
  status: RegistrationDocumentRequestStatus;
  competitionUnderReview: boolean;
  isCancelled: boolean;
  uploadsClosedAtStart: boolean;
}): { state: AskedThingState; progress: DocumentProgress } => {
  const { status, competitionUnderReview, isCancelled, uploadsClosedAtStart } = document;
  const progress = DOCUMENT_PROGRESS_OF_STATUS[status];
  if (isCancelled || !isOpenRequestStatus(status) || uploadsClosedAtStart) {
    return { state: "closed", progress };
  }
  return { state: competitionUnderReview ? "paused" : "open", progress };
};

// A verification writes the success of the payment with it, so a verified proof is a paid one.
const PAYMENT_PROGRESS_OF_PROOF: Record<ManualPaymentProofStatus, PaymentProgress> = {
  pending_review: "proof_waiting_for_check",
  verified: "paid",
  rejected: "proof_rejected",
  voided: "new_proof_needed",
};

// Nothing more is asked of a payment in one of these, so a review of the lomba holds nothing back.
const SETTLED_PAYMENT_STATUSES: readonly PaymentDerivedStatus[] = [
  "succeeded",
  "expired",
  "refunded",
];

const paymentProgressOf = (
  status: PaymentDerivedStatus,
  proofStatus: ManualPaymentProofStatus | null,
): PaymentProgress => {
  if (status === "succeeded") return "paid";
  if (status === "expired") return "expired";
  if (status === "refunded") return "refunded";
  if (proofStatus === null) return "no_proof_sent";
  return PAYMENT_PROGRESS_OF_PROOF[proofStatus];
};

export const paymentStandingOf = (payment: {
  status: PaymentDerivedStatus;
  proofStatus: ManualPaymentProofStatus | null;
  resubmissionAllowed: boolean;
  isCancelled: boolean;
  competitionUnderReview: boolean;
  canSubmitProof: boolean;
  canResubmitProof: boolean;
}): { state: AskedThingState; progress: PaymentProgress } => {
  const { status, proofStatus, isCancelled, competitionUnderReview } = payment;
  const progress = paymentProgressOf(status, proofStatus);
  // A void reopens a proof whatever the organizer barred, so only a rejection can be final.
  const isResendBarred = proofStatus === "rejected" && !payment.resubmissionAllowed;
  if (isCancelled || isResendBarred || SETTLED_PAYMENT_STATUSES.includes(status)) {
    return { state: "closed", progress };
  }
  if (competitionUnderReview) return { state: "paused", progress };
  const takesAProof = payment.canSubmitProof || payment.canResubmitProof;
  return { state: takesAProof ? "open" : "closed", progress };
};
