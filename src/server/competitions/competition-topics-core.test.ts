// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  parseCompetitionTopicsInput,
  CompetitionTopicsInputError,
} from "@/server/competitions/competition-topics-core";

const codeOfRefusal = (value: unknown): string | null => {
  try {
    parseCompetitionTopicsInput(value);
    return null;
  } catch (error) {
    if (error instanceof CompetitionTopicsInputError) return error.code;
    throw error;
  }
};

describe("parseCompetitionTopicsInput", () => {
  it("keeps the given order", () => {
    expect(parseCompetitionTopicsInput(["law", "essay"])).toEqual(["law", "essay"]);
  });

  it("accepts an empty list", () => {
    expect(parseCompetitionTopicsInput([])).toEqual([]);
  });

  it("refuses a value that is not an array with competition_topics_invalid", () => {
    expect(codeOfRefusal("essay")).toBe("competition_topics_invalid");
    expect(codeOfRefusal({ topics: ["essay"] })).toBe("competition_topics_invalid");
    expect(codeOfRefusal(undefined)).toBe("competition_topics_invalid");
  });

  it("refuses an unknown token with competition_topics_invalid_value", () => {
    expect(codeOfRefusal(["essay", "sports"])).toBe("competition_topics_invalid_value");
  });

  it("refuses a non-string entry with competition_topics_invalid_value", () => {
    expect(codeOfRefusal([123])).toBe("competition_topics_invalid_value");
  });

  it("refuses a repeated token with competition_topics_duplicate", () => {
    expect(codeOfRefusal(["essay", "law", "essay"])).toBe("competition_topics_duplicate");
  });

  it("refuses more than 5 with competition_topics_too_many", () => {
    expect(codeOfRefusal(["essay", "law", "debate", "film", "quiz", "other"])).toBe(
      "competition_topics_too_many",
    );
  });

  it("accepts exactly 5", () => {
    expect(parseCompetitionTopicsInput(["essay", "law", "debate", "film", "quiz"])).toHaveLength(5);
  });
});
