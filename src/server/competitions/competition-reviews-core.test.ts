// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  parseCompetitionReviewInput,
  CompetitionReviewError,
} from "@/server/competitions/competition-reviews-core";

const refusalOf = (payload: unknown): unknown => {
  try {
    parseCompetitionReviewInput(payload);
  } catch (error) {
    return error;
  }
  return null;
};

describe("parseCompetitionReviewInput", () => {
  it("parses a stars-only review", () => {
    expect(parseCompetitionReviewInput({ stars: 5 })).toEqual({ stars: 5, body: null });
  });

  it("parses stars in half steps from 0.5 to 5", () => {
    expect(parseCompetitionReviewInput({ stars: 3.5 })).toEqual({ stars: 3.5, body: null });
    expect(parseCompetitionReviewInput({ stars: 0.5 }).stars).toBe(0.5);
    expect(parseCompetitionReviewInput({ stars: 5 }).stars).toBe(5);
  });

  it("parses stars with a trimmed body", () => {
    expect(parseCompetitionReviewInput({ stars: 4, body: "  Bagus!  " })).toEqual({
      stars: 4,
      body: "Bagus!",
    });
  });

  it("coerces a blank body to null", () => {
    expect(parseCompetitionReviewInput({ stars: 3, body: "   " }).body).toBeNull();
  });

  it("rejects a non-object payload", () => {
    expect(() => parseCompetitionReviewInput(null)).toThrow(CompetitionReviewError);
    expect(() => parseCompetitionReviewInput("x")).toThrow(/JSON object/);
  });

  it("refuses stars that are not a half step between 0.5 and 5", () => {
    const refused: unknown[] = [{ stars: 0 }, { stars: 5.5 }, { stars: 3.3 }, { stars: "3.5" }, {}];

    for (const payload of refused) {
      const error = refusalOf(payload);
      expect(error).toBeInstanceOf(CompetitionReviewError);
      expect(error).toMatchObject({
        code: "review_invalid_value",
        details: { fields: ["stars"] },
      });
    }
  });

  it("reads no rating field", () => {
    const error = refusalOf({ rating: 4 });

    expect(error).toBeInstanceOf(CompetitionReviewError);
    expect(error).toMatchObject({
      code: "review_invalid_value",
      details: { fields: ["stars"] },
    });
  });

  it("rejects a non-string body", () => {
    expect(() => parseCompetitionReviewInput({ stars: 5, body: 123 })).toThrow(
      /body must be a string/,
    );
  });

  it("rejects an over-long body", () => {
    expect(() => parseCompetitionReviewInput({ stars: 5, body: "x".repeat(2001) })).toThrow(
      /2000 characters/,
    );
  });
});
