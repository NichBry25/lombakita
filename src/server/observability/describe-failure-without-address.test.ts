// @vitest-environment node

import { describe, expect, it } from "vitest";
import { describeFailureWithoutAddress } from "@/server/observability/describe-failure-without-address";

const ADDRESS = "postgres://db.example.test:5432/app";

class DriverError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

class WrapperError extends Error {
  constructor(cause: unknown) {
    super("Failed query", { cause });
  }
}

describe("describeFailureWithoutAddress", () => {
  it("gives the class name and the code", () => {
    const error = new DriverError(`connect ${ADDRESS}`, "ENOTFOUND");

    expect(describeFailureWithoutAddress(error)).toBe("DriverError ENOTFOUND");
  });

  it.each([
    { case: "no code", code: undefined },
    { case: "a code that holds a dot", code: "db.example.test" },
    { case: "a code that holds a colon", code: "DB:5432" },
  ])("gives the class name alone for $case", ({ code }) => {
    const error = new DriverError(`connect ${ADDRESS}`, code);

    expect(describeFailureWithoutAddress(error)).toBe("DriverError");
  });

  it("gives a mismatch text whole", () => {
    const text = 'database: observed "neondb", expected "app"';

    expect(describeFailureWithoutAddress(new Error(text))).toBe(text);
  });

  it("says that a value is no Error", () => {
    expect(describeFailureWithoutAddress(ADDRESS)).toBe("non-Error value");
  });

  it("gives the code of the cause when the error has none", () => {
    const error = new WrapperError(new DriverError("deadlock detected", "40P01"));

    expect(describeFailureWithoutAddress(error)).toBe("WrapperError 40P01");
  });

  it("keeps its own code over the one of the cause", () => {
    const error = new DriverError("outer", "OUTER");
    error.cause = new DriverError("inner", "INNER");

    expect(describeFailureWithoutAddress(error)).toBe("DriverError OUTER");
  });

  it("reads nothing of the message of the cause", () => {
    const error = new WrapperError(new DriverError(`connect ${ADDRESS}`, "ECONNREFUSED"));

    expect(describeFailureWithoutAddress(error)).toBe("WrapperError ECONNREFUSED");
  });

  it.each([
    { cause: "has no code", value: new DriverError(`connect ${ADDRESS}`) },
    { cause: "has a code that holds an address", value: new DriverError("refused", ADDRESS) },
    { cause: "is no Error", value: { code: "40P01" } },
  ])("gives the class name alone when the cause $cause", ({ value }) => {
    expect(describeFailureWithoutAddress(new WrapperError(value))).toBe("WrapperError");
  });
});
