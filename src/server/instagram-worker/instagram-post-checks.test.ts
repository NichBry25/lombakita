// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  latestCloseOf,
  notLombaLineOf,
  skipReasonOf,
  withPostDayAsRegistrationStart,
  withPosterValuesAsDefault,
} from "@/server/instagram-worker/instagram-post-checks";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { CheckedRepostReading, ReadingCheck } from "@/server/reposts/repost-reading-checks";

const NOW = new Date("2026-12-03T03:00:00Z");

const cabang = (overrides: Partial<RepostCabangInput> = {}): RepostCabangInput => ({
  title: "Cabang Uji",
  registrationEnd: { date: "2026-12-20", time: null },
  submissionDeadline: null,
  audience: ["umum"],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  feeState: "free",
  feeBasis: null,
  feeWaves: [],
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: [],
  description: null,
  audienceNotStated: false,
  topicsNotStated: false,
  ...overrides,
});

const closing = (date: string, time: string | null = null) => ({ registrationEnd: { date, time } });

const proposalOf = (
  categories: RepostCabangInput[],
  title = "Olimpiade Sains Contoh",
): RepostInput => ({
  title,
  categories,
});

const checkOf = (overrides: Partial<ReadingCheck>): ReadingCheck => ({
  field: "fee",
  cabangIndex: null,
  cabangLabel: null,
  reason: "sources_differ",
  candidates: [],
  suggestion: null,
  ...overrides,
});

const readingOf = (proposal: RepostInput, checks: ReadingCheck[] = []): CheckedRepostReading => ({
  proposal,
  checks,
  imageCutOff: false,
});

describe("skipReasonOf", () => {
  it("skips a post with no Judul, closed on every cabang, or for schools only", () => {
    expect(skipReasonOf(proposalOf([cabang()], ""), NOW)).toBe("no_title");
    expect(skipReasonOf(proposalOf([cabang()], " !! "), NOW)).toBe("no_title");

    const closed = proposalOf([cabang(closing("2026-11-30")), cabang(closing("2026-12-02"))]);
    expect(skipReasonOf(closed, NOW)).toBe("closed");

    const schoolOnly = proposalOf([
      cabang({ audience: ["sma_smk"] }),
      cabang({ audience: ["smp", "sd"] }),
    ]);
    expect(skipReasonOf(schoolOnly, NOW)).toBe("school_only");
  });

  it("keeps a post open on one cabang, a post with a cabang that states no audience, and a post for students", () => {
    const oneOpen = proposalOf([cabang(closing("2026-12-02")), cabang(closing("2026-12-20"))]);
    expect(skipReasonOf(oneOpen, NOW)).toBeNull();

    const noAudience = proposalOf([cabang({ audience: ["sma_smk"] }), cabang({ audience: [] })]);
    expect(skipReasonOf(noAudience, NOW)).toBeNull();

    const forStudents = proposalOf([cabang({ audience: ["sma_smk", "mahasiswa"] })]);
    expect(skipReasonOf(forStudents, NOW)).toBeNull();

    const closesTonight = proposalOf([cabang(closing("2026-12-03", "23:59"))]);
    expect(skipReasonOf(closesTonight, NOW)).toBeNull();
  });
});

describe("withPosterValuesAsDefault", () => {
  const differing = (
    field: ReadingCheck["field"],
    poster: string,
    other: string,
    cabangIndex: number | null = null,
  ) =>
    checkOf({
      field,
      cabangIndex,
      candidates: [
        { source: "poster", value: poster },
        { source: "caption", value: other },
      ],
    });

  it("puts the poster's value back for dates and links and leaves the rest out", () => {
    const reading = readingOf(proposalOf([cabang({ registrationEnd: null })]), [
      differing("registration_open", "2026-12-01", "2026-12-02"),
      differing("registration_link", "lomba.example", "https://lain.example"),
      differing("registration_close", "2026-12-22", "2026-12-20", 0),
      differing("fee", "50000", "75000", 0),
      checkOf({
        field: "event_end",
        candidates: [
          { source: "caption", value: "2026-12-30" },
          { source: "website", value: "2026-12-31" },
        ],
      }),
    ]);
    const before = structuredClone(reading);

    const result = withPosterValuesAsDefault(reading);

    expect(result.registrationStartDate).toBe("2026-12-01");
    expect(result.registrationUrl).toBe("https://lomba.example");
    expect(result.categories?.[0]?.registrationEnd).toEqual({ date: "2026-12-22", time: null });
    expect(result.eventEndDate).toBeUndefined();
    expect(result.categories?.[0]?.feeState).toBe("free");
    expect(reading).toEqual(before);
  });

  it("leaves a field out when the poster's date is no calendar date", () => {
    const reading = readingOf(proposalOf([cabang()]), [
      differing("registration_open", "2026-02-30", "2026-12-02"),
    ]);

    expect(withPosterValuesAsDefault(reading).registrationStartDate).toBeUndefined();
  });

  it("puts a poster close on every cabang when the check names none", () => {
    const reading = readingOf(
      proposalOf([cabang({ registrationEnd: null }), cabang({ registrationEnd: null })]),
      [differing("registration_close", "2026-12-22", "2026-12-20", null)],
    );

    const ends = withPosterValuesAsDefault(reading).categories?.map(
      (entry) => entry.registrationEnd,
    );

    expect(ends).toEqual([
      { date: "2026-12-22", time: null },
      { date: "2026-12-22", time: null },
    ]);
  });

  it("drops a poster link the repost link check refuses and keeps the reading's own", () => {
    const caption = "https://lomba.example/daftar";
    const overlong = `https://lomba.example/${"a".repeat(2048)}`;
    const cases = [
      { field: "registration_link", poster: "ms-msdt://lomba.example/x" },
      { field: "registration_link", poster: "https://lomba.example/da ftar" },
      { field: "guidebook_link", poster: overlong },
    ] as const;
    for (const { field, poster } of cases) {
      const reading = readingOf({ ...proposalOf([cabang()]), registrationUrl: caption }, [
        differing(field, poster, caption),
      ]);

      const result = withPosterValuesAsDefault(reading);

      expect(result.registrationUrl).toBe(caption);
      expect(result.guidebookUrl).toBeUndefined();
    }

    const accepted = readingOf({ ...proposalOf([cabang()]), registrationUrl: caption }, [
      differing("registration_link", "lomba.example/poster", caption),
    ]);

    expect(withPosterValuesAsDefault(accepted).registrationUrl).toBe(
      "https://lomba.example/poster",
    );
  });
});

