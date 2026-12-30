// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  latestCloseOf,
  collectionNamesOf,
  isPriceReadInFull,
  isPriceWithoutAmount,
  isPrizeForWinners,
  notLombaLineOf,
  oneSchoolTextOf,
  skipReasonOf,
  withPostDayAsRegistrationStart,
  withPosterValuesAsDefault,
} from "@/server/instagram-worker/instagram-post-checks";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import {
  checkedReadingOfAnswer,
  type CheckedRepostReading,
  type ReadingCheck,
} from "@/server/reposts/repost-reading-checks";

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
  const oneSchool = { reading_checks: ["one_school | | | SMA Negeri 1 Contoh"] };

  it("skips a post with no Judul, closed on every cabang, or for the pupils of one school", () => {
    expect(skipReasonOf(proposalOf([cabang()], ""), {}, NOW)).toBe("no_title");
    expect(skipReasonOf(proposalOf([cabang()], " !! "), {}, NOW)).toBe("no_title");

    const closed = proposalOf([cabang(closing("2026-11-30")), cabang(closing("2026-12-02"))]);
    expect(skipReasonOf(closed, {}, NOW)).toBe("closed");

    const schoolOnly = proposalOf([
      cabang({ audience: ["sma_smk"] }),
      cabang({ audience: ["smp", "sd"] }),
    ]);
    expect(skipReasonOf(schoolOnly, oneSchool, NOW)).toBe("school_only");
  });

  it.each<[string, string[]]>([
    ["no line", []],
    ["a line without a name", ["one_school | | |  "]],
    ["a line that names a cabang", ["one_school | | Cabang Uji | SMA Negeri 1 Contoh"]],
    ["a line with fewer bars", ["one_school | SMA Negeri 1 Contoh"]],
    ["two one_school lines", ["one_school | | | SMAN 1 Malang", "one_school | | | SMAN 2 Malang"]],
  ])("keeps a post for pupils with %s", (_case, reading_checks) => {
    const forPupils = proposalOf([cabang({ audience: ["sma_smk"] })]);

    expect(skipReasonOf(forPupils, { reading_checks }, NOW)).toBeNull();
  });

  const forPupilsWith = (text: string) => {
    const proposal = proposalOf([cabang({ audience: ["sma_smk"] })]);
    return skipReasonOf(proposal, { reading_checks: [`one_school | | | ${text}`] }, NOW);
  };

  it.each([
    "SMAN 1 Malang",
    "SMA Negeri 1 Contoh",
    "sman1 malang",
    "MAN 2",
    "SM\u200BAN 1 Malang",
    "SMA Negeri 3 Bogor",
    "SMAN 1 Kota Malang",
    "SMAN1 Jakarta",
    "MTsN 2 Kediri",
    "SMA1 Malang",
    "SMA Swasta 12 Medan",
    "SMA 100 Jakarta",
    "SMAK 1 Penabur",
    "SMPK 1 Harapan",
    "SDK 2 Harapan",
    "SMAS 1 Taruna",
    "SMPS 3 Harapan",
    "SLB Negeri 1",
    "TK Negeri 1 Pembina",
    "SMAN1",
  ])("ends a post for pupils whose line names one school: %s", (text) => {
    expect(forPupilsWith(text)).toBe("school_only");
  });

  it("ends a post for pupils whose one line with a text stands beside an empty one", () => {
    const proposal = proposalOf([cabang({ audience: ["sma_smk"] })]);
    const reading_checks = ["one_school | | |", "one_school | | | SMAN 1 Malang"];

    expect(skipReasonOf(proposal, { reading_checks }, NOW)).toBe("school_only");
  });

  it.each([
    "SMA SMK Malang",
    "SMA+SMK Malang",
    "SMAN 1+ Malang",
    "SMAN 1 Malang - SMAN 2 Malang",
    "SMAN 1 Malang \u2013 Blitar",
    "SMAN 1 2 3 Malang",
    "SMAN 1-10 Malang",
    "SMAN 1234 Malang",
    "SMAN 1 SMK Malang",
    "SMAN 1 Malang SMAN2",
    "SMAN 1 atau lainnya",
    "SMAN 1 sederajat",
    "SMAN 1 se Malang",
    "SMA kls 10",
    "SMA Malang",
    "Sekolah Menengah Atas",
    "SMA Taruna Nusantara",
    "SMK Telkom Malang",
    "Pondok Pesantren Gontor",
    "bukan SMAN 1 Malang",
    "no school",
    "SMA/SMK se-Kota Malang",
    "SMAN 1 Malang; SMAN 2 Malang",
    "SMAN 1 Malang, SMAN 2 Malang",
    "SMAN 1 & 2 Malang",
    "SMAN 1 Malang dan SMAN 2 Malang",
    "SMA sederajat",
    "siswa SMA kelas 10",
    "SMA se-Jawa Timur",
    "SMA se\u200B-Kota Malang",
    "Antar SMA Kota Malang",
    "SMA",
    "Universitas Contoh 1",
    "-",
    "tidak ada",
    "none",
    "N/A",
    "no",
    "bukan",
    '""',
    "\u200B",
    "name of the school",
    "SMA di Kota Malang",
    "SMA di Malang",
    "SMA in Malang",
    "SMA se Malang",
    "SMA Kota Malang",
    "SMA Kabupaten Malang",
    "SMA Kecamatan Klojen",
    "SMA Provinsi Madura",
    "SMA Wilayah Malang",
    "SMA Negeri",
    "SMA Swasta",
    "SMA Umum",
    "SMK Kejuruan",
    "SMP Jawa Timur",
    "SMA Jakarta",
    "SMA DKI Jakarta",
    "SMA Daerah Istimewa Yogyakarta",
    "SMK Kepulauan Bangka Belitung",
    "SMA Papua Barat Daya",
    "SMA Negeri Malang",
    "SMA Swasta Malang",
    "SMAN Malang",
  ])("keeps a post for pupils whose line proves no single school: %j", (text) => {
    expect(forPupilsWith(text)).toBeNull();
  });

  it.each(["sma ", "a.", "se", "se-", ".", "\u0301\u0316", "\u200B", "sma 1 a ", "negeri "])(
    "judges a line of 8,800 and of 60,000 characters in under 100 ms: %j",
    (unit) => {
      for (const length of [8_800, 60_000]) {
        const text = `${unit.repeat(Math.ceil(length / unit.length)).slice(0, length)}a`;
        const startedAt = performance.now();

        forPupilsWith(text);
        oneSchoolTextOf({ reading_checks: [`one_school | | | ${text}`] });

        expect(performance.now() - startedAt).toBeLessThan(100);
      }
    },
  );

  it("keeps a post open on one cabang, a post with a cabang that states no audience, and a post for students", () => {
    const oneOpen = proposalOf([cabang(closing("2026-12-02")), cabang(closing("2026-12-20"))]);
    expect(skipReasonOf(oneOpen, oneSchool, NOW)).toBeNull();

    const noAudience = proposalOf([cabang({ audience: ["sma_smk"] }), cabang({ audience: [] })]);
    expect(skipReasonOf(noAudience, oneSchool, NOW)).toBeNull();

    const forStudents = proposalOf([cabang({ audience: ["sma_smk", "mahasiswa"] })]);
    expect(skipReasonOf(forStudents, oneSchool, NOW)).toBeNull();

    const closesTonight = proposalOf([cabang(closing("2026-12-03", "23:59"))]);
    expect(skipReasonOf(closesTonight, oneSchool, NOW)).toBeNull();
  });
});

