import { NextResponse } from "next/server";
import type { InstitutionVerificationStatus } from "@/server/db/schema";

export type VerificationTransition = {
  from: InstitutionVerificationStatus;
  to: InstitutionVerificationStatus;
};

type VerificationErrorCode =
  | "verification_invalid_transition"
  // The transition was legal when it was read, but another actor moved the institution before this
  // one committed. Distinct from an invalid transition: the request was well-formed and the caller
  // should re-read and decide again, not correct their input.
  | "verification_transition_conflict"
  | "verification_not_found"
  | "verification_reason_required"
  | "verification_invalid_payload"
  // Shares its string with the SubmissionError of the same name: both mean "this institution
  // has no document verification to act on" and a client can branch on the one code.
  | "institution_verification_not_applicable"
  | "institution_tick_owner_trust_removed"
  | "institution_suspended"
  | "institution_already_verified"
  | "institution_tick_path_a_closed"
  | "institution_tick_live_paid_competition"
  | "institution_tick_no_organization_email"
  | "institution_tick_no_website"
  | "institution_tick_domain_mismatch"
  | "institution_tick_instagram_invalid"
  | "institution_tick_removal_unconfirmed"
  | "institution_tick_request_waiting"
  | "institution_name_check_not_applicable"
  | "institution_name_check_reason_required"
  | "institution_name_proof_running"
  | "institution_name_check_reason_invalid"
  | "house_workspace_locked";

export class VerificationError extends Error {
  constructor(
    public readonly code: VerificationErrorCode,
    public readonly status: 404 | 409 | 422 | 400 | 403,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

// The platform's own listings workspace is never ticked, renamed, re-slugged or name-checked by
// staff. Suspending it stays allowed.
export const assertInstitutionIsNotHouseWorkspace = (institution: {
  isHouseWorkspace: boolean;
}): void => {
  if (institution.isHouseWorkspace) {
    throw new VerificationError(
      "house_workspace_locked",
      409,
      "The platform's own listings workspace cannot be changed this way",
    );
  }
};

// The error envelope of a refusal. details is sent only when the refusal carries it, as the closure
// refusals carry their cause.
export const toVerificationErrorResponse = (error: VerificationError): NextResponse =>
  NextResponse.json(
    { error: { code: error.code, message: error.message, details: error.details } },
    { status: error.status },
  );

// Every status change an institution's verification may legally make, whichever path requests it —
// the platform_ops admin table (`verifyInstitution`) or the approval of a document submission
// (`reviewVerificationSubmission`). Any combination not listed here is a 409 Conflict.
//
// This set describes what is LEGAL, not what ops is offered. The staff directory of institutions
// (app/admin/institutions/page.tsx) offers two of these moves, the direct tick and its removal,
// and the Centang queue offers the rest through its requests.
//
// No status is terminal. A verified institution can have its verification revoked (with a mandatory
// reason — see parseVerifyInput), and a rejected one can be re-opened or approved on a fresh
// submission. The audit trail is what distinguishes the two kinds of rejection: verified->rejected
// is a revocation, under_review->rejected is a denial.
//
// verified->pending_verification is deliberately absent. It is the automatic removal of a tick
// after a website change or an owner rename, and only removeTickAutomatically writes it, so no
// staff request can ask for it.
const ALLOWED_TRANSITIONS: ReadonlySet<string> = new Set([
  "pending_verification->under_review",
  "pending_verification->rejected",
  "pending_verification->verified",
  "under_review->verified",
  "under_review->rejected",
  "rejected->under_review",
  "rejected->verified",
  "verified->rejected",
]);

const transitionKey = (
  from: InstitutionVerificationStatus,
  to: InstitutionVerificationStatus,
): string => `${from}->${to}`;

export const assertValidTransition = (
  from: InstitutionVerificationStatus,
  to: InstitutionVerificationStatus,
): void => {
  if (!ALLOWED_TRANSITIONS.has(transitionKey(from, to))) {
    throw new VerificationError(
      "verification_invalid_transition",
      409,
      `Cannot transition from '${from}' to '${to}'`,
    );
  }
};

export const VERIFICATION_STATUS_VALUES: readonly InstitutionVerificationStatus[] = [
  "pending_verification",
  "under_review",
  "verified",
  "rejected",
];

export const isVerificationStatus = (value: string): value is InstitutionVerificationStatus =>
  (VERIFICATION_STATUS_VALUES as readonly string[]).includes(value);

export type VerifyInput = {
  targetStatus: InstitutionVerificationStatus;
  reason?: string;
};

export const parseVerifyInput = (body: unknown): VerifyInput => {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new VerificationError(
      "verification_invalid_payload",
      400,
      "Request body must be a JSON object",
    );
  }

  const raw = body as Record<string, unknown>;
  const targetStatus = raw.targetStatus;

  if (typeof targetStatus !== "string" || !isVerificationStatus(targetStatus)) {
    throw new VerificationError(
      "verification_invalid_payload",
      400,
      `targetStatus must be one of: ${VERIFICATION_STATUS_VALUES.join(", ")}`,
    );
  }

  // Both moves decide a tick without a request, so each carries the reason the audit row keeps.
  if (targetStatus === "rejected" || targetStatus === "verified") {
    if (!raw.reason || typeof raw.reason !== "string" || raw.reason.trim().length === 0) {
      throw new VerificationError(
        "verification_reason_required",
        422,
        "reason is required when giving or removing a tick",
      );
    }
    return { targetStatus, reason: raw.reason.trim() };
  }

  return { targetStatus };
};

// Absent means false. The only value that may be sent is the boolean true, so a client cannot
// confirm a tick removal with a value that merely looks truthy.
export const parseAcknowledgeTickRemoval = (value: unknown): boolean => {
  if (value === undefined) return false;
  if (value !== true) {
    throw new VerificationError(
      "verification_invalid_payload",
      400,
      "acknowledgeTickRemoval must be true when it is sent",
    );
  }
  return true;
};

const SOCIAL_PROFILE_HOSTS: ReadonlySet<string> = new Set([
  "instagram.com",
  "tiktok.com",
  "x.com",
  "twitter.com",
  "facebook.com",
  "linkedin.com",
  "youtube.com",
  "threads.net",
  "threads.com",
]);
const SOCIAL_HOST_PREFIX_PATTERN = /^(www\.|m\.)/;
const FACEBOOK_PROFILE_ID_PATH = "/profile.php";

const instagramInvalid = (): VerificationError =>
  new VerificationError(
    "institution_tick_instagram_invalid",
    400,
    "instagramUrl must be the link of a social media profile",
  );

const keepsFacebookProfileId = (host: string, path: string): boolean =>
  host === "facebook.com" && path === FACEBOOK_PROFILE_ID_PATH;

export const normalizeInstagramProfileUrl = (value: unknown): string => {
  if (typeof value !== "string") throw instagramInvalid();

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw instagramInvalid();
  }

