// @vitest-environment node

import { describe, expect, it } from "vitest";
import { readingOfOpenCabang } from "@/server/instagram-worker/instagram-open-cabang";
import {
  skipReasonOf,
  withPosterValuesAsDefault,
} from "@/server/instagram-worker/instagram-post-checks";
import {
  checkedReadingOfAnswer,
  type ReadingCheck,
  type ReadingSource,
} from "@/server/reposts/repost-reading-checks";

const NOW = new Date("2026-12-03T03:00:00Z");
const TODAY = { year: 2026, month: 12 };
const NOT_PRINTED = { day: 0, month: 0, year: 0 };
const SENT_SOURCES: ReadingSource[] = ["poster", "caption"];
const EVENT_NAME = "Lomba Contoh Nasional";

const dateOf = (day: number, month: number, year = 2026) => ({ day, month, year });

const stockCabang = {
  competition_title: "Cabang Uji",
  registration_link: "",
  guidebook_link: "",
  contacts: [],
  location_type: "online",
  city: "",
  registration_open: NOT_PRINTED,
  registration_close: dateOf(20, 12),
  registration_close_time: "",
  event_start: NOT_PRINTED,
  event_end: NOT_PRINTED,
  submission_deadline: NOT_PRINTED,
  result_date: NOT_PRINTED,
  audience: ["umum"],
  mode: "individual",
  team_min: null,
  team_max: null,
  fee_state: "free",
  fee_waves: [],
  fee_basis: "",
  prize_total_idr: null,
  prize_first_idr: null,
  topics: ["olympiad"],
  description: "",
};

const cabangOf = (title: string, overrides: Record<string, unknown> = {}) => ({
  ...stockCabang,
  competition_title: title,
  ...overrides,
});

const closedOn1December = { registration_close: dateOf(1, 12) };

const answerOf = (
  cabang: unknown[],
  readingChecks: string[] = [],
  competitionName = EVENT_NAME,
) => ({
  competition_name: competitionName,
  organizer_name: "",
  source_account: "",
  organizer_website: "",
  cabang,
  reading_checks: readingChecks,
});

const readOf = (answer: Record<string, unknown>) => ({
  answer,
  sentSources: SENT_SOURCES,
  yearReference: TODAY,
  reading: checkedReadingOfAnswer(answer, SENT_SOURCES, TODAY),
});

const titlesOf = (proposal: { categories?: Array<{ title: string }> }): string[] =>
  (proposal.categories ?? []).map((category) => category.title);

const labelsOf = (checks: ReadingCheck[]): Array<string | null> =>
  checks.map((check) => check.cabangLabel);

