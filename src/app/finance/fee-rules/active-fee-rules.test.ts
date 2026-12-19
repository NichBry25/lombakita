import { describe, expect, it } from "vitest";
import type { FeeRuleListEntry } from "@/server/finance/fee-rule-service";
import { feeRuleStatusOf, selectActiveFeeRules } from "./active-fee-rules";

const RENDER_MOMENT = new Date("2026-12-07T10:00:00.000Z");

const makeRule = (overrides: Partial<FeeRuleListEntry>): FeeRuleListEntry => ({
  id: "rule-1",
  institutionId: null,
  institutionSlug: null,
  institutionName: null,
  currency: "IDR",
  basisPoints: 250,
  flatAmount: 0,
  minimumFeeAmount: null,
  maximumFeeAmount: null,
  effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
  effectiveTo: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  asksConsent: false,
  cancelledAt: null,
  ...overrides,
});

const makeInstitutionRule = (slug: string, overrides: Partial<FeeRuleListEntry>) =>
  makeRule({ institutionId: `inst-${slug}`, institutionSlug: slug, ...overrides });

describe("selectActiveFeeRules", () => {
  it("gives the global rule in force and an empty institution list when only a global rule exists", () => {
    const rule = makeRule({
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      effectiveTo: null,
    });

    const result = selectActiveFeeRules([rule], RENDER_MOMENT);

    expect(result.global).toBe(rule);
    expect(result.institutions).toEqual([]);
  });

  it("ignores a rule that starts after the render moment", () => {
    const rule = makeRule({ effectiveFrom: new Date("2026-12-08T00:00:00.000Z") });

    expect(selectActiveFeeRules([rule], RENDER_MOMENT).global).toBeNull();
  });

  it("counts a rule that starts exactly at the render moment", () => {
    const rule = makeRule({ effectiveFrom: new Date("2026-12-07T10:00:00.000Z") });

    expect(selectActiveFeeRules([rule], RENDER_MOMENT).global).toBe(rule);
  });

  it("ignores a rule whose end is exactly the render moment", () => {
    const rule = makeRule({
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      effectiveTo: new Date("2026-12-07T10:00:00.000Z"),
    });

    expect(selectActiveFeeRules([rule], RENDER_MOMENT).global).toBeNull();
  });

  it("inside one scope the latest start wins", () => {
    const older = makeRule({ id: "older", effectiveFrom: new Date("2026-01-01T00:00:00.000Z") });
    const newer = makeRule({ id: "newer", effectiveFrom: new Date("2026-06-01T00:00:00.000Z") });

    const result = selectActiveFeeRules([older, newer], RENDER_MOMENT);

    expect(result.global).toBe(newer);
  });

  it("when two rules of one scope start together the later created one wins and then the larger id", () => {
    const start = new Date("2026-03-01T00:00:00.000Z");
    const createdFirst = makeRule({
      id: "first",
      effectiveFrom: start,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const createdSecond = makeRule({
      id: "second",
      effectiveFrom: start,
      createdAt: new Date("2026-02-01T00:00:00.000Z"),
    });

    expect(selectActiveFeeRules([createdSecond, createdFirst], RENDER_MOMENT).global).toBe(
      createdSecond,
    );

    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const idA = makeRule({ id: "a", effectiveFrom: start, createdAt });
    const idB = makeRule({ id: "b", effectiveFrom: start, createdAt });

    expect(selectActiveFeeRules([idB, idA], RENDER_MOMENT).global?.id).toBe("b");
    expect(selectActiveFeeRules([idA, idB], RENDER_MOMENT).global?.id).toBe("b");
  });

  it("each institution has its own winner, the global rule stays and the institutions are sorted by slug", () => {
    const globalRule = makeRule({
      id: "global",
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    });
    const kolektif = makeInstitutionRule("seed-kolektif", {
      id: "kolektif",
      effectiveFrom: new Date("2026-07-30T00:00:00.000Z"),
    });
    const academyOld = makeInstitutionRule("seed-academy", {
      id: "academy-old",
      effectiveFrom: new Date("2025-09-28T00:00:00.000Z"),
      effectiveTo: new Date("2026-05-31T00:00:00.000Z"),
    });
    const academyNew = makeInstitutionRule("seed-academy", {
      id: "academy-new",
      effectiveFrom: new Date("2026-06-30T00:00:00.000Z"),
      effectiveTo: null,
    });

    const result = selectActiveFeeRules(
      [globalRule, kolektif, academyOld, academyNew],
      RENDER_MOMENT,
    );

    expect(result.global).toBe(globalRule);
    expect(result.institutions).toHaveLength(2);
    expect(result.institutions.map((entry) => entry.institutionSlug)).toEqual([
      "seed-academy",
      "seed-kolektif",
    ]);
    expect(result.institutions[0]).toBe(academyNew);
  });

  it("keeps two institutions with the same name apart", () => {
    const first = makeInstitutionRule("osis-sma-1", { id: "first", institutionName: "OSIS SMA 1" });
    const second = makeInstitutionRule("osis-sma-1-bandung", {
      id: "second",
      institutionName: "OSIS SMA 1",
    });

    const result = selectActiveFeeRules([first, second], RENDER_MOMENT);

    expect(result.institutions.map((entry) => entry.institutionSlug)).toEqual([
      "osis-sma-1",
      "osis-sma-1-bandung",
    ]);
  });

  it("leaves out an institution whose only rule starts later", () => {
    const later = makeInstitutionRule("seed-later", {
      effectiveFrom: new Date("2026-12-08T00:00:00.000Z"),
    });

    expect(selectActiveFeeRules([later], RENDER_MOMENT).institutions).toEqual([]);
  });

  it("leaves out a cancelled rule", () => {
    const cancelled = makeRule({ cancelledAt: new Date("2026-06-01T00:00:00.000Z") });

    expect(selectActiveFeeRules([cancelled], RENDER_MOMENT).global).toBeNull();
  });
});

describe("feeRuleStatusOf", () => {
  const TEN_DAYS_LATER = new Date("2026-12-17T10:00:00.000Z");

  it("names each future rule by its state", () => {
    const first = makeRule({
      id: "first",
      effectiveFrom: TEN_DAYS_LATER,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
    });
    const second = makeRule({
      id: "second",
      effectiveFrom: TEN_DAYS_LATER,
      createdAt: new Date("2026-12-02T00:00:00.000Z"),
    });
    const cancelled = makeRule({
      id: "cancelled",
      effectiveFrom: TEN_DAYS_LATER,
      cancelledAt: new Date("2026-12-03T00:00:00.000Z"),
    });
    const started = makeRule({ id: "started" });

    expect(feeRuleStatusOf(first, [first], RENDER_MOMENT)).toBe("scheduled");

    const rules = [first, second, cancelled, started];
    expect(feeRuleStatusOf(first, rules, RENDER_MOMENT)).toBe("replaced");
    expect(feeRuleStatusOf(second, rules, RENDER_MOMENT)).toBe("scheduled");
    expect(feeRuleStatusOf(cancelled, rules, RENDER_MOMENT)).toBe("cancelled");
    expect(feeRuleStatusOf(started, rules, RENDER_MOMENT)).toBeNull();
  });
});
