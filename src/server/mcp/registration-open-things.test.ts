// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  documentStandingOf,
  paymentStandingOf,
  submissionStateOf,
} from "@/server/mcp/registration-open-things";

const NOW = new Date("2030-04-05T03:00:00.000Z");
const BEFORE_NOW = new Date("2030-04-01T03:00:00.000Z");
const AFTER_NOW = new Date("2030-04-09T03:00:00.000Z");

describe("submissionStateOf", () => {
  const open = {
    competitionUnderReview: false,
    isCancelled: false,
    eventStartAt: BEFORE_NOW,
    submissionClosesAt: AFTER_NOW,
    windowOpen: true,
  };

  it.each([
    ["paused for a lomba under review", { ...open, competitionUnderReview: true }, "paused"],
    ["closed for a cancelled registration", { ...open, isCancelled: true }, "closed"],
    [
      "closed for a cancelled registration of a lomba under review",
      { ...open, isCancelled: true, competitionUnderReview: true },
      "closed",
    ],
    [
      "not_open_yet before the event start",
      { ...open, eventStartAt: AFTER_NOW, windowOpen: false },
      "not_open_yet",
    ],
    ["open in its window", open, "open"],
    ["closed after its window", { ...open, windowOpen: false }, "closed"],
    ["closed without an event start", { ...open, eventStartAt: null, windowOpen: false }, "closed"],
    [
      "closed after the last date",
      { ...open, submissionClosesAt: BEFORE_NOW, windowOpen: false },
      "closed",
    ],
    [
      "closed after the last date of a lomba under review",
      { ...open, submissionClosesAt: BEFORE_NOW, windowOpen: false, competitionUnderReview: true },
      "closed",
    ],
  ])("is %s", (_name, submission, state) => {
    expect(submissionStateOf(submission, NOW)).toBe(state);
  });
});

describe("documentStandingOf", () => {
  const asked = {
    status: "requested" as const,
    competitionUnderReview: false,
    isCancelled: false,
    uploadsClosedAtStart: false,
  };

  it.each([
    ["requested", "open", "waiting_for_file"],
    ["submitted", "open", "sent"],
    ["accepted", "closed", "approved"],
    ["rejected", "closed", "rejected"],
    ["cancelled", "closed", "cancelled"],
  ] as const)("reads a %s request as %s and %s", (status, state, progress) => {
    expect(documentStandingOf({ ...asked, status })).toEqual({ state, progress });
  });

  it.each([
    ["paused for a lomba under review", { competitionUnderReview: true }, "paused"],
    ["closed for a cancelled registration", { isCancelled: true }, "closed"],
    ["closed by the event start", { uploadsClosedAtStart: true }, "closed"],
    [
      "closed by the event start of a lomba under review",
      { uploadsClosedAtStart: true, competitionUnderReview: true },
      "closed",
    ],
    [
      "closed for a cancelled registration of a lomba under review",
      { isCancelled: true, competitionUnderReview: true },
      "closed",
    ],
  ])("is %s", (_name, change, state) => {
    expect(documentStandingOf({ ...asked, ...change })).toEqual({
      state,
      progress: "waiting_for_file",
    });
  });

  it.each(["accepted", "rejected", "cancelled"] as const)(
    "reads a %s request of a lomba under review as closed",
    (status) => {
      const underReview = { ...asked, status, competitionUnderReview: true };
      expect(documentStandingOf(underReview).state).toBe("closed");
    },
  );
});

describe("paymentStandingOf", () => {
  const unpaid = {
    status: "pending" as const,
    proofStatus: null,
    resubmissionAllowed: true,
    isCancelled: false,
    competitionUnderReview: false,
    canSubmitProof: true,
    canResubmitProof: false,
  };
  const closed = { canSubmitProof: false, canResubmitProof: false };

  it.each([
    ["no proof yet", unpaid, "open", "no_proof_sent"],
    [
      "a proof that waits",
      { ...unpaid, ...closed, proofStatus: "pending_review" as const },
      "closed",
      "proof_waiting_for_check",
    ],
    [
      "a rejected proof that may be replaced",
      { ...unpaid, ...closed, canResubmitProof: true, proofStatus: "rejected" as const },
      "open",
      "proof_rejected",
    ],
    [
      "a rejected proof that may not be replaced",
      { ...unpaid, ...closed, resubmissionAllowed: false, proofStatus: "rejected" as const },
      "closed",
      "proof_rejected",
    ],
    [
      "a rejected proof that may not be replaced in a lomba under review",
      {
        ...unpaid,
        ...closed,
        resubmissionAllowed: false,
        proofStatus: "rejected" as const,
        competitionUnderReview: true,
      },
      "closed",
      "proof_rejected",
    ],
    [
      "a cancelled registration",
      { ...unpaid, ...closed, isCancelled: true },
      "closed",
      "no_proof_sent",
    ],
    [
      "a cancelled registration of a lomba under review",
      { ...unpaid, ...closed, isCancelled: true, competitionUnderReview: true },
      "closed",
      "no_proof_sent",
    ],
    [
      "a voided proof",
      { ...unpaid, ...closed, canResubmitProof: true, proofStatus: "voided" as const },
      "open",
      "new_proof_needed",
    ],
    [
      "a paid payment",
      { ...unpaid, ...closed, status: "succeeded" as const, proofStatus: "verified" as const },
      "closed",
      "paid",
    ],
    [
      "an expired payment",
      { ...unpaid, ...closed, status: "expired" as const },
      "closed",
      "expired",
    ],
    [
      "a refunded payment",
      { ...unpaid, ...closed, status: "refunded" as const },
      "closed",
      "refunded",
    ],
    [
      "a failed payment without a proof",
      { ...unpaid, status: "failed" as const },
      "open",
      "no_proof_sent",
    ],
    [
      "a failed payment with a proof that waits",
      { ...unpaid, ...closed, status: "failed" as const, proofStatus: "pending_review" as const },
      "closed",
      "proof_waiting_for_check",
    ],
    [
      "a lomba under review",
      { ...unpaid, ...closed, competitionUnderReview: true },
      "paused",
      "no_proof_sent",
    ],
  ])("reads %s", (_name, payment, state, progress) => {
    expect(paymentStandingOf(payment)).toEqual({ state, progress });
  });

  it.each([
    ["succeeded", "paid"],
    ["expired", "expired"],
    ["refunded", "refunded"],
  ] as const)("reads a %s payment of a lomba under review as closed", (status, progress) => {
    const settled = { ...unpaid, ...closed, status, competitionUnderReview: true };
    expect(paymentStandingOf(settled)).toEqual({ state: "closed", progress });
  });
});
