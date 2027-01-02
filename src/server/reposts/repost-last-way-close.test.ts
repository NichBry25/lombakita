// @vitest-environment node

import { expect, it } from "vitest";
import { withCloseOfLastWay } from "@/server/reposts/repost-last-way-close";

const YEAR_REFERENCE = { year: 2027, month: 1 };

const january = (day: number) => ({ day, month: 1, year: 2027 });

const NO_DATE = { day: 0, month: 0, year: 0 };

const freeUntil = (day: number) => ({ name: "Gratis", amount_idr: 0, until: january(day) });
const paidUntil = (day: number) => ({ name: "VIP", amount_idr: 25_000, until: january(day) });

const cabangOf = (overrides: Record<string, unknown>) => ({
  competition_title: "Cabang Uji",
  registration_close: january(1),
  registration_close_time: "23:59",
  fee_state: "stated",
  fee_waves: [freeUntil(1), paidUntil(2)],
  ...overrides,
});

const closedCabangOf = (overrides: Record<string, unknown>) => {
  const answer = { cabang: [cabangOf(overrides)] };
  const closed = withCloseOfLastWay(answer, YEAR_REFERENCE) as typeof answer;
  return closed.cabang[0];
};

it("closes on the last day of the paid way when the free way ends earlier", () => {
  expect(closedCabangOf({})).toMatchObject({
    registration_close: january(2),
    registration_close_time: "",
  });
});

it("closes on the last day of the free way when that one is later", () => {
  const feeWaves = [freeUntil(5), paidUntil(3)];

  expect(closedCabangOf({ fee_waves: feeWaves })).toMatchObject({
    registration_close: january(5),
    registration_close_time: "",
  });
});

it("keeps the close when every price is paid", () => {
  const feeWaves = [paidUntil(1), paidUntil(2)];

  expect(closedCabangOf({ fee_waves: feeWaves })).toEqual(cabangOf({ fee_waves: feeWaves }));
});

it("keeps the close when the later day is before it", () => {
  const overrides = { registration_close: january(9) };

  expect(closedCabangOf(overrides)).toEqual(cabangOf(overrides));
});

it("keeps a cabang without a close", () => {
  const overrides = { registration_close: NO_DATE };

  expect(closedCabangOf(overrides)).toEqual(cabangOf(overrides));
});

const withoutYear = (day: number, month: number) => ({ day, month, year: 0 });

it("moves nothing for a price day without a year that belongs before the close", () => {
  const overrides = {
    registration_close: withoutYear(5, 1),
    fee_waves: [
      { name: "Gratis", amount_idr: 0, until: withoutYear(28, 12) },
      { name: "VIP", amount_idr: 25_000, until: withoutYear(5, 1) },
    ],
  };

  expect(closedCabangOf(overrides)).toEqual(cabangOf(overrides));
});

it("still moves the close for a day without a year that is nearer after it", () => {
  const overrides = {
    registration_close: withoutYear(1, 1),
    fee_waves: [
      { name: "Gratis", amount_idr: 0, until: withoutYear(1, 1) },
      { name: "VIP", amount_idr: 25_000, until: withoutYear(2, 1) },
    ],
  };

  expect(closedCabangOf(overrides)).toMatchObject({
    registration_close: withoutYear(2, 1),
    registration_close_time: "",
  });
});

it("keeps the close when every price is free", () => {
  const feeWaves = [freeUntil(1), freeUntil(2)];

  expect(closedCabangOf({ fee_waves: feeWaves })).toEqual(cabangOf({ fee_waves: feeWaves }));
});

it("does not change the answer it was given", () => {
  const answer = { cabang: [cabangOf({})] };

  withCloseOfLastWay(answer, YEAR_REFERENCE);

  expect(answer).toEqual({ cabang: [cabangOf({})] });
});
