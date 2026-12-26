import { describe, expect, it } from "vitest";
import {
  isMinimumLowered,
  isMinimumOpenToLowering,
  minimumEditMessageOf,
} from "./cabang-minimum-rule";

describe("isMinimumLowered", () => {
  it.each([
    [3, 2, true],
    [3, 3, false],
    [3, 4, false],
    [3, null, false],
    [null, 2, false],
    [null, null, false],
    [3, 0, true],
  ] as const)("reads a minimum of %s moved to %s as %s", (stored, requested, expected) => {
    expect(isMinimumLowered(stored, requested)).toBe(expected);
  });
});

describe("isMinimumOpenToLowering", () => {
  const at = new Date("2026-12-10T03:00:00.000Z");

  it("is open while the close is a moment away", () => {
    const closeAt = new Date("2026-12-10T03:00:00.001Z");
    expect(isMinimumOpenToLowering({ closeAt, isCancelledOrConfirmed: false }, at)).toBe(true);
  });

  it("is closed at the close instant", () => {
    expect(isMinimumOpenToLowering({ closeAt: at, isCancelledOrConfirmed: false }, at)).toBe(false);
  });

  it("is closed one second after the close", () => {
    const closeAt = new Date("2026-12-10T02:59:59.000Z");
    expect(isMinimumOpenToLowering({ closeAt, isCancelledOrConfirmed: false }, at)).toBe(false);
  });

  it("is open for a cabang with no close", () => {
    expect(isMinimumOpenToLowering({ closeAt: null, isCancelledOrConfirmed: false }, at)).toBe(
      true,
    );
  });

  it("is closed for a cancelled or confirmed cabang before its close", () => {
    const closeAt = new Date("2026-12-20T03:00:00.000Z");
    expect(isMinimumOpenToLowering({ closeAt, isCancelledOrConfirmed: true }, at)).toBe(false);
  });
});

describe("minimumEditMessageOf", () => {
  it.each([
    ["", 3],
    ["4", 3],
    ["2", null],
    ["abc", 3],
  ] as const)("refuses a typed %j over a stored %s", (typedValue, storedMinimum) => {
    expect(minimumEditMessageOf(typedValue, storedMinimum, "id")).toBe(
      "Minimum peserta hanya bisa diturunkan.",
    );
  });

  it.each([
    ["3", 3],
    ["2", 3],
    ["0", 3],
    ["", null],
  ] as const)("accepts a typed %j over a stored %s", (typedValue, storedMinimum) => {
    expect(minimumEditMessageOf(typedValue, storedMinimum, "id")).toBeNull();
  });
});
