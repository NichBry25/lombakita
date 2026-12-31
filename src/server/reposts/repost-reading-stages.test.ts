// @vitest-environment node

import { describe, expect, it } from "vitest";
import { applyRepostReadingChecks } from "@/server/reposts/repost-reading-checks";
import { readingLeftOutOf } from "@/server/reposts/repost-reading-left-out";
import { buildProposal } from "@/server/reposts/repost-reading-proposal";

// 2026-12 in WIB.
const TODAY = { year: 2026, month: 12 };

const date = (day: number, month: number, year: number) => ({ day, month, year });

const cabang = (title: string, overrides: Record<string, unknown> = {}) => ({
  competition_title: title,
  location_type: "online",
  registration_close: date(20, 1, 2027),
  fee_state: "free",
  fee_waves: [],
  ...overrides,
});

const answerOf = (stages: string[], cabangList = [cabang("Lomba Esai")]) => ({
  competition_name: "Olimpiade Sains Contoh",
  cabang: cabangList,
  stages,
  reading_checks: [] as string[],
});

const stagesOf = (lines: string[], cabangList?: ReturnType<typeof cabang>[]) =>
  buildProposal(answerOf(lines, cabangList), TODAY).stages ?? [];

const notesOf = (lines: string[]) => readingLeftOutOf(answerOf(lines), TODAY);

const stage = (title: string, startDate: string, endDate: string | null = null) => ({
  title,
  startDate,
  endDate,
});

describe("the stages of a reading", () => {
  it("completes a day printed without a year", () => {
    const stages = stagesOf(["Technical Meeting | 0000-12-15 |  | "]);

    expect(stages).toEqual([stage("Technical Meeting", "2026-12-15")]);
  });

  it("puts a last day without a year in the year after a first day it lies before", () => {
    const stages = stagesOf(["Penyisihan | 2027-12-28 | 0000-01-03 | "]);

    expect(stages).toEqual([stage("Penyisihan", "2027-12-28", "2028-01-03")]);
  });

  it("keeps a last day with a printed year before the first day out, with the stage refused", () => {
    const line = "Penyisihan | 2027-02-10 | 2027-02-01 |";

    expect(stagesOf([line])).toEqual([]);
    expect(notesOf([line])).toEqual([
      { kind: "refused_field", text: `Jadwal lain: ${line}`, cabangPosition: null },
    ]);
  });

  it("gives no stage without a readable day, and says so", () => {
    const line = "Final | 2027-02-30 |  |";

    expect(stagesOf([line])).toEqual([]);
    expect(notesOf([line])).toEqual([
      { kind: "no_real_date", text: `Jadwal lain: ${line}`, cabangPosition: null },
    ]);
  });

  it("keeps a stage whose last day is not readable, and says so", () => {
    const line = "Final | 2027-02-10 | 2027-02-30 |";

    expect(stagesOf([line])).toEqual([stage("Final", "2027-02-10")]);
    expect(notesOf([line])).toEqual([
      { kind: "no_real_date", text: `Tanggal selesai: ${line}`, cabangPosition: null },
    ]);
  });

  it("leaves the other stages in when the save refuses one, and says so", () => {
    const refused = "Daftar di https://lomba.example/final | 2027-02-01 |  |";

    const lines = ["Technical Meeting | 2027-01-25 |  |", refused, "Final | 2027-02-10 |  |"];

    expect(stagesOf(lines)).toEqual([
      stage("Technical Meeting", "2027-01-25"),
      stage("Final", "2027-02-10"),
    ]);
    expect(notesOf(lines)).toEqual([
      { kind: "refused_field", text: `Jadwal lain: ${refused}`, cabangPosition: null },
    ]);
  });

  it("drops a second line of the same name and days without a note", () => {
    const lines = ["Final | 2027-02-10 |  | ", "FINAL | 2027-02-10 |  | "];

    expect(stagesOf(lines)).toEqual([stage("Final", "2027-02-10")]);
    expect(notesOf(lines)).toEqual([]);
  });

  it("keeps the 15 earliest of 16 lines, in the order given, and names the one left out", () => {
    const later = "Sesi 16 | 2027-03-16 |  |";
    const earlier = Array.from(
      { length: 15 },
      (_, index) => `Sesi ${index + 1} | 2027-02-${String(index + 1).padStart(2, "0")} |  |`,
    );

    const lines = [later, ...earlier];

    expect(stagesOf(lines).map(({ title }) => title)).toEqual(
      Array.from({ length: 15 }, (_, index) => `Sesi ${index + 1}`),
    );
    expect(notesOf(lines)).toEqual([
      { kind: "refused_field", text: `Jadwal lain: ${later}`, cabangPosition: null },
    ]);
  });

  it("puts the name of its cabang before a stage of one cabang of two", () => {
    const stages = stagesOf(
      ["Final | 2027-02-10 |  | Lomba Esai", "Final Lomba Poster | 2027-02-11 |  | Lomba Poster"],
      [cabang("Lomba Esai"), cabang("Lomba Poster")],
    );

    expect(stages).toEqual([
      stage("Lomba Esai: Final", "2027-02-10"),
      stage("Final Lomba Poster", "2027-02-11"),
    ]);
  });

  it("puts no cabang name before a stage of the only cabang", () => {
    const stages = stagesOf(["Final | 2027-02-10 |  | Lomba Esai"]);

    expect(stages).toEqual([stage("Final", "2027-02-10")]);
  });

  it("drops a line that repeats the closing day, and keeps a final on that day", () => {
    const lines = ["Batas pendaftaran | 2027-01-20 |  | ", "Final | 2027-01-20 |  | "];

    expect(stagesOf(lines)).toEqual([stage("Final", "2027-01-20")]);
    expect(notesOf(lines)).toEqual([]);
  });

  it("keeps a line named for registration on a day no cabang holds", () => {
    const stages = stagesOf(["Daftar ulang pendaftaran | 2027-01-20 |  | "]);

    expect(stages).toHaveLength(1);
  });

  it("takes a disputed stage out, and shows staff both days", () => {
    const answer = {
      ...answerOf(["Final | 2027-02-10 |  | ", "Technical Meeting | 2027-01-25 |  | "]),
      reading_checks: ["differ | stage | Final | poster: 2027-02-10 ; caption: 2027-02-11"],
    };

    const built = buildProposal(answer, TODAY);
    const { proposal, checks } = applyRepostReadingChecks(
      answer,
      built,
      ["poster", "caption"],
      TODAY,
    );

    expect(proposal.stages).toEqual([stage("Technical Meeting", "2027-01-25")]);
    expect(checks).toEqual([
      expect.objectContaining({
        field: "stage",
        stageName: "Final",
        candidates: [
          { source: "poster", value: "2027-02-10" },
          { source: "caption", value: "2027-02-11" },
        ],
      }),
    ]);
  });

  it("takes nothing out for a differ line that names no stage", () => {
    const answer = {
      ...answerOf(["Final | 2027-02-10 |  | "]),
      reading_checks: ["differ | stage | Penyisihan | poster: 2027-02-01 ; caption: 2027-02-02"],
    };

    const built = buildProposal(answer, TODAY);
    const { proposal, checks } = applyRepostReadingChecks(
      answer,
      built,
      ["poster", "caption"],
      TODAY,
    );

    expect(proposal.stages).toEqual([stage("Final", "2027-02-10")]);
    expect(checks).toHaveLength(1);
  });
});