describe("an opening date without a printed year, once the poster's close is set", () => {
  const POST_MONTH = { year: 2026, month: 12 };
  const OPENING_LINE = "differ | registration_open | | poster: 0000-11-02 ; caption: 0000-11-03";
  const CLOSE_LINE = "differ | registration_close | | poster: 0000-01-02 ; caption: 0000-11-30";

  const openingOfDraft = (
    registrationClose: { day: number; month: number; year: number },
    lines: string[],
  ) => {
    const answer = {
      competition_name: "Lomba Contoh",
      cabang: [
        {
          competition_title: "Poster",
          registration_open: { day: 2, month: 11, year: 0 },
          registration_close: registrationClose,
        },
      ],
      reading_checks: lines,
    };
    const reading = checkedReadingOfAnswer(answer, ["poster", "caption"], POST_MONTH);
    return withPosterValuesAsDefault(reading).categories?.[0]?.registrationStartDate;
  };

  it("opens before that close when the sources differ on the opening date", () => {
    const captionClose = { day: 30, month: 11, year: 0 };

    expect(openingOfDraft(captionClose, [OPENING_LINE, CLOSE_LINE])).toBe("2026-11-02");
  });

  it("opens before that close when nobody disputes the opening date", () => {
    const noClose = { day: 0, month: 0, year: 0 };

    expect(openingOfDraft(noClose, [CLOSE_LINE])).toBe("2026-11-02");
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

    expect(result.categories?.[0]?.registrationStartDate).toBe("2026-12-01");
    expect(result.categories?.[0]?.registrationUrl).toBe("https://lomba.example");
    expect(result.categories?.[0]?.registrationEnd).toEqual({ date: "2026-12-22", time: null });
    expect(result.categories?.[0]?.eventEndDate).toBeUndefined();
    expect(result.categories?.[0]?.feeState).toBe("free");
    expect(reading).toEqual(before);
  });

  it("leaves a field out when the poster's date is no calendar date", () => {
    const reading = readingOf(proposalOf([cabang()]), [
      differing("registration_open", "2026-02-30", "2026-12-02"),
    ]);

    const [first] = withPosterValuesAsDefault(reading).categories ?? [];

    expect(first?.registrationStartDate).toBeUndefined();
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
      const reading = readingOf(proposalOf([cabang({ registrationUrl: caption })]), [
        differing(field, poster, caption),
      ]);

      const [first] = withPosterValuesAsDefault(reading).categories ?? [];

      expect(first?.registrationUrl).toBe(caption);
      expect(first?.guidebookUrl).toBeUndefined();
    }

    const accepted = readingOf(proposalOf([cabang({ registrationUrl: caption })]), [
      differing("registration_link", "lomba.example/poster", caption),
    ]);

    expect(withPosterValuesAsDefault(accepted).categories?.[0]?.registrationUrl).toBe(
      "https://lomba.example/poster",
    );
  });

  it("puts a poster value back on the cabang its check names", () => {
    const reading = readingOf(proposalOf([cabang(), cabang()]), [
      differing("registration_open", "2026-12-01", "2026-12-02", 1),
      differing("event_start", "2027-01-05", "2027-01-06", 1),
      differing("event_end", "2027-01-10", "2027-01-11", 1),
      differing("result_date", "2027-02-01", "2027-02-02", 1),
      differing("registration_link", "https://lomba.example/poster", "https://lain.example", 1),
    ]);
    const posterValues = {
      registrationStartDate: "2026-12-01",
      eventStartDate: "2027-01-05",
      eventEndDate: "2027-01-10",
      resultAnnouncementDate: "2027-02-01",
      registrationUrl: "https://lomba.example/poster",
    };

    const result = withPosterValuesAsDefault(reading);

    const [first, second] = result.categories ?? [];
    expect(second).toMatchObject(posterValues);
    for (const key of Object.keys(posterValues)) {
      expect(first).not.toHaveProperty(key);
      expect(result).not.toHaveProperty(key);
    }
  });

  it("puts a poster value back on every cabang when the check names none", () => {
    const reading = readingOf(proposalOf([cabang(), cabang()]), [
      differing("registration_link", "https://lomba.example/poster", "https://lain.example", null),
    ]);

    const links = withPosterValuesAsDefault(reading).categories?.map(
      (entry) => entry.registrationUrl,
    );

    expect(links).toEqual(["https://lomba.example/poster", "https://lomba.example/poster"]);
  });
});

