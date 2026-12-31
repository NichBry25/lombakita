// @vitest-environment node

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { toCheckedAnswer } from "@/server/mcp/checked-answer";

const schema = z.strictObject({ at: z.string() });
const at = new Date("2027-01-01T00:00:00.000Z");

describe("an answer as it is sent", () => {
  it("a date becomes text", () => {
    expect(toCheckedAnswer(schema, { at })).toEqual({
      answer: { at: "2027-01-01T00:00:00.000Z" },
      text: '{"at":"2027-01-01T00:00:00.000Z"}',
    });
  });

  it("an answer with an unknown field throws", () => {
    expect(() => toCheckedAnswer(schema, { at, contactPhone: "0812" })).toThrow(z.ZodError);
  });
});
