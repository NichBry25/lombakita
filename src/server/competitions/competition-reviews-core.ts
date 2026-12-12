import { NextResponse } from "next/server";

// Validation and error primitive for participant reviews. Stars are a multiple of 0.5 from 0.5 to 5; body is optional.

const MAX_BODY_LENGTH = 2000;

export type CompetitionReviewInput = {
  stars: number;
  body: string | null;
};

type CompetitionReviewErrorCode =
  | "review_invalid_payload"
  | "review_invalid_value"
  | "review_not_eligible"
  | "review_competition_cancelled"
  | "competition_not_hosted"
  | "review_not_open"
  | "review_not_found"
  | "review_upvote_own";

export class CompetitionReviewError extends Error {
  constructor(
    public readonly code: CompetitionReviewErrorCode,
    message: string,
    public readonly httpStatus: number = 400,
    public readonly details?: { fields?: string[] },
  ) {
    super(message);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const parseCompetitionReviewInput = (payload: unknown): CompetitionReviewInput => {
  if (!isRecord(payload)) {
    throw new CompetitionReviewError(
      "review_invalid_payload",
      "Review payload must be a JSON object",
    );
  }

  const stars = payload.stars;
  if (typeof stars !== "number" || !Number.isInteger(stars * 2) || stars < 0.5 || stars > 5) {
    throw new CompetitionReviewError(
      "review_invalid_value",
      "stars must be a multiple of 0.5 between 0.5 and 5",
      400,
      { fields: ["stars"] },
    );
  }

  let body: string | null = null;
  if (payload.body !== null && payload.body !== undefined) {
    if (typeof payload.body !== "string") {
      throw new CompetitionReviewError(
        "review_invalid_value",
        "body must be a string or null",
        400,
        {
          fields: ["body"],
        },
      );
    }
    const trimmed = payload.body.trim();
    if (trimmed.length > MAX_BODY_LENGTH) {
      throw new CompetitionReviewError(
        "review_invalid_value",
        `body must be ${MAX_BODY_LENGTH} characters or fewer`,
        400,
        { fields: ["body"] },
      );
    }
    body = trimmed.length > 0 ? trimmed : null;
  }

  return { stars, body };
};

export const toCompetitionReviewErrorResponse = (error: CompetitionReviewError): NextResponse =>
  NextResponse.json(
    { error: { code: error.code, message: error.message, details: error.details ?? {} } },
    { status: error.httpStatus },
  );
