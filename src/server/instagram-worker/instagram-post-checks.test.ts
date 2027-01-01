// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  latestCloseOf,
  collectionNamesOf,
  isPriceReadInFull,
  isPriceWithoutAmount,
  isPrizeForWinners,
  notLombaLineOf,
  oneSchoolOf,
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
  it("skips a post with no Judul or closed on every cabang", () => {
    expect(skipReasonOf(proposalOf([cabang()], ""), NOW)).toBe("no_title");
    expect(skipReasonOf(proposalOf([cabang()], " !! "), NOW)).toBe("no_title");

    const closed = proposalOf([cabang(closing("2026-11-30")), cabang(closing("2026-12-02"))]);
    expect(skipReasonOf(closed, NOW)).toBe("closed");
  });

  it("keeps a post whose cabang are all for pupils", () => {
    const forPupils = proposalOf([
      cabang({ audience: ["sma_smk"] }),
      cabang({ audience: ["smp", "sd"] }),
    ]);

    expect(skipReasonOf(forPupils, NOW)).toBeNull();
  });

  it("keeps a post open on one cabang and a post that closes tonight", () => {
    const oneOpen = proposalOf([cabang(closing("2026-12-02")), cabang(closing("2026-12-20"))]);
    expect(skipReasonOf(oneOpen, NOW)).toBeNull();

    const closesTonight = proposalOf([cabang(closing("2026-12-03", "23:59"))]);
    expect(skipReasonOf(closesTonight, NOW)).toBeNull();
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

  it("puts a poster link back with a dot for a star of its host", () => {
    const caption = "https://lomba.example/daftar";
    const reading = readingOf(proposalOf([cabang({ registrationUrl: caption })]), [
      differing("registration_link", "forms*gle/Abc1", caption),
    ]);

    const [first] = withPosterValuesAsDefault(reading).categories ?? [];

    expect(first?.registrationUrl).toBe("https://forms.gle/Abc1");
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

describe("oneSchoolOf", () => {
  const ofLines = (...reading_checks: string[]) => oneSchoolOf({ reading_checks });

  it("gives the name behind the third bar, also of a line that names a cabang", () => {
    const named = { name: "SMAN 1 Malang" };

    expect(ofLines("one_school | | | SMAN 1 Malang")).toEqual(named);
    expect(ofLines("one_school | | Cabang Uji | SMAN 1 Malang")).toEqual(named);
    expect(ofLines("one_school | | |", "one_school | | | SMAN 1 Malang")).toEqual(named);
    expect(ofLines("one_school | | | none", "one_school | | | SMAN 1 Malang")).toEqual(named);
  });

  it.each(["SMAK 1 Penabur", "Taruna Nusantara", "bukan SMAN 1 Malang", "no school"])(
    "gives the text as the name when it is no plain no: %s",
    (school) => {
      expect(ofLines(`one_school | | | ${school}`)).toEqual({ name: school });
    },
  );

  it.each(["", "  ", "1", "-", '""', "\u200B"])(
    "gives no name for a text without a letter: %j",
    (text) => {
      expect(ofLines(`one_school | | | ${text}`)).toEqual({ name: null });
    },
  );

  it.each([
    "one_school",
    "one_school | SMAN 1 Malang",
    "one_school | | SMAN 1 Malang",
    "one_school | | SMAN 1 Malang |",
    "one_school | | Poster |",
  ])("reads no name from fewer bars or from the cabang slot: %s", (line) => {
    expect(ofLines(line)).toEqual({ name: null });
  });

  it.each([
    "none",
    "None.",
    "no",
    "no\u200Bne",
    "(no)",
    "null",
    "N/A",
    "false",
    "Tidak",
    "tidak ada",
    "Tidak Ada.",
    "tidak disebutkan",
    "bukan satu sekolah",
    "not stated",
    "Nama Sekolah",
    "name of the school",
  ])("gives null for a plain no: %j", (text) => {
    expect(ofLines(`one_school | | | ${text}`)).toBeNull();
    expect(ofLines(`one_school | | Poster | ${text}`)).toBeNull();
  });

  it("gives null without a one_school line", () => {
    expect(ofLines("collection | | | SMAN 1 Malang")).toBeNull();
    expect(ofLines()).toBeNull();
    expect(oneSchoolOf(null)).toBeNull();
  });

  it.each(["a", ".", "- ", "a.", "tidak ", "\u0301\u0316", "\u200B"])(
    "judges a line of 60,000 characters in under 100 ms: %j",
    (unit) => {
      const text = `a${unit.repeat(Math.ceil(60_000 / unit.length)).slice(0, 60_000)}a`;
      const startedAt = performance.now();

      ofLines(`one_school | | | ${text}`);

      expect(performance.now() - startedAt).toBeLessThan(100);
    },
  );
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
    "Tropi bergilir",
    "Trophy",
    "Trophies",
    "Piala",
    "Plakat",
    "Medali",
    "Gold medal",
    "10jt",
    "10 jt",
    "IDR 5.000.000",
    "USD100",
    "$100",
    "Dana pembinaan",
    "Uang tunai",
    "Tunai",
    "Cash prize",
    "Total hadiah",
    "Juara 1 Rp 5.000.000, semua peserta e-sertifikat",
    "E-sertifikat untuk juara",
    "Pemenang diumumkan",
    "Winners",
  ])("takes money, a trophy or a winner in a row of everyone as a prize: %s", (reward) => {
    const titles = ["Benefit", "Benefits", "Fasilitas", "Keuntungan"];
    for (const title of [...titles, "Peserta", "Semua peserta", "Untuk peserta"]) {
      expect(isPrizeForWinners(title, reward)).toBe(true);
    }
  });

  it.each([
    "E-sertifikat",
    "e-sertifikat dan ilmu",
    "Free e-certificate",
    "Sertifikat dan peluang magang",
    "Ruang diskusi",
    "Kelas RPL",
  ])("takes no prize from a row of everyone without such a word: %s", (reward) => {
    expect(isPrizeForWinners("Benefit", reward)).toBe(false);
    expect(isPrizeForWinners("Semua peserta", reward)).toBe(false);
  });

  it.each(["a", "r ", "rpa ", "p", "jta ", "1jta", "tro"])(
    "judges the reward of a benefit row of 60,000 characters in under 100 ms: %j",
    (unit) => {
      const reward = unit.repeat(Math.ceil(60_000 / unit.length));
      const startedAt = performance.now();

      isPrizeForWinners("Benefit", reward);

      expect(performance.now() - startedAt).toBeLessThan(100);
    },
  );

  it.each([
    ["ilmu dari pemateri terbaik", "ilmu untuk peserta terbaik"],
    ["best practice sharing", "best presenter"],
    ["relasi dengan 1.000 peserta", "1.000.000 untuk tiap tim"],
    ["HTM 50rb", "HTM gratis, 50rb untuk 3 besar"],
    ["tiket 35K", "tiket gratis, 35K untuk 3 besar"],
    ["kontribusi 50 ribu", "50 ribu untuk 3 besar"],
    ["biaya pendaftaran hanya 50rb", "karya terbaik, biaya pendaftaran hanya 50rb"],
    ["biaya registrasi 50rb", "biaya registrasi 50rb, subsidi 75rb"],
    ["biaya 50rb - 75rb", "biaya 50rb, total 750rb"],
  ])("reads %s as no prize, and %s as one", (noPrize, prize) => {
    expect(isPrizeForWinners("Semua peserta", noPrize)).toBe(false);
    expect(isPrizeForWinners("Semua peserta", prize)).toBe(true);
  });

  it.each([
    "10 puisi terbaik dibukukan",
    "3 video terbaik",
    "Naskah terbaik diterbitkan",
    "Best Presentation",
    "500.000 peserta tercepat",
    "Voucher pendaftaran 500rb",
  ])("reads %s as a prize", (reward) => {
    expect(isPrizeForWinners("Semua peserta", reward)).toBe(true);
  });

  it.each([
    "Gratis untuk 1.000 peserta pertama",
    "Untuk 9.999 orang terpilih",
    "Tips membuat video terbaik",
    "Kelas menulis esai terbaik",
  ])("reads %s as no prize", (reward) => {
    expect(isPrizeForWinners("Semua peserta", reward)).toBe(false);
  });

  it.each([
    "Naskah terbaik akan dibukukan",
    "Naskah terbaik berhak mendapatkan sertifikat",
    "Puisi terbaik berkesempatan dipublikasikan",
    "Video terbaik akan diterbitkan",
  ])("reads the promised %s as a prize", (reward) => {
    expect(isPrizeForWinners("Semua peserta", reward)).toBe(true);
  });

  it.each([
    "10.000 peserta pertama",
    "10rb orang terpilih",
    "1.000 peserta beruntung",
    "1.000 orang tercepat",
    "Puisi terbaik diterbitkan",
    "Video terbaik mendapatkan sertifikat",
    "Karya terbaik",
    "Terbaik poster",
    "Best poster",
  ])("reads %s as a prize", (reward) => {
    expect(isPrizeForWinners("Semua peserta", reward)).toBe(true);
  });

  it.each(["1", "1 ", "1.", "biaya ", "biaya 1-", "peserta ", "voucher biaya "])(
    "judges a reward of 60,000 characters of %j in under 100 ms",
    (unit) => {
      const reward = unit.repeat(Math.ceil(60_000 / unit.length));
      const startedAt = performance.now();

      isPrizeForWinners("Semua peserta", reward);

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

describe("the reward of a row for every participant", () => {
  it.each([
    "50rb",
    "50 ribu",
    "500K",
    "10.000.000",
    "prize pool",
    "berhadiah",
    "beasiswa penuh",
    "peserta terbaik",
    "best paper",
    "gold",
    "silver",
    "bronze",
  ])("makes %s a prize for winners", (reward) => {
    expect(isPrizeForWinners("Semua peserta", reward)).toBe(true);
  });

  it.each(["e-sertifikat", "e-sertifikat, biaya 50rb", "Biaya pendaftaran: 25.000"])(
    "makes %s no prize for winners",
    (reward) => {
      expect(isPrizeForWinners("Semua peserta", reward)).toBe(false);
    },
  );
});

describe("a one school line that names no school", () => {
  const schoolOf = (text: string) => oneSchoolOf({ reading_checks: [`one_school | | | ${text}`] });

  it.each(["N / A", "kosong"])("reads %s as a plain no", (text) => {
    expect(schoolOf(text)).toBeNull();
  });

  it("reads the name of a school", () => {
    expect(schoolOf("SMA Negeri 1 Contoh")).toEqual({ name: "SMA Negeri 1 Contoh" });
  });
});

describe("a differ line on a stage", () => {
  const printed = (day: number, month: number, year: number) => ({ day, month, year });

  const onlineCabang = (title: string) => ({
    competition_title: title,
    location_type: "online",
    registration_close: printed(20, 1, 2027),
    fee_state: "free",
    fee_waves: [],
  });

  const readingFrom = (stages: string[], checkLines: string[], titles = ["Lomba Esai"]) => {
    const answer = {
      competition_name: "Olimpiade Sains Contoh",
      cabang: titles.map(onlineCabang),
      stages,
      reading_checks: checkLines,
    };
    return checkedReadingOfAnswer(answer, ["poster", "caption"], { year: 2026, month: 12 });
  };

  const onStage = (name: string, poster: string, caption: string) =>
    `differ | stage | ${name} | poster: ${poster} ; caption: ${caption}`;

  const stagesFrom = (stages: string[], checkLines: string[], titles?: string[]) =>
    withPosterValuesAsDefault(readingFrom(stages, checkLines, titles)).stages ?? [];

  const stage = (title: string, startDate: string, endDate: string | null = null) => ({
    title,
    startDate,
    endDate,
  });

  const twoCabang = ["Lomba Esai", "Lomba Poster"];
  const finals = ["Final | 2027-02-10 |  | Lomba Esai", "Final | 2027-02-12 |  | Lomba Poster"];

  it("is about the one stage of that name whose day it holds", () => {
    const lines = [onStage("Final", "2027-02-11", "2027-02-10")];

    expect(stagesFrom(finals, lines, twoCabang)).toEqual([
      stage("Lomba Esai: Final", "2027-02-11"),
      stage("Lomba Poster: Final", "2027-02-12"),
    ]);
  });

  it("takes no stage out when its days tell two stages apart by neither", () => {
    const stages = ["Final | 2027-02-10 |  | ", "Final | 2027-02-12 |  | "];

    const reading = readingFrom(stages, [onStage("Final", "2027-02-12", "2027-02-10")]);

    expect(reading.proposal.stages).toEqual([
      stage("Final", "2027-02-10"),
      stage("Final", "2027-02-12"),
    ]);
    expect(reading.checks).toHaveLength(1);
    expect(withPosterValuesAsDefault(reading).stages).toEqual(reading.proposal.stages);
  });

  it("is a check of its own beside a second line of that name with other days", () => {
    const lines = [
      onStage("Final", "2027-02-11", "2027-02-10"),
      onStage("Final", "2027-02-13", "2027-02-12"),
    ];

    const reading = readingFrom(finals, lines, twoCabang);

    expect(reading.checks).toHaveLength(2);
    expect(withPosterValuesAsDefault(reading).stages).toEqual([
      stage("Lomba Esai: Final", "2027-02-11"),
      stage("Lomba Poster: Final", "2027-02-13"),
    ]);
  });

  it("leaves one row of two that the poster gives the same day", () => {
    const stages = ["Final | 2027-02-10 |  | ", "Final | 2027-02-12 |  | "];
    const lines = [
      onStage("Final", "2027-02-11", "2027-02-10"),
      onStage("Final", "2027-02-11", "2027-02-12"),
    ];

    expect(stagesFrom(stages, lines)).toEqual([stage("Final", "2027-02-11")]);
  });

  const round = ["Penyisihan | 2027-02-10 | 2027-02-15 | "];

  it.each([
    ["the last day", "2027-02-16", "2027-02-15", "2027-02-10", "2027-02-16"],
    ["the first day", "2027-02-09", "2027-02-10", "2027-02-09", "2027-02-15"],
  ])("moves %s of a range when only that day is disputed", (_, poster, other, start, end) => {
    const stages = stagesFrom(round, [onStage("Penyisihan", poster, other)]);

    expect(stages).toEqual([stage("Penyisihan", start, end)]);
  });

  it.each([
    ["both days stand in it", "2027-02-10", "2027-02-15"],
    ["neither day stands in it", "2027-02-11", "2027-02-12"],
    ["the last day would fall before the first", "2027-02-08", "2027-02-15"],
  ])("keeps a range out when %s", (_, poster, other) => {
    const reading = readingFrom(round, [onStage("Penyisihan", poster, other)]);

    expect(withPosterValuesAsDefault(reading).stages).toBeUndefined();
    expect(reading.checks).toHaveLength(1);
  });

  it("keeps a disputed stage out when the poster gives no day", () => {
    const answerLines = ["differ | stage | Final | caption: 2027-02-10 ; website: 2027-02-11"];
    const answer = {
      competition_name: "Olimpiade Sains Contoh",
      cabang: [onlineCabang("Lomba Esai")],
      stages: ["Final | 2027-02-10 |  | "],
      reading_checks: answerLines,
    };

    const reading = checkedReadingOfAnswer(answer, ["caption", "website"], {
      year: 2026,
      month: 12,
    });

    expect(withPosterValuesAsDefault(reading).stages).toBeUndefined();
    expect(reading.checks).toHaveLength(1);
  });

  it("keeps the awards stage beside a disputed stage the poster settles", () => {
    const answer = {
      competition_name: "Olimpiade Sains Contoh",
      awarding_date: printed(1, 3, 2027),
      cabang: [{ ...onlineCabang("Lomba Esai"), result_date: printed(20, 2, 2027) }],
      stages: ["Final | 2027-02-10 |  | "],
      reading_checks: [onStage("Final", "2027-02-11", "2027-02-10")],
    };

    const reading = checkedReadingOfAnswer(answer, ["poster", "caption"], {
      year: 2026,
      month: 12,
    });

    expect(withPosterValuesAsDefault(reading).stages).toEqual([
      stage("Final", "2027-02-11"),
      stage("Penganugerahan", "2027-03-01"),
    ]);
  });

  it("reads a stage name that holds a bar", () => {
    const stages = ["Babak 1 | Daring | 2027-02-10 |  | "];

    const lines = [onStage("Babak 1 | Daring", "2027-02-11", "2027-02-10")];

    expect(stagesFrom(stages, lines)).toEqual([stage("Babak 1 | Daring", "2027-02-11")]);
  });
});
