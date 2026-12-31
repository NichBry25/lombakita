// @vitest-environment node

import { describe, expect, it } from "vitest";
import { cancellationCauseOf } from "@/server/candidate-registrations/cancellation-cause";

describe("cancellationCauseOf", () => {
  it.each([
    ["removed_by_host", "removed_by_organizer"],
    ["payment_deadline_expired", "not_paid_in_time"],
    ["competition_cancelled_by_institution", "competition_cancelled"],
    ["insufficient_participants", "too_few_participants"],
    ["team_below_minimum_at_close", "team_too_small"],
    ["Saya sakit, hubungi 081234567890", "withdrawn"],
    ["constructor", "withdrawn"],
    ["", "withdrawn"],
  ])("reads the stored reason %j as %s", (reason, cause) => {
    expect(cancellationCauseOf(reason)).toBe(cause);
  });

  it("gives no cause for a row without a reason", () => {
    expect(cancellationCauseOf(null)).toBeNull();
  });
});