  const host = url.hostname.replace(SOCIAL_HOST_PREFIX_PATTERN, "");
  const hasCredentialsOrPort = url.username !== "" || url.password !== "" || url.port !== "";
  if (url.protocol !== "https:" || hasCredentialsOrPort || !SOCIAL_PROFILE_HOSTS.has(host)) {
    throw instagramInvalid();
  }

  const path = url.pathname.replace(/\/+$/, "");
  if (path === "") throw instagramInvalid();

  const profileId = url.searchParams.get("id");
  const query =
    keepsFacebookProfileId(host, path) && profileId !== null
      ? `?id=${encodeURIComponent(profileId)}`
      : "";

  return `https://${host}${path}${query}`;
};

export type VerificationSubmitBody =
  | { path: "documents"; documents: unknown }
  | { path: "instagram"; instagramUrl: string };

const invalidSubmitPayload = (message: string): VerificationError =>
  new VerificationError("verification_invalid_payload", 400, message);

export const parseVerificationSubmitBody = (body: unknown): VerificationSubmitBody => {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw invalidSubmitPayload("Request body must be a JSON object");
  }

  const raw = body as Record<string, unknown>;
  const path = raw.path === undefined ? "documents" : raw.path;

  if (path === "instagram") {
    return { path, instagramUrl: normalizeInstagramProfileUrl(raw.instagramUrl) };
  }

  if (path !== "documents") {
    throw invalidSubmitPayload("path must be one of: instagram, documents");
  }

  if (raw.instagramUrl !== undefined) {
    throw invalidSubmitPayload("instagramUrl is allowed only on an instagram request");
  }

  return { path, documents: raw.documents };
};
