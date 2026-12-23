import { describe, expect, it } from "vitest";
import {
  documentRequestTone,
  type DocumentRequestReader,
  type RegistrationDocumentDisplayStatus,
} from "./request-status";

const NOW = new Date("2026-08-10T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const FAR_DUE_DATE = new Date(NOW.getTime() + 30 * DAY_MS);

const toneOf = (
  status: RegistrationDocumentDisplayStatus,
  reader: DocumentRequestReader,
  dueAt: Date | null = FAR_DUE_DATE,
) => documentRequestTone({ status, reader, dueAt, now: NOW });

describe("documentRequestTone for the candidate", () => {
  it.each([
    ["requested", "open"],
    ["unfulfilled", "closing"],
    ["submitted", "awaiting"],
    ["accepted", "announced"],
    ["rejected", "closing"],
    ["cancelled", "cancelled"],
  ] as const)("gives %s the tone %s", (status, tone) => {
    expect(toneOf(status, "candidate")).toBe(tone);
  });

  it("keeps requested green at exactly seven days", () => {
    const dueAt = new Date(NOW.getTime() + 7 * DAY_MS);

    expect(toneOf("requested", "candidate", dueAt)).toBe("open");
  });

  it("turns requested orange one millisecond under seven days", () => {
    const dueAt = new Date(NOW.getTime() + 7 * DAY_MS - 1);

    expect(toneOf("requested", "candidate", dueAt)).toBe("closing");
  });

  it("keeps requested green when no due date is known", () => {
    expect(toneOf("requested", "candidate", null)).toBe("open");
  });
});

describe("documentRequestTone for the organiser", () => {
  it.each([
    ["requested", "awaiting"],
    ["unfulfilled", "closing"],
    ["submitted", "open"],
    ["accepted", "announced"],
    ["rejected", "cancelled"],
    ["cancelled", "cancelled"],
  ] as const)("gives %s the tone %s", (status, tone) => {
    expect(toneOf(status, "organiser")).toBe(tone);
  });

  it("ignores how near the due date is", () => {
    const dueAt = new Date(NOW.getTime() + DAY_MS);

    expect(toneOf("requested", "organiser", dueAt)).toBe("awaiting");
  });
});
