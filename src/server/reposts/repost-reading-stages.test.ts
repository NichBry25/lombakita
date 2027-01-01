// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  applyRepostReadingChecks,
  checkedReadingOfAnswer,
} from "@/server/reposts/repost-reading-checks";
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

// The fields of an entry that a note is made of.
const notesOf = (lines: string[]) =>
  readingLeftOutOf(answerOf(lines), TODAY).map(({ kind, text, cabangPosition }) => ({
    kind,
    text,
    cabangPosition,
  }));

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
      {
        kind: "refused_field",
        text: "Jadwal lain: Penyisihan · 2027-02-10 · 2027-02-01",
        cabangPosition: null,
      },
    ]);
  });

  it("gives no stage without a readable day, and says so", () => {
    const line = "Final | 2027-02-30 |  |";

    expect(stagesOf([line])).toEqual([]);
    expect(notesOf([line])).toEqual([
      { kind: "no_real_date", text: "Jadwal lain: Final · 2027-02-30", cabangPosition: null },
    ]);
  });

  it("keeps a stage whose last day is not readable, and says so", () => {
    const line = "Final | 2027-02-10 | 2027-02-30 |";

    expect(stagesOf([line])).toEqual([stage("Final", "2027-02-10")]);
    expect(notesOf([line])).toEqual([
      {
        kind: "no_real_date",
        text: "Tanggal selesai: Final · 2027-02-10 · 2027-02-30",
        cabangPosition: null,
      },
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
      {
        kind: "refused_field",
        text: "Jadwal lain: Daftar di https://lomba.example/final · 2027-02-01",
        cabangPosition: null,
      },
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
      {
        kind: "refused_field",
        text: "Jadwal lain: Sesi 16 · 2027-03-16",
        cabangPosition: null,
      },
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
    const stages = stagesOf(["Batas pendaftaran | 2027-01-19 |  | "]);

    expect(stages).toEqual([stage("Batas pendaftaran", "2027-01-19")]);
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

// A cabang that holds every date a post can print twice.
const dated = (title: string, overrides: Record<string, unknown> = {}) =>
  cabang(title, {
    registration_open: date(1, 12, 2026),
    submission_deadline: date(25, 1, 2027),
    result_date: date(20, 2, 2027),
    ...overrides,
  });

describe("a line on a day a cabang holds", () => {
  it.each([
    ["Grand Final dan Pengumuman Juara", "2027-02-20"],
    ["Technical Meeting dan Penutupan Pendaftaran", "2027-01-20"],
    ["Batas pembayaran pendaftaran", "2027-01-20"],
    ["Seminar Nasional dan Pengumuman Pemenang", "2027-02-20"],
    ["Penjurian & Pengumuman", "2027-02-20"],
    ["Registrasi dan Technical Meeting", "2026-12-01"],
    ["Technical Meeting & Pengumpulan Karya", "2027-01-25"],
  ])("is a stage when it says more than the date: %s", (name, day) => {
    const stages = stagesOf([`${name} | ${day} |  | `], [dated("Lomba Esai")]);

    expect(stages).toEqual([stage(name, day)]);
  });

  it.each([
    ["Batas akhir pendaftaran", "2027-01-20"],
    ["Pembukaan Pendaftaran", "2026-12-01"],
    ["Pengumuman Juara", "2027-02-20"],
    ["Batas pengumpulan karya Lomba Esai", "2027-01-25"],
  ])("is no stage when it says only which date: %s", (name, day) => {
    const stages = stagesOf([`${name} | ${day} |  | `], [dated("Lomba Esai")]);

    expect(stages).toEqual([]);
  });

  it("is judged against the cabang whose title stands in its name", () => {
    const cabangList = [
      dated("Lomba Esai"),
      dated("Lomba Poster", { result_date: date(22, 2, 2027) }),
    ];

    const stages = stagesOf(["Pengumuman Lomba Poster | 2027-02-20 |  | "], cabangList);

    expect(stages).toEqual([stage("Pengumuman Lomba Poster", "2027-02-20")]);
  });

  it("is judged against every cabang when it names none", () => {
    const poster = dated("Lomba Poster", { result_date: date(22, 2, 2027) });
    const line = "Pengumuman | 2027-02-20 |  | ";

    const heldByOne = stagesOf([line], [dated("Lomba Esai"), poster]);
    const heldByBoth = stagesOf([line], [dated("Lomba Esai"), dated("Lomba Poster")]);

    expect(heldByOne).toEqual([stage("Pengumuman", "2027-02-20")]);
    expect(heldByBoth).toEqual([]);
  });
});

describe("the cabang and the name of a line", () => {
  const two = [cabang("Poster Pelajar"), cabang("Poster Umum")];

  it("puts a written cabang that fits several or none before the name", () => {
    const lines = ["Final | 2027-02-10 |  | Poster", "Babak Akhir | 2027-02-11 |  | Fotografi"];

    expect(stagesOf(lines, two)).toEqual([
      stage("Poster: Final", "2027-02-10"),
      stage("Fotografi: Babak Akhir", "2027-02-11"),
    ]);
  });

  it("names the one cabang a shorter written name fits", () => {
    const stages = stagesOf(
      ["Final | 2027-02-10 |  | Esai"],
      [cabang("Lomba Esai"), cabang("Lomba Poster")],
    );

    expect(stages).toEqual([stage("Lomba Esai: Final", "2027-02-10")]);
  });

  it("keeps the bars of a cabang title", () => {
    const stages = stagesOf(
      ["Final | 2027-02-10 |  | Esai | Umum"],
      [cabang("Esai | Umum"), cabang("Poster")],
    );

    expect(stages).toEqual([stage("Esai | Umum: Final", "2027-02-10")]);
  });

  it("reads a printed last day with no first day as the day of the stage", () => {
    const stages = stagesOf(["Final |  | 2027-02-10 |"]);

    expect(stages).toEqual([stage("Final", "2027-02-10")]);
  });
});

describe("a day without a year in a post of January", () => {
  const JANUARY = { year: 2027, month: 1 };
  const opensInDecember = [dated("Lomba Esai", { registration_open: date(15, 12, 0) })];
  const inJanuary = (lines: string[]) =>
    buildProposal(answerOf(lines, opensInDecember), JANUARY).stages ?? [];

  it("takes the year before for a day after every date of the cabang", () => {
    const lines = [
      "Pendaftaran | 0000-12-15 | 0000-01-20 | ",
      "Technical Meeting | 0000-12-18 |  | ",
    ];

    expect(inJanuary(lines)).toEqual([stage("Technical Meeting", "2026-12-18")]);
  });

  it("keeps the coming year when the year before lies long before the opening", () => {
    const stages = inJanuary(["Final | 0000-06-01 |  | "]);

    expect(stages).toEqual([stage("Final", "2027-06-01")]);
  });

  it("takes the year before for a day shortly ahead of the opening", () => {
    const stages = inJanuary(["Final | 0000-12-01 |  | "]);

    expect(stages).toEqual([stage("Final", "2026-12-01")]);
  });

  it("takes the year before for a day when the cabang holds only a close in January", () => {
    const cabangList = [cabang("Lomba Esai", { registration_close: date(10, 1, 2027) })];
    const answer = answerOf(["Technical Meeting | 0000-12-18 |  | "], cabangList);

    const stages = buildProposal(answer, JANUARY).stages;

    expect(stages).toEqual([stage("Technical Meeting", "2026-12-18")]);
  });
});

describe("a day without a year shortly before the dates of the cabang", () => {
  const openInDecember = cabang("Lomba Esai", {
    registration_open: date(1, 12, 2026),
    result_date: date(20, 2, 2027),
  });

  it("takes the year before for a day shortly ahead of the opening", () => {
    const stages = stagesOf(["Sosialisasi | 0000-11-20 |  | "], [openInDecember]);

    expect(stages).toEqual([stage("Sosialisasi", "2026-11-20")]);
  });

  it("stays in the coming year when it lies nearer behind the dates than ahead of them", () => {
    const longOpen = cabang("Lomba Esai", {
      registration_open: date(1, 12, 2026),
      registration_close: date(1, 11, 2027),
    });

    const stages = stagesOf(["Final | 0000-11-15 |  | "], [longOpen]);

    expect(stages).toEqual([stage("Final", "2027-11-15")]);
  });

  it("leaves a later awards date in order beside such a stage", () => {
    const answer = {
      ...answerOf(["Sosialisasi | 0000-11-20 |  | "], [openInDecember]),
      awarding_date: date(25, 2, 2027),
    };

    const { proposal, checks } = checkedReadingOfAnswer(answer, ["poster"], TODAY);

    expect(checks).toEqual([]);
    expect(proposal.stages?.[0]).toEqual(stage("Sosialisasi", "2026-11-20"));
  });
});

describe("a day without a year ahead of every date of the cabang", () => {
  const JANUARY = { year: 2027, month: 1 };
  const opensAndCloses = (opens: ReturnType<typeof date>, closes: ReturnType<typeof date>) => [
    cabang("Lomba Esai", { registration_open: opens, registration_close: closes }),
  ];
  const opensInJanuary = opensAndCloses(date(10, 1, 2027), date(28, 2, 2027));
  const januaryReadingOf = (lines: string[]) => {
    const answer = answerOf(lines, opensInJanuary);
    const stages = buildProposal(answer, JANUARY).stages;
    return { stages, told: readingLeftOutOf(answer, JANUARY) };
  };
  const yearNote = (text: string, { title, startDate }: ReturnType<typeof stage>) => ({
    kind: "year_to_check",
    text,
    cabangPosition: null,
    stageWithYearToCheck: { title, startDate },
  });

  it.each([
    [
      "Final | 0000-11-15 |  | ",
      opensInJanuary,
      stage("Final", "2027-11-15"),
      "Final, 15 November 2027",
    ],
    [
      "Grand Final | 0000-10-20 | 0000-10-22 | ",
      opensAndCloses(date(5, 1, 2027), date(31, 3, 2027)),
      stage("Grand Final", "2027-10-20", "2027-10-22"),
      "Grand Final, 20 Oktober 2027",
    ],
  ])(
    "keeps a late final of a January post in its year, and tells staff: %s",
    (line, cabangList, expected, note) => {
      const answer = answerOf([line], cabangList);

      expect(buildProposal(answer, JANUARY).stages).toEqual([expected]);
      expect(readingLeftOutOf(answer, JANUARY)).toEqual([yearNote(note, expected)]);
    },
  );

  const MARCH = { year: 2027, month: 3 };
  const MAY = { year: 2027, month: 5 };

  it.each([
    [
      "Sosialisasi | 0000-01-20 |  | ",
      MARCH,
      cabang("Lomba Esai", {
        registration_open: date(1, 2, 2027),
        registration_close: date(31, 3, 2027),
      }),
      stage("Sosialisasi", "2028-01-20"),
      "Sosialisasi, 20 Januari 2028",
    ],
    [
      "Pendaftaran Gelombang 1 | 0000-01-10 | 0000-01-31 | ",
      MARCH,
      cabang("Lomba Esai", { registration_close: date(31, 3, 2027) }),
      stage("Pendaftaran Gelombang 1", "2028-01-10", "2028-01-31"),
      "Pendaftaran Gelombang 1, 10 Januari 2028",
    ],
    [
      "Launching | 0000-03-15 |  | ",
      MAY,
      cabang("Lomba Esai", {
        registration_open: date(1, 4, 2027),
        registration_close: date(31, 5, 2027),
      }),
      stage("Launching", "2028-03-15"),
      "Launching, 15 Maret 2028",
    ],
  ])(
    "keeps the later year when the month of the post keeps the year before out: %s",
    (line, postMonth, held, expected, note) => {
      const answer = answerOf([line], [held]);

      expect(buildProposal(answer, postMonth).stages).toEqual([expected]);
      expect(readingLeftOutOf(answer, postMonth)).toEqual([yearNote(note, expected)]);
    },
  );

  it("tells nothing for a day among the dates held", () => {
    const cabangList = opensAndCloses(date(15, 12, 2026), date(20, 1, 2027));
    const answer = answerOf(["Technical Meeting | 0000-12-18 |  | "], cabangList);

    expect(buildProposal(answer, JANUARY).stages).toEqual([
      stage("Technical Meeting", "2026-12-18"),
    ]);
    expect(readingLeftOutOf(answer, JANUARY)).toEqual([]);
  });

  it("tells nothing for a final two weeks behind the close", () => {
    const cabangList = opensAndCloses(date(1, 12, 2026), date(20, 1, 2027));
    const answer = answerOf(["Final | 0000-02-03 |  | "], cabangList);

    expect(buildProposal(answer, TODAY).stages).toEqual([stage("Final", "2027-02-03")]);
    expect(readingLeftOutOf(answer, TODAY)).toEqual([]);
  });

  it("tells nothing for a day with a printed year", () => {
    const answer = answerOf(["Final | 2027-11-15 |  | "], opensInJanuary);

    expect(buildProposal(answer, JANUARY).stages).toEqual([stage("Final", "2027-11-15")]);
    expect(readingLeftOutOf(answer, JANUARY)).toEqual([]);
  });

  it("takes the year before in a December post, and tells staff once", () => {
    const answer = answerOf(
      ["Sosialisasi | 0000-11-20 |  | ", "Sosialisasi | 0000-11-20 |  | "],
      opensAndCloses(date(1, 12, 2026), date(20, 1, 2027)),
    );

    const expected = stage("Sosialisasi", "2026-11-20");
    expect(buildProposal(answer, TODAY).stages).toEqual([expected]);
    expect(readingLeftOutOf(answer, TODAY)).toEqual([
      yearNote("Sosialisasi, 20 November 2026", expected),
    ]);
  });

  it("takes the year before in a January post, and tells staff", () => {
    const { stages, told } = januaryReadingOf(["Technical Meeting | 0000-12-18 |  | "]);

    const expected = stage("Technical Meeting", "2026-12-18");
    expect(stages).toEqual([expected]);
    expect(told).toEqual([yearNote("Technical Meeting, 18 Desember 2026", expected)]);
  });

  it.each([
    ["90 days ahead", date(18, 2, 2027), "2026-11-20"],
    ["91 days ahead", date(19, 2, 2027), "2027-11-20"],
  ])("judges a day %s of the dates", (_, opens, day) => {
    const cabangList = opensAndCloses(opens, date(28, 2, 2027));

    const stages = stagesOf(["Sosialisasi | 0000-11-20 |  | "], cabangList);

    expect(stages).toEqual([stage("Sosialisasi", day)]);
  });

  it.each([
    ["0000-12-31", "2026-12-31"],
    ["0000-11-30", "2027-11-30"],
  ])("judges %s of a January post by its month", (written, day) => {
    const { stages } = januaryReadingOf([`Technical Meeting | ${written} |  | `]);

    expect(stages).toEqual([stage("Technical Meeting", day)]);
  });

  it("gives no note on a stage the save refuses", () => {
    const { told } = januaryReadingOf(["Daftar di https://lomba.example/tm | 0000-12-18 |  | "]);

    expect(told.map(({ kind }) => kind)).toEqual(["refused_field"]);
  });
});

describe("a line whose name joins two things", () => {
  const debate = dated("Debat", { submission_deadline: undefined });

  it.each([
    [
      "Pendaftaran dan Pengumpulan Karya",
      "2026-12-01",
      "2027-01-20",
      dated("Lomba Esai", { submission_deadline: undefined }),
    ],
    [
      "Pengumpulan Karya dan Pengumuman Juara",
      "2027-02-20",
      "",
      dated("Lomba Esai", { submission_deadline: undefined }),
    ],
    ["Lomba Debat dan Pengumuman Juara", "2027-02-20", "", debate],
    ["Cerdas Cermat & Pengumuman Pemenang", "2027-02-20", "", dated("Cerdas Cermat")],
    ["Sains dan Teknologi dan Pengumuman Juara", "2027-02-20", "", dated("Sains dan Teknologi")],
    ["Pengumuman Juara dan Lomba Debat", "2027-02-20", "", debate],
  ])("is a stage: %s", (name, firstDay, lastDay, held) => {
    const stages = stagesOf([`${name} | ${firstDay} | ${lastDay} | `], [held]);

    expect(stages).toEqual([stage(name, firstDay, lastDay === "" ? null : lastDay)]);
  });

  it.each([
    ["Pengumuman Lomba Debat", "2027-02-20", "", debate],
    ["Pengumuman Juara dan Pemenang", "2027-02-20", "", debate],
    ["Pembukaan dan Penutupan Pendaftaran", "2026-12-01", "2027-01-20", debate],
    ["Pengumuman Sains dan Teknologi", "2027-02-20", "", dated("Sains dan Teknologi")],
  ])("is no stage: %s", (name, firstDay, lastDay, held) => {
    const stages = stagesOf([`${name} | ${firstDay} | ${lastDay} | `], [held]);

    expect(stages).toEqual([]);
  });

  it.each([
    ["Pendaftaran Esai & Poster", "2026-12-01", "2027-01-20"],
    ["Pengumpulan Karya Esai dan Poster", "2027-01-25", ""],
    ["Pengumuman Juara Lomba Esai dan Lomba Poster", "2027-02-20", ""],
  ])("is no stage for two cabang that both hold the days: %s", (name, firstDay, lastDay) => {
    const cabangList = [dated("Esai"), dated("Poster")];

    const stages = stagesOf([`${name} | ${firstDay} | ${lastDay} | `], cabangList);

    expect(stages).toEqual([]);
  });

  it.each([
    ["Pengumuman Esai & Lomba Cerdas Cermat", "2027-02-20"],
    ["Pengumpulan Esai & Lomba Cerdas Cermat", "2027-01-25"],
  ])("is a stage when only a later piece says lomba: %s", (name, day) => {
    const cabangList = [dated("Esai"), dated("Cerdas Cermat")];

    const stages = stagesOf([`${name} | ${day} |  | `], cabangList);

    expect(stages).toEqual([stage(name, day)]);
  });
});

describe("a written cabang that reads as every cabang", () => {
  const line = "Final | 2027-02-10 |  | Semua Kategori";

  it("names the cabang that has it as its title", () => {
    const stages = stagesOf([line], [cabang("Semua Kategori"), cabang("Pelajar")]);

    expect(stages).toEqual([stage("Semua Kategori: Final", "2027-02-10")]);
  });

  it("names no cabang when no cabang has that title", () => {
    const stages = stagesOf([line], [cabang("Umum"), cabang("Pelajar")]);

    expect(stages).toEqual([stage("Final", "2027-02-10")]);
  });
});

describe("the cabang a line of a stage names, with one cabang", () => {
  it("stands in front of the name when it does not fit that cabang", () => {
    const lines = ["Final | 2027-02-10 |  | SMA", "Final | 2027-02-10 |  | SMP"];

    expect(stagesOf(lines)).toEqual([
      stage("SMA: Final", "2027-02-10"),
      stage("SMP: Final", "2027-02-10"),
    ]);
  });

  it.each(["Lomba Esai", "Esai", "Olimpiade Sains Contoh", "-"])(
    "adds nothing when the line writes '%s'",
    (written) => {
      const stages = stagesOf([`Final | 2027-02-10 |  | ${written}`]);

      expect(stages).toEqual([stage("Final", "2027-02-10")]);
    },
  );

  it.each(["Semua cabang", "Semua", "All categories"])(
    "adds nothing for '%s', with one cabang and with two",
    (written) => {
      const line = `Final | 2027-02-10 |  | ${written}`;
      const two = [cabang("Lomba Esai"), cabang("Lomba Poster")];

      expect(stagesOf([line])).toEqual([stage("Final", "2027-02-10")]);
      expect(stagesOf([line], two)).toEqual([stage("Final", "2027-02-10")]);
    },
  );

  it("adds nothing when the name of the stage already holds it", () => {
    const stages = stagesOf(["Final SMA | 2027-02-10 |  | SMA"]);

    expect(stages).toEqual([stage("Final SMA", "2027-02-10")]);
  });
});
