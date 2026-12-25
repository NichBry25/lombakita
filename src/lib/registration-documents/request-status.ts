// Display state for a participant document request.
//
// Client-safe: the only imports are types, which are erased at compile time, and pure constant
// modules, so this module is importable from both the organizer console and the candidate dashboard
// without pulling the database layer into a client bundle.
//
// `unfulfilled` exists only here. It is never stored: a request whose deadline has passed with
// nothing uploaded is still `requested` in the database, and the lapsed state is computed against
// the clock at read time. Storing it would need a scheduled job to keep the column honest, and the
// column would be wrong for exactly as long as that job was late.

import type { RegistrationDocumentRequestStatus } from "@/server/db/schema";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { DOCUMENT_REQUEST_WORDS } from "@/lib/language/words/document-request-words";
import { DEADLINE_URGENT_WITHIN_MS, type StatusBadgeTone } from "@/lib/ui/status-badge-tone";

export type RegistrationDocumentDisplayStatus =
  | "requested"
  | "unfulfilled"
  | "submitted"
  | "accepted"
  | "rejected"
  | "cancelled";

export type RegistrationDocumentDisplayState = {
  status: RegistrationDocumentDisplayStatus;
  // The deadline has passed and nothing has been uploaded. The organizer acts on this; nothing
  // happens automatically.
  isOverdue: boolean;
  // Something was uploaded, but after the deadline. Still a valid response — a request never
  // blocks the candidate — so this is a note for the reviewer, not a rejection.
  isLate: boolean;
};

export const deriveRequestDisplayStatus = (
  request: {
    status: RegistrationDocumentRequestStatus;
    dueAt: Date;
    submittedAt: Date | null;
  },
  now: Date = new Date(),
): RegistrationDocumentDisplayState => {
  const isLate =
    request.submittedAt !== null && request.submittedAt.getTime() > request.dueAt.getTime();

  if (request.status === "requested") {
    const isOverdue = request.dueAt.getTime() < now.getTime();
    return { status: isOverdue ? "unfulfilled" : "requested", isOverdue, isLate: false };
  }

  return { status: request.status, isOverdue: false, isLate };
};

export const documentRequestStatusLabelsOf = (
  language: AppLanguage,
): Record<RegistrationDocumentDisplayStatus, string> =>
  wordsIn(DOCUMENT_REQUEST_WORDS, language).statuses;

// The organiser pages are written in Indonesian only, so they read the names of that side.
export const DOCUMENT_REQUEST_STATUS_LABELS = documentRequestStatusLabelsOf("id");

export type DocumentRequestReader = "candidate" | "organiser";

const ORGANISER_TONES: Record<RegistrationDocumentDisplayStatus, StatusBadgeTone> = {
  requested: "awaiting",
  unfulfilled: "closing",
  submitted: "open",
  accepted: "announced",
  rejected: "cancelled",
  cancelled: "cancelled",
};

// `requested` is missing here because the candidate's tone for it depends on the due date.
const CANDIDATE_TONES: Record<
  Exclude<RegistrationDocumentDisplayStatus, "requested">,
  StatusBadgeTone
> = {
  unfulfilled: "closing",
  submitted: "awaiting",
  accepted: "announced",
  rejected: "closing",
  cancelled: "cancelled",
};

// The tone of a request's status pill, one of the tones `.status-badge` styles
// (`status-badge-tone.test.ts` checks it against globals.css). The same status is the candidate's
// turn for one reader and a wait for the other, so the tone depends on who reads the pill.
//
// `dueAt` is null where the caller has no due date. Only the candidate's `requested` reads it, so
// the organiser's reading never needs one.
export const documentRequestTone = (input: {
  status: RegistrationDocumentDisplayStatus;
  reader: DocumentRequestReader;
  dueAt: Date | null;
  now: Date;
}): StatusBadgeTone => {
  const { status, reader, dueAt, now } = input;

  if (reader === "organiser") return ORGANISER_TONES[status];
  if (status !== "requested") return CANDIDATE_TONES[status];
  if (dueAt === null) return "open";
  const remainingMs = dueAt.getTime() - now.getTime();
  return remainingMs < DEADLINE_URGENT_WITHIN_MS ? "closing" : "open";
};

// The statuses each verdict may act on.
//
// `accept` requires an upload, because there is nothing to accept without one. `reject` does not:
// a request that was never answered and a document that was answered and judged insufficient are
// both legitimate grounds. An uploaded file is never an argument for accepting it — an institution
// running zero tolerance must be able to refuse a document that is present, on time and perfectly
// legible, so `submitted` means awaiting a verdict and never provisionally accepted.
export const allowedSourceStatesForVerdict = (
  verdict: "accept" | "reject",
): RegistrationDocumentRequestStatus[] =>
  verdict === "accept" ? ["submitted"] : ["submitted", "requested"];

// A request is open while it is awaiting an upload or awaiting a verdict. Open requests are the
// ones the partial unique index allows only one of per registration.
export const isOpenRequestStatus = (status: RegistrationDocumentRequestStatus): boolean =>
  status === "requested" || status === "submitted";

// The candidate may attach or remove files only while the request is open — to swap a photo that
// cannot be read, including after a rejection has reopened the request.
//
// Once a verdict lands the document is frozen, accepted or rejected alike: it is the evidence that
// verdict rests on, and a record the organizer accepted is worth nothing if the subject can remove
// it afterwards. Purging it is a platform-side retention concern, not something either party
// reaches into by hand.
export const candidateMayModifyFiles = (status: RegistrationDocumentRequestStatus): boolean =>
  isOpenRequestStatus(status);
