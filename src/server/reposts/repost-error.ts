import { NextResponse } from "next/server";

export type RepostErrorCode =
  | "repost_not_found"
  | "forbidden"
  | "repost_claimed"
  | "repost_invalid_value"
  | "repost_publish_incomplete"
  | "repost_registration_closed"
  | "repost_link_exists"
  | "repost_link_removed"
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
  | "repost_field_locked";

export type RepostErrorDetails = {
  fields?: string[];
  // The public address of the listing that already holds the link, when it is live.
  listingPath?: string;
};

export class RepostError extends Error {
  constructor(
    public readonly code: RepostErrorCode,
    public readonly httpStatus: 400 | 403 | 404 | 409 | 503,
    message: string,
    public readonly details?: RepostErrorDetails,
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
    { status: error.httpStatus },
  );

export const invalidRepostValue = (field: string, message: string): RepostError =>
  new RepostError("repost_invalid_value", 400, message, { fields: [field] });