describe("withPostDayAsRegistrationStart", () => {
  const openNow = { reading_checks: ["open_now | registration_open | Cabang Uji |"] };
  const postedAt = new Date("2026-12-02T03:00:00Z");

  it("reads open now as the day of the post, never past the latest close", () => {
    const openProposals = [
      proposalOf([cabang(closing("2026-12-20"))]),
      proposalOf([cabang(closing("2026-12-02"))]),
      proposalOf([cabang({ registrationEnd: null })]),
    ];
    for (const proposal of openProposals) {
      const reading = readingOf(proposal);
      const before = structuredClone(reading);

      const result = withPostDayAsRegistrationStart(reading, openNow, postedAt);

      expect(result.proposal.registrationStartDate).toBe("2026-12-02");
      expect(reading).toEqual(before);
    }

    const open = proposalOf([cabang()]);
    const differingStart = checkOf({ field: "registration_open", reason: "sources_differ" });
    const unchangedCases = [
      { reading: readingOf(proposalOf([cabang(closing("2026-12-01"))])), answer: openNow },
      { reading: readingOf({ ...open, registrationStartDate: "2026-11-10" }), answer: openNow },
      { reading: readingOf(open, [differingStart]), answer: openNow },
      { reading: readingOf(open), answer: { reading_checks: [] } },
    ];
    for (const { reading, answer } of unchangedCases) {
      expect(withPostDayAsRegistrationStart(reading, answer, postedAt)).toBe(reading);
    }
  });
});

describe("latestCloseOf", () => {
  it("gives the latest cabang close, or null with none", () => {
    const proposal = proposalOf([cabang(closing("2026-12-10")), cabang(closing("2026-12-20"))]);

    expect(latestCloseOf(proposal)).toEqual(new Date("2026-12-20T16:59:00Z"));
    expect(latestCloseOf(proposalOf([cabang({ registrationEnd: null })]))).toBeNull();
    expect(latestCloseOf({ title: "x" })).toBeNull();
  });
});

describe("notLombaLineOf", () => {
  const lineOf = (line: unknown) => notLombaLineOf({ reading_checks: [line] });

  it("reads a not_lomba line of the whole post with each of the four reasons", () => {
    for (const reason of ["no_entry", "not_judged", "no_winners", "no_prize"]) {
      expect(lineOf(`not_lomba | | | ${reason}`)).toEqual({ reason });
    }
    expect(lineOf("  NOT_LOMBA | | | No_Prize ")).toEqual({ reason: "no_prize" });
  });

  it("ignores a not_lomba line that names a cabang, a short line and every other line", () => {
    const ignored = [
      "not_lomba | | Cabang A | no_prize",
      "not_lomba",
      "not_lomba | | no_prize",
      "watermark | | | image 1",
      42,
    ];

    for (const line of ignored) {
      expect(lineOf(line)).toBeNull();
    }
    expect(notLombaLineOf({ reading_checks: "not_lomba | | | no_prize" })).toBeNull();
    expect(notLombaLineOf(null)).toBeNull();
  });

  it("reads a reason that is none of the four as unreadable", () => {
    const unreadable = ["not_lomba | | | none", "not_lomba | | |", "not_lomba | | | no_prize | x"];

    for (const line of unreadable) {
      expect(lineOf(line)).toBe("unreadable_reason");
    }
  });
});