describe("withPostDayAsRegistrationStart", () => {
  const openNow = { reading_checks: ["open_now | registration_open | Cabang Uji |"] };
  const postedAt = new Date("2026-12-02T03:00:00Z");

  it("reads open now as the day of the post, never past the close of its cabang", () => {
    const openProposals = [
      proposalOf([cabang(closing("2026-12-20"))]),
      proposalOf([cabang(closing("2026-12-02"))]),
      proposalOf([cabang({ registrationEnd: null })]),
    ];
    for (const proposal of openProposals) {
      const reading = readingOf(proposal);
      const before = structuredClone(reading);

      const result = withPostDayAsRegistrationStart(reading, openNow, postedAt);

      expect(result.proposal.categories?.[0]?.registrationStartDate).toBe("2026-12-02");
      expect(reading).toEqual(before);
    }

    const open = proposalOf([cabang()]);
    const differingStart = checkOf({ field: "registration_open", reason: "sources_differ" });
    const unchangedCases = [
      { reading: readingOf(proposalOf([cabang(closing("2026-12-01"))])), answer: openNow },
      {
        reading: readingOf(proposalOf([cabang({ registrationStartDate: "2026-11-10" })])),
        answer: openNow,
      },
      { reading: readingOf(open, [differingStart]), answer: openNow },
      { reading: readingOf(open), answer: { reading_checks: [] } },
    ];
    for (const { reading, answer } of unchangedCases) {
      expect(withPostDayAsRegistrationStart(reading, answer, postedAt)).toBe(reading);
    }
  });

  it("opens only the cabang an open now line names", () => {
    const namesB = { reading_checks: ["open_now | registration_open | Cabang B |"] };
    const namesNone = { reading_checks: ["open_now | registration_open | |"] };
    const startsAfter = (
      first: Partial<RepostCabangInput>,
      answer: unknown,
      checks: ReadingCheck[] = [],
    ) => {
      const proposal = proposalOf([
        cabang({ title: "Cabang A", ...first }),
        cabang({ title: "Cabang B" }),
      ]);
      const reading = readingOf(proposal, checks);
      const result = withPostDayAsRegistrationStart(reading, answer, postedAt);
      return result.proposal.categories?.map((entry) => entry.registrationStartDate);
    };
    const startCheckOnA = checkOf({ field: "registration_open", cabangIndex: 0 });

    expect(startsAfter({}, namesB)).toEqual([undefined, "2026-12-02"]);
    expect(startsAfter({}, namesNone)).toEqual(["2026-12-02", "2026-12-02"]);
    expect(startsAfter({}, namesNone, [startCheckOnA])).toEqual([undefined, "2026-12-02"]);
    expect(startsAfter(closing("2026-12-01"), namesNone)).toEqual([undefined, "2026-12-02"]);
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

describe("collectionNamesOf", () => {
  const namesOf = (line: unknown) => collectionNamesOf({ reading_checks: [line] });

  it("reads the names between semicolons of a collection line of the whole post", () => {
    expect(namesOf("collection | | | Lomba Esai ; Lomba Pidato")).toEqual([
      "Lomba Esai",
      "Lomba Pidato",
    ]);
    expect(namesOf(" COLLECTION | | | Lomba Esai ;; ")).toEqual(["Lomba Esai"]);
  });

  it("gives null for a line that names a cabang, a short line and every other line", () => {
    for (const line of ["collection | | Cabang A | A ; B", "collection | A ; B", 42]) {
      expect(namesOf(line)).toBeNull();
    }
    expect(collectionNamesOf(null)).toBeNull();
  });
});

describe("oneSchoolTextOf", () => {
  const textOfLines = (...reading_checks: string[]) => oneSchoolTextOf({ reading_checks });

  it("gives the text behind the third bar, or else the name in the cabang slot", () => {
    expect(textOfLines("one_school | | | SMAN 1 Malang")).toBe("SMAN 1 Malang");
    expect(textOfLines("one_school | | SMAN 1 Malang |")).toBe("SMAN 1 Malang");
    expect(textOfLines("one_school | | SMAN 1 Malang")).toBe("SMAN 1 Malang");
    expect(textOfLines("one_school | | Cabang Uji | SMAN 1 Malang")).toBe("SMAN 1 Malang");
    expect(textOfLines("one_school | | |", "one_school | | | SMAN 1 Malang")).toBe("SMAN 1 Malang");
  });

  it.each(["SMAK 1 Penabur", "Taruna Nusantara"])(
    "gives a name without a usual kind of school: %s",
    (school) => {
      expect(textOfLines(`one_school | | | ${school}`)).toBe(school);
    },
  );

  it.each([
    "",
    "  ",
    "1",
    "-",
    '""',
    "\u200B",
    "none",
    "None.",
    "no",
    "null",
    "N/A",
    "tidak ada",
    "Nama Sekolah",
    "name of the school",
  ])("gives null for a text that names no school: %j", (text) => {
    expect(textOfLines(`one_school | | | ${text}`)).toBeNull();
  });

  it("gives null for a line with fewer bars or another kind", () => {
    expect(textOfLines("one_school | SMAN 1 Malang")).toBeNull();
    expect(textOfLines("collection | | | SMAN 1 Malang")).toBeNull();
    expect(oneSchoolTextOf(null)).toBeNull();
  });
});

describe("isPrizeForWinners", () => {
  it.each([
    "Peserta",
    "peserta.",
    "Semua peserta",
    "Semua Peserta:",
    "Seluruh peserta",
    "Setiap peserta",
    "Semua peserta webinar",
    "Peserta lomba",
    "Fasilitas",
    "Benefit :",
    "Benefits",
    "Keuntungan",
    "Pendaftar",
    "Partisipan",
    "Participant",
    "All participants",
    "Untuk peserta",
    "Untuk semua peserta",
    "Semua pendaftar",
    "Semua peserta webinar gratis",
    "Seluruh peserta lomba esai",
    "Peserta seminar",
    "Peserta workshop",
    "Peserta pelatihan",
    "Peserta kegiatan",
    "Peserta acara",
  ])("takes no reward of the row of every participant: %s", (title) => {
    expect(isPrizeForWinners(title, "E-sertifikat")).toBe(false);
  });

  it.each([
    "Peserta terbaik",
    "Peserta favorit",
    "Peserta Terpilih:",
    "Peserta juara",
    "Peserta teraktif",
    "Peserta pemenang",
    "Peserta lomba esai gratis",
    "Semua peserta online",
    "E-sertifikat",
    "10 peserta",
    "Juara peserta",
    "Semua peserta yang juara",
  ])("takes the reward of a row for winners: %s", (title) => {
    expect(isPrizeForWinners(title, "Piala")).toBe(true);
  });

  it.each([
    "Uang tunai Rp 5.000.000 dan trofi",
    "Rp500.000",
    "500 ribu rupiah",
    "Uangnya",
    "5juta",
    "Trofi",
    "Trophy",
    "Piala",
    "Medali",
    "Gold medal",
  ])("takes money or a trophy in a benefit row as a prize: %s", (reward) => {
    for (const title of ["Benefit", "Benefits", "Fasilitas", "Keuntungan"]) {
      expect(isPrizeForWinners(title, reward)).toBe(true);
    }
    expect(isPrizeForWinners("Semua peserta", reward)).toBe(false);
  });

  it.each(["E-sertifikat", "Sertifikat dan peluang magang", "Kelas RPL"])(
    "takes no prize from a benefit row without money or a trophy: %s",
    (reward) => {
      expect(isPrizeForWinners("Benefit", reward)).toBe(false);
    },
  );

  it.each(["a", "r ", "rpa ", "p"])(
    "judges the reward of a benefit row of 60,000 characters in under 100 ms: %j",
    (unit) => {
      const reward = unit.repeat(Math.ceil(60_000 / unit.length));
      const startedAt = performance.now();

      isPrizeForWinners("Benefit", reward);

      expect(performance.now() - startedAt).toBeLessThan(100);
    },
  );

  it.each(["!", "peserta ", "a ", "\u0301\u0316"])(
    "judges a title of 60,000 characters in under 100 ms: %j",
    (unit) => {
      const title = `${unit.repeat(Math.ceil(60_000 / unit.length))}a`;
      const startedAt = performance.now();

      isPrizeForWinners(title, "Piala");

      expect(performance.now() - startedAt).toBeLessThan(100);
    },
  );

  it("takes every row with a reward except the row of every participant", () => {
    expect(isPrizeForWinners("Juara 1", "Piala")).toBe(true);
    expect(isPrizeForWinners("Total hadiah", "Rp 1.000.000")).toBe(true);
    expect(isPrizeForWinners(" Semua  Peserta ", "E-sertifikat")).toBe(false);
    expect(isPrizeForWinners("Juara 1", "")).toBe(false);
  });
});

describe("isPriceWithoutAmount", () => {
  it("is true only for a stated price with no amount in any wave", () => {
    const stated = (...waves: unknown[]) => ({ fee_state: "stated", fee_waves: waves });

    expect(isPriceWithoutAmount(stated())).toBe(true);
    expect(isPriceWithoutAmount(stated({ amount_idr: null }, { until: "x" }))).toBe(true);
    expect(isPriceWithoutAmount(stated({ amount_idr: 0 }))).toBe(false);
    expect(isPriceWithoutAmount(stated({ amount_idr: null }, { amount_idr: 5000 }))).toBe(false);
    expect(isPriceWithoutAmount({ fee_state: "not_stated", fee_waves: [] })).toBe(false);
    expect(isPriceWithoutAmount({ fee_state: "free", fee_waves: [] })).toBe(false);
  });
});

describe("isPriceReadInFull", () => {
  it("is true only for a stated price whose every wave has a whole amount above 0", () => {
    const stated = (...waves: unknown[]) => ({ fee_state: "stated", fee_waves: waves });

    expect(isPriceReadInFull(stated({ amount_idr: 5000 }, { amount_idr: 7000 }))).toBe(true);
    expect(isPriceReadInFull(stated())).toBe(false);
    expect(isPriceReadInFull(stated({ amount_idr: 0 }))).toBe(false);
    expect(isPriceReadInFull(stated({ amount_idr: 5000.5 }))).toBe(false);
    expect(isPriceReadInFull(stated({ amount_idr: 5000 }, { amount_idr: null }))).toBe(false);
    expect(isPriceReadInFull({ fee_state: "free", fee_waves: [{ amount_idr: 5000 }] })).toBe(false);
  });
});
