import { describe, expect, it } from "vitest";
import { refuseUnreadableDatabase } from "./database-read-failure";

const sentenceFor = (error: unknown): string => {
  try {
    return refuseUnreadableDatabase(error);
  } catch (refusal) {
    return (refusal as Error).message;
  }
};

const PLANTED_PASSWORD = "s3cret";
const SECRET = `postgres://role_x:${PLANTED_PASSWORD}@db.example.test/lombakita`;

describe("the refusal of a database that cannot be read", () => {
  it("carries the driver's error code and nothing of its message", () => {
    const error = Object.assign(new Error(SECRET), { code: "28P01" });

    expect(sentenceFor(error)).toBe("The database could not be read (28P01)");
  });

  it("reads the code of a wrapped driver error", () => {
    const error = new Error(SECRET, { cause: { code: "ECONNREFUSED" } });

    expect(sentenceFor(error)).toBe("The database could not be read (ECONNREFUSED)");
  });

  it("says only that the database could not be read when the error has no code", () => {
    expect(sentenceFor(new Error(SECRET))).toBe("The database could not be read");
  });
});
