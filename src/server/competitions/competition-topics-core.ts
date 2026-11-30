import { NextResponse } from "next/server";
import {
  isCompetitionTopic,
  MAX_COMPETITION_TOPICS,
  type CompetitionTopic,
} from "@/lib/competitions/topics";

type CompetitionTopicsErrorCode =
  | "competition_topics_invalid"
  | "competition_topics_invalid_value"
  | "competition_topics_duplicate"
  | "competition_topics_too_many"
  | "competition_topics_required";

export class CompetitionTopicsInputError extends Error {
  constructor(
    public readonly code: CompetitionTopicsErrorCode,
    message: string,
    public readonly httpStatus: number = 400,
    public readonly details?: { fields?: string[] },
  ) {
    super(message);
  }
}

// Returns the topics in the order given. An empty list is valid: a draft may hold none.
export const parseCompetitionTopicsInput = (value: unknown): CompetitionTopic[] => {
  if (!Array.isArray(value)) {
    throw new CompetitionTopicsInputError(
      "competition_topics_invalid",
      "topics must be an array",
      400,
      { fields: ["topics"] },
    );
  }
  if (value.length > MAX_COMPETITION_TOPICS) {
    throw new CompetitionTopicsInputError(
      "competition_topics_too_many",
      `A competition carries at most ${MAX_COMPETITION_TOPICS} topics`,
      400,
      { fields: ["topics"] },
    );
  }

  const seen = new Set<CompetitionTopic>();
  for (const topic of value) {
    if (!isCompetitionTopic(topic)) {
      throw new CompetitionTopicsInputError(
        "competition_topics_invalid_value",
        "Each topic must be one of the allowed values",
        400,
        { fields: ["topics"] },
      );
    }
    if (seen.has(topic)) {
      throw new CompetitionTopicsInputError(
        "competition_topics_duplicate",
        "A topic can be picked only once",
        400,
        { fields: ["topics"] },
      );
    }
    seen.add(topic);
  }
  return [...seen];
};

export const toCompetitionTopicsErrorResponse = (
  error: CompetitionTopicsInputError,
): NextResponse =>
  NextResponse.json(
    { error: { code: error.code, message: error.message, details: error.details ?? {} } },
    { status: error.httpStatus },
  );
