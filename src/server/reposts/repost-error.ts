import { NextResponse } from "next/server";
import type { RepostValueReason } from "@/lib/language/words/repost-value-words";

export type RepostErrorCode =
  | "repost_not_found"
  | "forbidden"
  | "repost_claimed"
  | "repost_institution_suspended"
  | "repost_invalid_value"
  | "repost_page_outdated"
  | "repost_publish_incomplete"
  | "repost_registration_closed"
  | "repost_link_exists"
  | "repost_link_removed"
  | "repost_cabang_link_required"
  | "repost_not_draft"
  | "repost_not_published"
  | "repost_already_taken_down"
  | "repost_storage_unavailable"
  | "repost_image_limit"
  | "repost_image_not_found"
  | "repost_incomplete"
  | "repost_email_not_confirmed"
  | "host_trust_removed"
  | "repost_post_as_refused"
  | "repost_field_locked"
  | "repost_takedown_contact_required"
  | "repost_takedown_contact_mismatch"
  | "repost_request_not_open"
  | "repost_contact_changed"
  | "repost_not_restorable"
  | "repost_not_taken_down"
  | "repost_not_hosted"
  | "repost_not_claimable"
  | "repost_claim_method_unavailable"
  | "repost_claim_email_mismatch"
  | "repost_claim_target_invalid"
  | "repost_claim_open_exists"
  | "repost_claim_not_open"
  | "repost_claim_document_limit"
  | "repost_claim_not_disputed"
  | "repost_claim_document_not_found"
  | "repost_claim_restore_first"
  | "repost_claim_takedown_final"
  | "repost_guidebook_file_not_found"
  | "repost_reading_unavailable"
  | "repost_reading_nothing_to_read"
  | "repost_reading_rate_limited"
  | "repost_reading_refused"
  | "repost_reading_cut_short"
  | "repost_reading_failed"
  | "repost_reading_timeout";

// Why a link that a taken down repost holds cannot be used again.
export type RepostLinkRemovalReason = "organizer_request" | "open_request" | "claimed" | "staff";

export type RepostErrorDetails = {
  fields?: string[];
  // The public address of the listing that already holds the link, when it is live.
  listingPath?: string;
  // Why a value or a removed link was refused, and the limit the sentence of a value names.
  reason?: RepostValueReason["reason"] | RepostLinkRemovalReason;
  limit?: number;
};

export class RepostError extends Error {
  constructor(
    public readonly code: RepostErrorCode,
    public readonly httpStatus: 400 | 403 | 404 | 409 | 422 | 429 | 502 | 503 | 504,
    message: string,
    public readonly details?: RepostErrorDetails,
    // Seconds the caller waits before asking again, sent as Retry-After.
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export const toRepostErrorResponse = (error: RepostError): NextResponse =>
  NextResponse.json(
    {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      },
    },
    {
      status: error.httpStatus,
      ...(error.retryAfterSeconds === undefined
        ? {}
        : { headers: { "Retry-After": String(error.retryAfterSeconds) } }),
    },
  );

export const invalidRepostValue = (
  field: string,
  message: string,
  reason?: RepostValueReason,
): RepostError =>
  new RepostError("repost_invalid_value", 400, message, { fields: [field], ...reason });

/** The same refusal with the reason a page words it by. */
export const withRefusalReason = (refusal: RepostError, reason: RepostValueReason): RepostError =>
  new RepostError(
    refusal.code,
    refusal.httpStatus,
    refusal.message,
    { ...refusal.details, ...reason },
    refusal.retryAfterSeconds,
  );

export const OUTDATED_PAGE_MESSAGE =
  "Halaman ini sudah berubah. Muat ulang halaman lalu coba lagi.";

/** The refusal of a request that only a page opened before a change of the request shape sends. */
export const outdatedPageError = (): RepostError =>
  new RepostError("repost_page_outdated", 400, OUTDATED_PAGE_MESSAGE, { fields: ["body"] });
