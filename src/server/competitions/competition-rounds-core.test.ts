// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import {
  assertRoundsWithinSchedule,
  parseCompetitionRoundsInput,
  CompetitionRoundsInputError,
  type RoundScheduleWindow,
} from "@/server/competitions/competition-rounds-core";
import { setCompetitionRoundsForEditor } from "@/server/competitions/competition-rounds-service";
import type { Database } from "@/server/db/client";

// The access, lock and host check reads around the parse of a stage save.
vi.mock("@/server/competitions/competition-access", () => ({
  assertCompetitionAccess: async () => ({
    competition: { id: "comp_1", status: "draft", registrationEndAt: null, eventEndAt: null },
  }),
  assertCompetitionIsHosted: () => {},
  assertCompetitionNotFrozenForOrganizer: () => {},
  assertPublicFieldsUnchangedByRemovedHost: async () => {},
  assertPublishedHostedHasContact: async () => {},
  competitionNotHostedError: () => {},
}));
vi.mock("@/server/competitions/competition-part-edits", () => ({
  readSeenEditedAt: () => null,
  saveUnlessColleagueChangedPart: async (
    _tx: unknown,
    _partSave: unknown,
    write: () => Promise<{ result: unknown }>,
  ) => (await write()).result,
}));
vi.mock("@/server/host-trust/host-check-drafts", () => ({
  assertNoPendingHostCheck: async () => {},
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));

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

const YEAR_SENTENCE = "Periksa tahunnya. Isi tahun antara 2000 dan 2100.";

const yearRefusalOf = (field: string) =>
  expect.objectContaining({
    code: "competition_rounds_invalid_value",
    httpStatus: 400,
    message: YEAR_SENTENCE,
    details: { fields: [field] },
  });

describe("the year of a stage date", () => {
  it.each(["startsAt", "endsAt"])("refuses %s with the year 0202 by its own key", (field) => {
    const rounds = [{ title: "Penyisihan", [field]: "0202-03-10T10:00:00.000Z" }];

    expect(() => parseCompetitionRoundsInput({ rounds })).toThrow(yearRefusalOf(field));
  });

  it.each(["startsAt", "endsAt"] as const)("stores %s with the year 2027", (field) => {
    const rounds = [{ title: "Penyisihan", [field]: "2027-03-10T10:00:00.000Z" }];

    const [round] = parseCompetitionRoundsInput({ rounds });

    expect(round![field]).toEqual(new Date("2027-03-10T10:00:00.000Z"));
  });
});

// A database that takes the whole save, so a save that is not refused reaches the insert.
const writableDatabase = () => {
  const insertedRounds = vi.fn(async () => {});
  const storedRounds = () =>
    Object.assign(Promise.resolve([{ at: null }]), { orderBy: async () => [] });
  const db = {
    select: () => ({ from: () => ({ where: storedRounds }) }),
    delete: () => ({ where: async () => {} }),
    insert: () => ({ values: insertedRounds }),
    transaction: async (work: (tx: unknown) => Promise<void>): Promise<void> => work(db),
  };
  return { db: db as unknown as Database, insertedRounds };
};

describe("the save of the stages", () => {
  const saveStageStarting = (startsAt: string, db: Database) =>
    setCompetitionRoundsForEditor(
      "owner_1",
      "comp_1",
      { rounds: [{ title: "Penyisihan", startsAt }] },
      db,
    );

  it("writes a stage of the year 2027", async () => {
    const { db, insertedRounds } = writableDatabase();

    await saveStageStarting("2027-03-10T10:00:00.000Z", db);

    expect(insertedRounds).toHaveBeenCalledOnce();
  });

  it("writes nothing for a stage of the year 0202", async () => {
    const { db, insertedRounds } = writableDatabase();

    const saved = saveStageStarting("0202-03-10T10:00:00.000Z", db);

    await expect(saved).rejects.toThrow(YEAR_SENTENCE);
    expect(insertedRounds).not.toHaveBeenCalled();
  });
});
