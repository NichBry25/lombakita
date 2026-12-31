// @vitest-environment node

import { describe, expect, it } from "vitest";
import { readCancellationWindow } from "@/server/registrations/cancellation-window";

const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const EVENT_START = new Date("2030-04-10T03:00:00.000Z");
// Two days before the event start.
const CUTOFF = new Date("2030-04-08T03:00:00.000Z");
const EARLY_CLOSE = new Date("2030-04-01T03:00:00.000Z");
const LATE_CLOSE = new Date("2030-04-09T03:00:00.000Z");

const policy = { eventStartAt: EVENT_START, cancellationCutoffDays: 2, frozenAt: null };

const secondBefore = (instant: Date) => new Date(instant.getTime() - SECOND_MS);
const secondAfter = (instant: Date) => new Date(instant.getTime() + SECOND_MS);

describe("readCancellationWindow", () => {
  it("is open one second before the registration close", () => {
    const window = readCancellationWindow(policy, EARLY_CLOSE, secondBefore(EARLY_CLOSE));

    expect(window).toEqual({ isOpen: true, until: EARLY_CLOSE });
  });

  it("is closed at the registration close", () => {
    const window = readCancellationWindow(policy, EARLY_CLOSE, EARLY_CLOSE);

    expect(window).toEqual({ isOpen: false, reason: "registration_closed" });
  });

  it("is open at the cutoff", () => {
    const window = readCancellationWindow(policy, null, CUTOFF);

    expect(window).toEqual({ isOpen: true, until: CUTOFF });
  });

  it("is closed one second after the cutoff", () => {
    const window = readCancellationWindow(policy, null, secondAfter(CUTOFF));

    expect(window).toEqual({ isOpen: false, reason: "cutoff_passed" });
  });

  it.each([
    ["no event start", { ...policy, eventStartAt: null }],
    ["no cutoff", { ...policy, cancellationCutoffDays: null }],
  ])("has no window with %s", (_name, incomplete) => {
    const window = readCancellationWindow(incomplete, null, secondBefore(CUTOFF));

    expect(window).toEqual({ isOpen: false, reason: "no_window" });
  });

  it("answers the registration close before the missing window", () => {
    const window = readCancellationWindow(
      { ...policy, cancellationCutoffDays: null },
      EARLY_CLOSE,
      EARLY_CLOSE,
    );

    expect(window).toEqual({ isOpen: false, reason: "registration_closed" });
  });

  it("lifts the cutoff during a freeze, up to the event start", () => {
    const frozen = { ...policy, frozenAt: new Date(EVENT_START.getTime() - 30 * DAY_MS) };

    const atStart = readCancellationWindow(frozen, null, EVENT_START);
    const afterStart = readCancellationWindow(frozen, null, secondAfter(EVENT_START));

    expect(atStart).toEqual({ isOpen: true, until: EVENT_START });
    expect(afterStart).toEqual({ isOpen: false, reason: "cutoff_passed" });
  });

  it("lasts until the registration close when it comes before the cutoff", () => {
    const window = readCancellationWindow(policy, EARLY_CLOSE, secondBefore(EARLY_CLOSE));

    expect(window).toEqual({ isOpen: true, until: EARLY_CLOSE });
  });

  it("lasts until the cutoff when it comes before the registration close", () => {
    const window = readCancellationWindow(policy, LATE_CLOSE, secondBefore(CUTOFF));

    expect(window).toEqual({ isOpen: true, until: CUTOFF });
  });
});