describe("readingOfOpenCabang", () => {
  it("takes the shared fields from the open cabang only", () => {
    const closedCabang = cabangOf("Cabang A", {
      ...closedOn1December,
      registration_link: "https://a.example/daftar",
      contacts: [{ name: "Panitia A", phone: "0811-1111-1111", role: "Ketua" }],
      location_type: "offline",
      city: "Bandung",
      registration_open: dateOf(1, 11),
      event_start: dateOf(10, 1, 2027),
      event_end: dateOf(31, 1, 2027),
      result_date: dateOf(20, 2, 2027),
    });
    const openCabang = cabangOf("Cabang B", {
      registration_link: "https://b.example/daftar",
      contacts: [{ name: "Panitia B", phone: "0822-2222-2222", role: "Ketua" }],
      location_type: "offline",
      city: "Surabaya",
      registration_open: dateOf(2, 11),
      event_start: dateOf(15, 1, 2027),
      event_end: dateOf(16, 1, 2027),
      result_date: dateOf(25, 1, 2027),
    });
    const read = readOf(answerOf([closedCabang, openCabang]));

    const { proposal } = readingOfOpenCabang(read, NOW).reading;

    expect(read.reading.proposal.categories?.[0]?.registrationUrl).toBe("https://a.example/daftar");
    expect(proposal.contacts?.map((contact) => contact.name)).toEqual(["Panitia B"]);
    expect(proposal.categories?.[0]).toMatchObject({
      registrationUrl: "https://b.example/daftar",
      location: "offline",
      locationCity: "Surabaya",
      registrationStartDate: "2026-11-02",
      eventStartDate: null,
      eventEndDate: null,
      resultAnnouncementDate: "2027-01-25",
    });
    expect(titlesOf(proposal)).toEqual(["Cabang B"]);
  });

  it("drops the check lines that name only closed cabang", () => {
    const answer = answerOf(
      [
        cabangOf("Cabang A", closedOn1December),
        cabangOf("Cabang B"),
        cabangOf("Esai", { ...closedOn1December, description: "Esai untuk SMA" }),
        cabangOf("Esai", { ...closedOn1December, description: "Esai untuk mahasiswa" }),
        cabangOf("Poster"),
      ],
      [
        "differ | fee | Cabang A | poster: 50000 ; caption: 75000",
        "differ | fee | Cabang B | poster: 60000 ; caption: 80000",
        "differ | prize_total | | poster: 1000000 ; caption: 2000000",
        "differ | fee | Esai | poster: 40000 ; caption: 45000",
        "differ | fee | Poster | poster: 30000 ; caption: 35000",
      ],
    );
    const read = readOf(answer);

    const { proposal, checks } = readingOfOpenCabang(read, NOW).reading;

    expect(labelsOf(read.reading.checks)).toEqual(
      expect.arrayContaining(["Cabang A", "Esai", "Cabang B", "Poster"]),
    );
    expect(titlesOf(proposal)).toEqual(["Cabang B", "Poster"]);
    expect(labelsOf(checks)).not.toContain("Cabang A");
    expect(labelsOf(checks)).not.toContain("Esai");
    const feeCheckOf = (label: string) =>
      checks.find((check) => check.field === "fee" && check.cabangLabel === label);
    expect(feeCheckOf("Cabang B")?.cabangIndex).toBe(0);
    expect(feeCheckOf("Poster")?.cabangIndex).toBe(1);
    const prizeCheck = checks.find((check) => check.field === "prize_total");
    expect(prizeCheck?.cabangIndex).toBeNull();
  });

  it("keeps a line that names no cabang of the post", () => {
    const answer = answerOf(
      [cabangOf("Cabang A", closedOn1December), cabangOf("Cabang B")],
      ["differ | fee | Lomba Entah | poster: 40000 ; caption: 45000"],
    );

    const { checks } = readingOfOpenCabang(readOf(answer), NOW).reading;

    expect(labelsOf(checks)).toEqual(["Lomba Entah"]);
  });

  it("fits a shorter name in a line to the title that holds it", () => {
    const poster = cabangOf("Lomba Poster", {
      fee_state: "stated",
      fee_waves: [{ amount_idr: 50000, until: NOT_PRINTED }],
      fee_basis: "per_person",
    });
    const answer = answerOf(
      [cabangOf("Lomba Esai", closedOn1December), poster],
      ["differ | fee | Esai | poster: 40000 ; caption: 45000"],
    );
    const read = readOf(answer);

    const { proposal, checks } = readingOfOpenCabang(read, NOW).reading;

    expect(read.reading.proposal.categories?.[1]?.feeState).toBeNull();
    expect(checks.filter((check) => check.field === "fee")).toEqual([]);
    expect(titlesOf(proposal)).toEqual(["Lomba Poster"]);
    expect(proposal.categories?.[0]?.feeState).toBe("stated");
    expect(proposal.categories?.[0]?.feeWaves).toEqual([
      { amount: 50000, endsOn: null, name: null },
    ]);
  });

  it("judges the close the poster states", () => {
    const answer = answerOf(
      [cabangOf("Cabang A"), cabangOf("Cabang B")],
      ["differ | registration_close | Cabang A | poster: 2026-12-02 ; caption: 2026-12-20"],
    );

    const { proposal, checks } = readingOfOpenCabang(readOf(answer), NOW).reading;

    expect(titlesOf(proposal)).toEqual(["Cabang B"]);
    expect(checks).toEqual([]);
  });

  it("a poster close for closed cabang of one name leaves the open cabang open", () => {
    const answer = answerOf(
      [
        cabangOf("Esai", {
          ...closedOn1December,
          description: "Esai untuk SMA",
          audience: ["sma"],
        }),
        cabangOf("Esai", {
          ...closedOn1December,
          description: "Esai untuk mahasiswa",
          audience: ["mahasiswa"],
        }),
        cabangOf("Poster"),
      ],
      ["differ | registration_close | Esai | poster: 2026-12-01 ; caption: 2026-12-02"],
    );
    const read = readOf(answer);

    const result = readingOfOpenCabang(read, NOW).reading;

    expect(skipReasonOf(withPosterValuesAsDefault(read.reading), NOW)).toBe("closed");
    expect(titlesOf(result.proposal)).toEqual(["Poster"]);
    expect(skipReasonOf(withPosterValuesAsDefault(result), NOW)).toBeNull();
  });

  it("keeps the title of the one open cabang named after the event", () => {
    const answer = answerOf([
      cabangOf(EVENT_NAME, { ...closedOn1December, description: "Babak penyisihan" }),
      cabangOf(EVENT_NAME, { description: "Babak final" }),
    ]);
    const read = readOf(answer);

    const { proposal, checks } = readingOfOpenCabang(read, NOW).reading;

    expect(read.reading.checks.map((check) => check.field)).toContain("competition_title");
    expect(titlesOf(proposal)).toEqual([EVENT_NAME]);
    expect(checks.filter((check) => check.field === "competition_title")).toEqual([]);
  });

  it("keeps a cabang that prints no close", () => {
    const answer = answerOf([
      cabangOf("Cabang A", closedOn1December),
      cabangOf("Cabang B"),
      cabangOf("Cabang C", { registration_close: NOT_PRINTED }),
    ]);

    const { proposal } = readingOfOpenCabang(readOf(answer), NOW).reading;

    expect(titlesOf(proposal)).toEqual(["Cabang B", "Cabang C"]);
  });

  it("returns the reading it was given when every cabang is closed, none is closed or there is none", () => {
    const everyClosed = readOf(
      answerOf([
        cabangOf("Cabang A", closedOn1December),
        cabangOf("Cabang B", { registration_close: dateOf(2, 12) }),
      ]),
    );
    const noneClosed = readOf(
      answerOf([
        cabangOf("Cabang A", { description: "Babak penyisihan" }),
        cabangOf("Cabang B", { description: "Babak final" }),
      ]),
    );
    const noCabang = readOf(answerOf([]));

    expect(readingOfOpenCabang(everyClosed, NOW).reading).toBe(everyClosed.reading);
    expect(readingOfOpenCabang(noneClosed, NOW).reading).toBe(noneClosed.reading);
    expect(readingOfOpenCabang(noCabang, NOW).reading).toBe(noCabang.reading);
    expect(skipReasonOf(everyClosed.reading.proposal, NOW)).toBe("closed");
  });

  it("drops an open now line that names only a closed cabang", () => {
    const lineForA = "open_now | registration_open | Cabang A |";
    const lineForB = "open_now | registration_open | Cabang B |";
    const answer = answerOf(
      [cabangOf("Cabang A", closedOn1December), cabangOf("Cabang B")],
      [lineForA, lineForB],
    );
    const before = structuredClone(answer);

    const result = readingOfOpenCabang(readOf(answer), NOW);

    expect(result.answer).toMatchObject({ reading_checks: [lineForB] });
    expect(result.answer).toMatchObject({ cabang: [{ competition_title: "Cabang B" }] });
    expect(answer).toEqual(before);
  });

  it("does not change the answer", () => {
    const answer = answerOf(
      [cabangOf("Cabang A", closedOn1December), cabangOf("Cabang B")],
      [
        "differ | fee | Cabang A | poster: 50000 ; caption: 75000",
        "differ | fee | Cabang B | poster: 60000 ; caption: 80000",
      ],
    );
    const before = structuredClone(answer);

    readingOfOpenCabang(readOf(answer), NOW);

    expect(answer).toEqual(before);
  });

  it.each([
    ["the closed", "2027-02-10", []],
    [
      "the open",
      "2027-02-12",
      ["differ | stage | Final | poster: 2027-02-12 ; caption: 0000-02-13"],
    ],
  ])("drops a stage line with the stage of %s cabang it disputes", (_, day, keptLines) => {
    const line = `differ | stage | Final | poster: ${day} ; caption: 0000-02-13`;
    const answer = {
      ...answerOf([cabangOf("Cabang A", closedOn1December), cabangOf("Cabang B")], [line]),
      stages: ["Final | 2027-02-10 |  | Cabang A", "Final | 2027-02-12 |  | Cabang B"],
    };

    const result = readingOfOpenCabang(readOf(answer), NOW);

    expect(result.answer).toMatchObject({
      stages: ["Final | 2027-02-12 |  | Cabang B"],
      reading_checks: keptLines,
    });
  });

  it("drops the stage line of a closed level, and keeps one whose cabang part is only a sign", () => {
    const answer = {
      ...answerOf([cabangOf("Lomba SMA", closedOn1December), cabangOf("Lomba SMP")]),
      stages: [
        "Final | 2027-02-10 |  | SMA",
        "Final | 2027-02-10 |  | SMP",
        "Penyisihan | 2027-02-01 |  | -",
      ],
    };

    const result = readingOfOpenCabang(readOf(answer), NOW);

    expect(result.answer).toMatchObject({
      stages: ["Final | 2027-02-10 |  | SMP", "Penyisihan | 2027-02-01 |  | -"],
    });
    expect(result.reading.proposal.stages?.map(({ title }) => title)).toEqual([
      "Final",
      "Penyisihan",
    ]);
  });
});
