// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  assertRoundsWithinSchedule,
  parseCompetitionRoundsInput,
  CompetitionRoundsInputError,
  type RoundScheduleWindow,
} from "@/server/competitions/competition-rounds-core";

describe("parseCompetitionRoundsInput", () => {
  it("parses a valid round list preserving order", () => {
    const rounds = parseCompetitionRoundsInput({
      rounds: [
        {
          title: "Babak 1 - Kuis",
          platformLabel: "Online",
          startsAt: "2026-07-25T12:30:00.000Z",
          endsAt: "2026-07-25T13:00:00.000Z",
          description: "Kuis pilihan ganda.",
        },
        { title: "Final" },
      ],
    });
    expect(rounds).toHaveLength(2);
    expect(rounds[0]!.title).toBe("Babak 1 - Kuis");
    expect(rounds[0]!.platformLabel).toBe("Online");
    expect(rounds[0]!.startsAt).toBeInstanceOf(Date);
    expect(rounds[1]!.startsAt).toBeNull();
    expect(rounds[1]!.endsAt).toBeNull();
    expect(rounds[1]!.description).toBeNull();
  });

  it("rejects a payload without a rounds array", () => {
    expect(() => parseCompetitionRoundsInput({})).toThrow(CompetitionRoundsInputError);
    expect(() => parseCompetitionRoundsInput({ rounds: "nope" })).toThrow(/must be an array/);
  });

  it("rejects more than the maximum number of rounds", () => {
    const many = Array.from({ length: 21 }, () => ({ title: "x" }));
    expect(() => parseCompetitionRoundsInput({ rounds: many })).toThrow(/at most/);
  });

  it("requires a title on each round", () => {
    expect(() => parseCompetitionRoundsInput({ rounds: [{ title: "  " }] })).toThrow(
      /title is required/,
    );
  });

  it("rejects an invalid datetime", () => {
    expect(() =>
      parseCompetitionRoundsInput({ rounds: [{ title: "x", startsAt: "not-a-date" }] }),
    ).toThrow(/not a valid datetime/);
  });

  it("rejects endsAt before startsAt", () => {
    expect(() =>
      parseCompetitionRoundsInput({
        rounds: [
          {
            title: "x",
            startsAt: "2026-07-25T13:00:00.000Z",
            endsAt: "2026-07-25T12:00:00.000Z",
          },
        ],
      }),
    ).toThrow(/must not be before/);
  });

  it("allows an empty round list", () => {
    expect(parseCompetitionRoundsInput({ rounds: [] })).toEqual([]);
  });
});

describe("assertRoundsWithinSchedule", () => {
  const window = {
    registrationCloseAt: new Date("2027-03-10T16:59:00.000Z"),
    eventEndAt: new Date("2027-04-01T10:00:00.000Z"),
  };
  const round = (startsAt: string | null, endsAt: string | null = null) => ({
    title: "Babak",
    description: null,
    platformLabel: null,
    startsAt: startsAt === null ? null : new Date(startsAt),
    endsAt: endsAt === null ? null : new Date(endsAt),
  });
  const refusedFields = (
    rounds: ReturnType<typeof round>[],
    bounds: RoundScheduleWindow = window,
  ): string[] => {
    try {
      assertRoundsWithinSchedule(rounds, bounds);
      return [];
    } catch (error) {
      if (!(error instanceof CompetitionRoundsInputError)) throw error;
      expect(error.code).toBe("competition_rounds_outside_schedule");
      return error.details?.fields ?? [];
    }
  };

  it("names every stage date outside the close and the event end, and lets the bounds themselves pass", () => {
    expect({
      onBounds: refusedFields([round("2027-03-10T16:59:00.000Z", "2027-04-01T10:00:00.000Z")]),
      undated: refusedFields([round(null)]),
      outside: refusedFields([
        round("2027-03-20T00:00:00.000Z"),
        round("2027-03-09T00:00:00.000Z", "2027-04-02T00:00:00.000Z"),
      ]),
    }).toEqual({
      onBounds: [],
      undated: [],
      outside: ["rounds.1.startsAt", "rounds.1.endsAt"],
    });
  });

  it("limits nothing on a bound that is not set yet", () => {
    expect(
      refusedFields([round("2020-01-01T00:00:00.000Z", "2099-01-01T00:00:00.000Z")], {
        registrationCloseAt: null,
        eventEndAt: null,
      }),
    ).toEqual([]);
  });
});
