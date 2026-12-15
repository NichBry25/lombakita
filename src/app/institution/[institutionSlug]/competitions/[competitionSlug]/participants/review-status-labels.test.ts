import { describe, expect, it } from "vitest";
import { reviewStatusFilterOf } from "./review-status-labels";

describe("the review status an address names", () => {
  it.each(["pending_review", "under_review", "shortlisted", "rejected"])("reads %s", (value) => {
    expect(reviewStatusFilterOf(value)).toBe(value);
  });

  it.each(["all", "", "SHORTLISTED", "confirmed", "shortlisted' or 1=1"])(
    "reads %j as no filter",
    (value) => {
      expect(reviewStatusFilterOf(value)).toBe("all");
    },
  );
});
