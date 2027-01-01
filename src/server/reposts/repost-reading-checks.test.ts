// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  applyRepostReadingChecks,
  checkedReadingOfAnswer,
  nextYearOf,
  parseReadingCheckLine,
  readCheckLines,
  valuesAgreeAfterTidying,
  withAwardingDateInOrder,
} from "@/server/reposts/repost-reading-checks";
import { readingLeftOutOf } from "@/server/reposts/repost-reading-left-out";
import { buildProposal, withWebScheme } from "@/server/reposts/repost-reading-proposal";

const TODAY = { year: 2026, month: 12 };
const NOT_PRINTED = { day: 0, month: 0, year: 0 };

const posterCabangWithFee = {
  competition_title: "Cabang Poster",
  registration_link: "",
  guidebook_link: "",
  contacts: [],
  location_type: "online",
  city: "",
  registration_open: NOT_PRINTED,
  registration_close: { day: 20, month: 12, year: 2026 },
  registration_close_time: "",
  event_start: NOT_PRINTED,
  event_end: NOT_PRINTED,
  submission_deadline: NOT_PRINTED,
  result_date: NOT_PRINTED,
  audience: ["sma_smk"],
  mode: "individual",
  team_min: null,
  team_max: null,
  fee_state: "stated",
  fee_waves: [{ amount_idr: 50000, until: NOT_PRINTED }],
  fee_basis: "per_person",
  prize_total_idr: null,
  prize_first_idr: null,
  topics: ["olympiad"],
  description: "",
};

describe("parseReadingCheckLine", () => {
  it("parses the four line forms", () => {
    expect(
      parseReadingCheckLine("differ | fee | Cabang Poster | poster: 50000 ; document: 45000"),
    ).toEqual({
      kind: "differ",
      field: "fee",
      cabang: "Cabang Poster",
      values: [
        { source: "poster", value: "50000" },
        { source: "document", value: "45000" },
      ],
    });
    expect(parseReadingCheckLine("qr_only | registration_link | Cabang Poster |")).toEqual({
      kind: "qr_only",
      field: "registration_link",
      cabang: "Cabang Poster",
      values: [],
    });
    expect(parseReadingCheckLine("words_only | prize_total | | poster: jutaan rupiah")).toEqual({
      kind: "words_only",
      field: "prize_total",
      cabang: "",
      values: [{ source: "poster", value: "jutaan rupiah" }],
    });
    expect(parseReadingCheckLine("cut_off | | |")).toEqual({
      kind: "cut_off",
      field: "",
      cabang: "",
      values: [],
    });
  });

  it("reads a source name in any letter case and keeps a colon inside a value", () => {
    const line =
      "differ | registration_link | | Poster: https://a.example/x ; CAPTION: https://b.example";

    expect(parseReadingCheckLine(line)?.values).toEqual([
      { source: "poster", value: "https://a.example/x" },
      { source: "caption", value: "https://b.example" },
    ]);
  });

  it("refuses a line it cannot classify", () => {
    expect(parseReadingCheckLine("agree | fee | x | poster: 1")).toBeNull();
    expect(parseReadingCheckLine("differ | tema | x | poster: a")).toBeNull();
    expect(parseReadingCheckLine("differ | fee | x")).toBeNull();
    expect(parseReadingCheckLine("")).toBeNull();
  });
});

describe("valuesAgreeAfterTidying", () => {
  it("tells values that are the same after tidying from values that differ", () => {
    expect(valuesAgreeAfterTidying("fee", ["Rp 75.000 per tim", "75000"])).toBe(true);
    expect(valuesAgreeAfterTidying("fee", ["150000, 175000", "Rp 150.000, Rp 175.000"])).toBe(true);
    expect(valuesAgreeAfterTidying("location", ["Kota Bandung", "bandung"])).toBe(true);
    expect(valuesAgreeAfterTidying("competition_title", ["Cabang  Esai", "cabang esai"])).toBe(
      true,
    );
    expect(
      valuesAgreeAfterTidying("registration_link", ["bit.ly/abc", "https://bit.ly/abc/"]),
    ).toBe(true);

    expect(valuesAgreeAfterTidying("fee", ["50000", "45000"])).toBe(false);
    expect(valuesAgreeAfterTidying("location", ["Kabupaten Bandung", "Bandung"])).toBe(false);
    expect(valuesAgreeAfterTidying("registration_open", ["2026-12-01", "2026-12-02"])).toBe(false);
    expect(valuesAgreeAfterTidying("competition_title", ["Cabang Esai", "Cabang Poster"])).toBe(
      false,
    );
  });

  it("tells fee values apart by the basis both name, and reads a zero decimal part as whole rupiah", () => {
    expect(valuesAgreeAfterTidying("fee", ["50000 per orang", "50000 per tim"])).toBe(false);
    expect(valuesAgreeAfterTidying("fee", ["50000 per orang", "50000"])).toBe(true);
    expect(valuesAgreeAfterTidying("fee", ["Rp 75.000,00", "75000"])).toBe(true);
    expect(valuesAgreeAfterTidying("fee", ["Rp 75.000,00", "Rp 7.500.000"])).toBe(false);
    expect(valuesAgreeAfterTidying("prize_total", ["Rp 5.000.000,00", "5000000"])).toBe(true);
  });
});

describe("readCheckLines", () => {
  it("completes a date value without a year against today and reads city as location", () => {
    const answer = {
      reading_checks: [
        "differ | registration_open | | poster: 0000-01-05 ; caption: 2027-01-06",
        "differ | city | | poster: Surabaya ; document: Malang",
      ],
    };

    const { lines } = readCheckLines(answer, ["poster", "caption", "document"], TODAY);

    expect(lines[0]?.candidates).toEqual([
      { source: "poster", value: "2027-01-05" },
      { source: "caption", value: "2027-01-06" },
    ]);
    expect(lines[1]?.field).toBe("location");
  });
});

describe("applyRepostReadingChecks", () => {
  it("never changes the repost proposal it is given", () => {
    const answer = {
      competition_name: "Olimpiade Sains Contoh",
      organizer_name: "",
      source_account: "",
      organizer_website: "",
      cabang: [posterCabangWithFee],
      reading_checks: ["differ | fee | Cabang Poster | poster: 50000 ; document: 45000"],
    };
    const proposal = buildProposal(answer, TODAY);
    const before = structuredClone(proposal);

    const checked = applyRepostReadingChecks(
      answer,
      proposal,
      ["poster", "caption", "document"],
      TODAY,
    );

    expect(proposal).toEqual(before);
    expect(checked.proposal.categories?.[0]?.feeState).toBeNull();
  });

  const answerWithFeeLine = (cabang: unknown[], line: string) => ({
    competition_name: "Lomba Contoh Nasional",
    organizer_name: "",
    source_account: "",
    organizer_website: "",
    cabang,
    reading_checks: [line],
  });

  const feeCheckOfWholeLomba = {
    field: "fee",
    cabangIndex: null,
    cabangLabel: null,
    reason: "sources_differ",
    candidates: [
      { source: "poster", value: "50000" },
      { source: "document", value: "45000" },
    ],
    suggestion: null,
  };

  it("leaves out a fee of the whole lomba on every cabang, also one with no name", () => {
    const answer = answerWithFeeLine(
      [
        { ...posterCabangWithFee, competition_title: "" },
        { ...posterCabangWithFee, competition_title: "Lomba Poster" },
      ],
      "differ | fee | | poster: 50000 ; document: 45000",
    );
    const proposal = buildProposal(answer, TODAY);

    const checked = applyRepostReadingChecks(answer, proposal, ["poster", "document"], TODAY);

    expect(proposal.categories?.map((category) => category.title)).toEqual(["", "Lomba Poster"]);
    for (const category of proposal.categories ?? []) {
      expect(category.feeState).toBe("stated");
      expect(category.feeWaves).toEqual([{ amount: 50000, endsOn: null, name: null }]);
    }
    expect(checked.checks).toEqual([feeCheckOfWholeLomba]);
    expect(checked.proposal.categories).toHaveLength(2);
    for (const category of checked.proposal.categories ?? []) {
      expect(category.feeState).toBeNull();
      expect(category.feeBasis).toBeNull();
      expect(category.feeWaves).toEqual([]);
    }
  });

  it("keeps a QR-only link line while one cabang has no printed link, and takes no link out", () => {
    const printed = "https://lomba.example/daftar";
    const answer = answerWithFeeLine(
      [
        { ...posterCabangWithFee, registration_link: printed },
        { ...posterCabangWithFee, competition_title: "Cabang Esai" },
      ],
      "qr_only | registration_link | |",
    );
    const proposal = buildProposal(answer, TODAY);

    const checked = applyRepostReadingChecks(answer, proposal, ["poster"], TODAY);

    expect(checked.checks).toEqual([
      expect.objectContaining({ field: "registration_link", reason: "qr_only" }),
    ]);
    expect(checked.proposal.categories?.[0]?.registrationUrl).toBe(printed);
  });

  it("leaves out a fee whose sources name different bases for one amount", () => {
    const answer = answerWithFeeLine(
      [posterCabangWithFee],
      "differ | fee | Cabang Poster | poster: 50000 per orang ; document: 50000 per tim",
    );
    const proposal = buildProposal(answer, TODAY);

    const checked = applyRepostReadingChecks(answer, proposal, ["poster", "document"], TODAY);

    expect(checked.checks).toEqual([
      {
        field: "fee",
        cabangIndex: 0,
        cabangLabel: "Cabang Poster",
        reason: "sources_differ",
        candidates: [
          { source: "poster", value: "50000 per orang" },
          { source: "document", value: "50000 per tim" },
        ],
        suggestion: null,
      },
    ]);
    expect(checked.proposal.categories?.[0]?.feeState).toBeNull();
    expect(checked.proposal.categories?.[0]?.feeBasis).toBeNull();
    expect(checked.proposal.categories?.[0]?.feeWaves).toEqual([]);
  });

  it("keeps a fee whose sources differ only by a zero decimal part", () => {
    const answer = answerWithFeeLine(
      [posterCabangWithFee],
      "differ | fee | Cabang Poster | poster: Rp 50.000,00 ; document: 50000",
    );
    const proposal = buildProposal(answer, TODAY);

    const checked = applyRepostReadingChecks(answer, proposal, ["poster", "document"], TODAY);

    expect(checked.checks).toEqual([]);
    expect(checked.proposal.categories?.[0]?.feeState).toBe("stated");
    expect(checked.proposal.categories?.[0]?.feeBasis).toBe("per_person");
    expect(checked.proposal.categories?.[0]?.feeWaves).toEqual([
      { amount: 50000, endsOn: null, name: null },
    ]);
  });

  it("leaves out a fee that a line names by a label two cabang share, on both cabang", () => {
    const answer = answerWithFeeLine(
      [
        { ...posterCabangWithFee, competition_title: "Lomba Esai", audience: ["sma_smk"] },
        { ...posterCabangWithFee, competition_title: "Lomba Esai", audience: ["mahasiswa"] },
      ],
      "differ | fee | Lomba Esai | poster: 50000 ; document: 45000",
    );
    const proposal = buildProposal(answer, TODAY);

    const checked = applyRepostReadingChecks(answer, proposal, ["poster", "document"], TODAY);

    expect(proposal.categories?.map((category) => category.title)).toEqual([
      "Lomba Esai",
      "Lomba Esai",
    ]);
    for (const category of proposal.categories ?? []) {
      expect(category.feeState).toBe("stated");
      expect(category.feeWaves).toEqual([{ amount: 50000, endsOn: null, name: null }]);
    }
    expect(checked.checks).toEqual([
      {
        field: "fee",
        cabangIndex: null,
        cabangLabel: "Lomba Esai",
        reason: "sources_differ",
        candidates: [
          { source: "poster", value: "50000" },
          { source: "document", value: "45000" },
        ],
        suggestion: null,
      },
    ]);
    expect(checked.proposal.categories).toHaveLength(2);
    for (const category of checked.proposal.categories ?? []) {
      expect(category.feeState).toBeNull();
      expect(category.feeBasis).toBeNull();
      expect(category.feeWaves).toEqual([]);
    }
  });

  it("keeps a line that names one of two different cabang titles on that cabang", () => {
    const answer = answerWithFeeLine(
      [
        { ...posterCabangWithFee, competition_title: "Lomba Esai" },
        { ...posterCabangWithFee, competition_title: "Lomba Poster" },
      ],
      "differ | fee | Lomba Poster | poster: 50000 ; document: 45000",
    );
    const proposal = buildProposal(answer, TODAY);

    const checked = applyRepostReadingChecks(answer, proposal, ["poster", "document"], TODAY);

    expect(checked.checks).toEqual([
      {
        field: "fee",
        cabangIndex: 1,
        cabangLabel: "Lomba Poster",
        reason: "sources_differ",
        candidates: [
          { source: "poster", value: "50000" },
          { source: "document", value: "45000" },
        ],
        suggestion: null,
      },
    ]);
    expect(checked.proposal.categories?.[0]?.feeState).toBe("stated");
    expect(checked.proposal.categories?.[0]?.feeWaves).toEqual([
      { amount: 50000, endsOn: null, name: null },
    ]);
    expect(checked.proposal.categories?.[1]?.feeState).toBeNull();
    expect(checked.proposal.categories?.[1]?.feeBasis).toBeNull();
    expect(checked.proposal.categories?.[1]?.feeWaves).toEqual([]);
  });

  const emptyAnswerWith = (readingChecks: string[]) => ({
    competition_name: "",
    organizer_name: "",
    source_account: "",
    organizer_website: "",
    cabang: [],
    reading_checks: readingChecks,
  });

  it("makes no check and no cut-off for an answer that read nothing", () => {
    const answer = emptyAnswerWith([]);
    const proposal = buildProposal(answer, TODAY);

    const checked = applyRepostReadingChecks(answer, proposal, ["caption"], TODAY);

    expect(proposal).toEqual({});
    expect(checked.checks).toEqual([]);
    expect(checked.imageCutOff).toBe(false);
  });

  it("keeps a QR-only link check for an answer that read nothing else", () => {
    const answer = emptyAnswerWith(["qr_only | registration_link | |"]);
    const proposal = buildProposal(answer, TODAY);

    const checked = applyRepostReadingChecks(answer, proposal, ["caption"], TODAY);

    expect(checked.checks).toEqual([
      {
        field: "registration_link",
        cabangIndex: null,
        cabangLabel: null,
        reason: "qr_only",
        candidates: [],
        suggestion: null,
      },
    ]);
  });

  it("says a poster looks cut off only when a poster was sent", () => {
    const answer = {
      competition_name: "Lomba Contoh Nasional",
      organizer_name: "",
      source_account: "",
      organizer_website: "",
      cabang: [posterCabangWithFee],
      reading_checks: ["cut_off | | |"],
    };
    const proposal = buildProposal(answer, TODAY);

    const withoutPoster = applyRepostReadingChecks(
      answer,
      proposal,
      ["caption", "document"],
      TODAY,
    );
    const withPoster = applyRepostReadingChecks(answer, proposal, ["poster", "caption"], TODAY);

    expect(withoutPoster.imageCutOff).toBe(false);
    expect(withPoster.imageCutOff).toBe(true);
  });
});

describe("the checks of a reading with values per cabang", () => {
  const SENT = ["poster", "caption"] as const;

  const answerOf = (
    cabang: unknown[],
    readingChecks: string[] = [],
    lomba: Record<string, unknown> = {},
  ) => ({
    competition_name: "Lomba Contoh Nasional",
    organizer_name: "",
    source_account: "",
    organizer_website: "",
    cabang,
    reading_checks: readingChecks,
    ...lomba,
  });

  const checkedOf = (answer: ReturnType<typeof answerOf>) =>
    applyRepostReadingChecks(answer, buildProposal(answer, TODAY), SENT, TODAY);

  const date = (day: number, month: number, year: number) => ({ day, month, year });

  const cabangWithEveryValue = (title: string) => ({
    ...posterCabangWithFee,
    competition_title: title,
    registration_link: "https://lomba.example/daftar",
    location_type: "offline",
    city: "Bandung",
    registration_open: date(1, 12, 2026),
    event_start: date(10, 1, 2027),
    event_end: date(12, 1, 2027),
    result_date: date(20, 1, 2027),
  });

  const valuesOfCabang = {
    registrationStartDate: "2026-12-01",
    resultAnnouncementDate: "2027-01-20",
    location: "offline",
    locationCity: "Bandung",
    registrationUrl: "https://lomba.example/daftar",
  };

  const valuesLeftOut = {
    registrationStartDate: null,
    eventStartDate: null,
    eventEndDate: null,
    resultAnnouncementDate: null,
    location: null,
    locationCity: null,
    registrationUrl: null,
  };

  const differLinesFor = (cabang: string) =>
    [
      ["registration_open", "2026-12-01", "2026-12-02"],
      ["event_start", "2027-01-10", "2027-01-11"],
      ["event_end", "2027-01-12", "2027-01-13"],
      ["result_date", "2027-01-20", "2027-01-21"],
      ["city", "Bandung", "Malang"],
      ["registration_link", "https://lomba.example/a", "https://lomba.example/b"],
    ].map(
      ([field, poster, caption]) =>
        `differ | ${field} | ${cabang} | poster: ${poster} ; caption: ${caption}`,
    );

  const twoCabangWithEveryValue = [
    cabangWithEveryValue("Lomba Esai"),
    cabangWithEveryValue("Lomba Poster"),
  ];

  it.each([
    ["city", "Gedung A, Jl. Contoh 1, Bandung", "Bandung", 1],
    ["city", "Bandung", "Malang", 1],
    ["location_type", "offline", "hybrid", 1],
  ])("judges a differ line on %s: '%s' beside '%s'", (field, poster, caption, checkCount) => {
    const line = `differ | ${field} | Lomba Poster | poster: ${poster} ; caption: ${caption}`;
    const answer = answerOf(twoCabangWithEveryValue, [line]);

    const { checks } = checkedOf(answer);

    expect(checks).toHaveLength(checkCount);
  });

  it("leaves a value the sources differ on out of its own cabang only", () => {
    const answer = answerOf(twoCabangWithEveryValue, differLinesFor("Lomba Poster"));

    const { proposal, checks } = checkedOf(answer);

    const [first, second] = proposal.categories ?? [];
    expect(first).toMatchObject(valuesOfCabang);
    expect(second).toMatchObject(valuesLeftOut);
    expect(checks).toHaveLength(4);
    for (const check of checks) {
      expect(check.cabangIndex).toBe(1);
      expect(check.cabangLabel).toBe("Lomba Poster");
    }
  });

  it.each(["", "Lomba Poster"])(
    "leaves a guidebook link the sources differ on out of the list, as a check of the lomba (cabang '%s')",
    (cabang) => {
      const guidebooks = ["A | https://lomba.example/c", "B | https://lomba.example/tetap"];
      const line = `differ | guidebook_link | ${cabang} | poster: https://lomba.example/c ; caption: https://lomba.example/d`;
      const answer = answerOf(twoCabangWithEveryValue, [line], { guidebooks });

      const { proposal, checks } = checkedOf(answer);

      expect(proposal.guidebooks).toEqual([
        { name: "B", url: "https://lomba.example/tetap", fileId: null },
      ]);
      expect(checks).toMatchObject([
        { field: "guidebook_link", cabangIndex: null, reason: "sources_differ" },
      ]);
    },
  );

  it("leaves such a value out of every cabang when the line names none", () => {
    const answer = answerOf(twoCabangWithEveryValue, differLinesFor(""));

    const { proposal, checks } = checkedOf(answer);

    expect(proposal.categories).toHaveLength(2);
    for (const category of proposal.categories ?? []) {
      expect(category).toMatchObject(valuesLeftOut);
    }
    expect(checks).toHaveLength(4);
    for (const check of checks) expect(check.cabangIndex).toBeNull();
  });

  it("compares a result date with the close of its own cabang", () => {
    const first = {
      ...posterCabangWithFee,
      competition_title: "Lomba Esai",
      registration_close: date(20, 12, 2026),
      result_date: date(10, 1, 2027),
    };
    const second = {
      ...posterCabangWithFee,
      competition_title: "Lomba Poster",
      registration_close: date(20, 1, 2027),
      event_end: date(30, 1, 2027),
      result_date: date(10, 1, 2027),
    };

    const { proposal, checks } = checkedOf(answerOf([first, second]));

    expect(checks).toEqual([
      {
        field: "result_date",
        cabangIndex: 1,
        cabangLabel: "Lomba Poster",
        reason: "date_before_close",
        candidates: [{ source: null, value: "2027-01-10" }],
        suggestion: "2028-01-10",
      },
    ]);
    expect(proposal.categories?.[0]?.resultAnnouncementDate).toBe("2027-01-10");
    expect(proposal.categories?.[1]?.resultAnnouncementDate).toBeNull();
  });

  it("gives the awards date to a cabang with no result date", () => {
    const cabang = [
      {
        ...posterCabangWithFee,
        competition_title: "Lomba Esai",
        result_date: date(1, 2, 2027),
      },
      { ...posterCabangWithFee, competition_title: "Lomba Poster" },
    ];
    const awards = { awarding_date: date(27, 2, 2027) };
    const differing =
      "differ | result_date | Lomba Poster | poster: 2027-02-02 ; caption: 2027-02-03";

    const unchecked = checkedReadingOfAnswer(answerOf(cabang, [], awards), SENT, TODAY);
    const checked = checkedReadingOfAnswer(answerOf(cabang, [differing], awards), SENT, TODAY);

    expect(unchecked.proposal.categories?.[0]?.resultAnnouncementDate).toBe("2027-02-01");
    expect(unchecked.proposal.categories?.[1]?.resultAnnouncementDate).toBe("2027-02-27");
    expect(unchecked.proposal).not.toHaveProperty("resultAnnouncementDate");
    expect(unchecked.proposal).not.toHaveProperty("awardingDate");
    expect(checked.proposal.categories?.[1]?.resultAnnouncementDate).toBeNull();
  });

  it("compares the awards date with the dates of every cabang", () => {
    const closing = { ...posterCabangWithFee, registration_close: date(20, 1, 2027) };
    const cabang = [
      { ...closing, competition_title: "Lomba Esai", result_date: date(1, 2, 2027) },
      { ...closing, competition_title: "Lomba Poster", result_date: date(10, 3, 2027) },
      { ...closing, competition_title: "Lomba Debat" },
    ];
    const awards = { awarding_date: date(27, 2, 2027) };

    const { proposal, checks } = checkedReadingOfAnswer(answerOf(cabang, [], awards), SENT, TODAY);

    const resultDates = proposal.categories?.map((one) => one.resultAnnouncementDate);
    expect(resultDates).toEqual(["2027-02-01", "2027-03-10", null]);
    expect(checks.map((check) => check.field)).toEqual(["awarding_date"]);
    expect(proposal).not.toHaveProperty("awardingDate");
  });

  it("keeps the prize rows when the sources differ on a total", () => {
    const cabang = [
      { ...posterCabangWithFee, prizes: [{ title: "Juara 1", text: "Rp 5.000.000" }] },
    ];
    const rows = [{ title: "Juara 1", description: "Rp 5.000.000" }];

    const differing = checkedOf(
      answerOf(cabang, [
        "differ | prize_total | Cabang Poster | poster: 5000000 ; caption: 4000000",
      ]),
    );
    const inWords = checkedOf(
      answerOf(cabang, ["words_only | prize_total | Cabang Poster | poster: jutaan rupiah"]),
    );

    expect(differing.checks.map((check) => check.field)).toEqual(["prize_total"]);
    expect(differing.proposal.categories?.[0]?.prizes).toEqual(rows);
    expect(inWords.checks).toEqual([]);
    expect(inWords.proposal.categories?.[0]?.prizes).toEqual(rows);
  });

  const LONG_PLACE = "Gedung A, Jl. Contoh 1, Bandung, Jawa Barat";

  const cityCabang = (title: string, city: string) => ({
    ...posterCabangWithFee,
    competition_title: title,
    location_type: "offline",
    city,
  });

  const cityChecksOf = (cities: string[], cabang: string, poster: string, caption: string) => {
    const titles = ["Lomba Esai", "Lomba Poster"];
    const cabangList = cities.map((city, at) => cityCabang(titles[at]!, city));
    const line = `differ | city | ${cabang} | poster: ${poster} ; caption: ${caption}`;
    return checkedOf(answerOf(cabangList, [line])).checks;
  };

  it.each([
    ["the long one", [LONG_PLACE], 0],
    ["the short one", ["Bandung"], 1],
    ["another one", ["Malang"], 1],
    ["none, so the two values are compared", [""], 1],
  ])("judges two printings of a place when the answered city is %s", (_, cities, count) => {
    expect(cityChecksOf(cities, "Lomba Esai", LONG_PLACE, "Bandung")).toHaveLength(count);
  });

  it("makes no check when the answered city holds a part of two printed parts", () => {
    const checks = cityChecksOf([LONG_PLACE], "", "Bandung, Jawa Barat", "Kota Bandung");

    expect(checks).toEqual([]);
  });

  it.each([
    ["Lomba Esai", [LONG_PLACE, LONG_PLACE], 0],
    ["", [LONG_PLACE, LONG_PLACE], 0],
    ["", [LONG_PLACE, "Bandung"], 1],
    ["Lomba Esai", [LONG_PLACE, "Bandung"], 0],
    ["Lomba Poster", [LONG_PLACE, "Bandung"], 1],
  ])("judges a line of cabang '%s' among two answered cities %s", (cabang, cities, count) => {
    expect(cityChecksOf(cities, cabang, LONG_PLACE, "Bandung")).toHaveLength(count);
  });

  it("does not take a street named after a town for that town", () => {
    const street = "Jl. Bandung No. 3, Jakarta";

    expect(cityChecksOf([street], "", street, "Bandung")).toHaveLength(1);
  });

  it.each([
    ["Malang", "Kampus Universitas Negeri Malang"],
    ["Bandung", "Aula Unpad (Bandung)"],
    ["Bandung", "Aula Unpad - Bandung"],
    ["Bandung", "Aula Unpad, Bandung 40132"],
    ["Bandung", "Gedung A Bandung"],
    ["Bandung", "Kota Bandung"],
    ["Bandung", "Aula Unpad, Kab. Bandung"],
    ["Jakarta", "Jakarta Selatan"],
    ["Kota Malang", "Pendopo Kabupaten Malang, Kota Malang"],
  ])("makes no check for '%s' beside the answered city '%s'", (short, city) => {
    expect(cityChecksOf([city], "", short, city)).toEqual([]);
  });

  it.each([
    "Jl. Bandung No. 3, Jakarta",
    "Gedung Bandung, Surabaya",
    "Jl. Raya Bandung",
    "Jalan Raya Bandung",
    "Jln. Raya Bandung",
  ])("keeps the check for 'Bandung' beside the answered city '%s'", (city) => {
    expect(cityChecksOf([city], "", "Bandung", city)).toHaveLength(1);
  });

  it.each([
    ["Kota Malang", "Gedung DPRD Kabupaten Malang", "Gedung DPRD Kabupaten Malang"],
    ["Kota Bogor", "Kab. Bogor", "Kab. Bogor"],
    ["Kota Bandung", "Kabupaten Bandung", "Kabupaten Bandung"],
    ["Kota Bandung", "Kabupaten Bandung", "Bandung"],
  ])("makes a check for '%s' against '%s' beside the answered city '%s'", (one, other, city) => {
    expect(cityChecksOf([city], "", one, other)).toHaveLength(1);
  });

  it("makes no check when only one of two printings says Kota", () => {
    expect(cityChecksOf(["Bandung"], "", "Bandung", "Kota Bandung")).toEqual([]);
  });

  it("keeps the format of an online cabang beside one on site with a longer city", () => {
    const campus = "Kampus Universitas Negeri Malang";
    const line = `differ | city | | poster: Malang ; caption: ${campus}`;
    const online = { ...posterCabangWithFee, competition_title: "Lomba Esai" };
    const onSite = cityCabang("Lomba Poster", campus);

    const { proposal, checks } = checkedOf(answerOf([online, onSite], [line]));

    expect(checks).toEqual([]);
    expect(proposal.categories?.map(({ location }) => location)).toEqual(["online", "offline"]);
    expect(proposal.categories?.[1]?.locationCity).toBe(campus);
  });

  it("takes the disputed day out for a stage line with an empty part in it", () => {
    const line = "differ | stage | Final | | poster: 2027-02-11 ; caption: 2027-02-10";
    const stages = ["Final | 2027-02-10 |  | "];

    const { proposal, checks } = checkedOf(answerOf([posterCabangWithFee], [line], { stages }));

    expect(checks).toMatchObject([{ field: "stage", stageName: "Final" }]);
    expect(proposal).not.toHaveProperty("stages");
  });

  it("completes a differ line without a year against the one of two stages it disputes", () => {
    const openCabang = (title: string, open: [number, number], close: [number, number]) => ({
      ...posterCabangWithFee,
      competition_title: title,
      registration_open: date(1, ...open),
      registration_close: date(20, ...close),
    });
    const cabangList = [
      openCabang("Cabang A", [12, 2026], [1, 2027]),
      openCabang("Cabang B", [10, 2026], [12, 2027]),
    ];
    const line = "differ | stage | Final | poster: 0000-11-18 ; caption: 0000-11-19";
    const stages = ["Final | 0000-11-18 |  | Cabang A", "Final | 0000-11-25 |  | Cabang B"];

    const { proposal, checks } = checkedOf(answerOf(cabangList, [line], { stages }));

    expect(checks[0]?.candidates.map(({ value }) => value)).toEqual(["2026-11-18", "2026-11-19"]);
    expect(proposal.stages).toEqual([
      { title: "Cabang B: Final", startDate: "2027-11-25", endDate: null },
    ]);
  });

  it("takes out a disputed stage whose line names the lomba in place of a cabang", () => {
    const line = "differ | stage | Final | poster: 2027-02-10 ; caption: 2027-02-11";
    const stages = ["Final | 2027-02-10 |  | Lomba Contoh Nasional"];
    const answer = answerOf([posterCabangWithFee], [line], { stages });

    const { proposal, judgedStages } = checkedOf(answer);

    expect(proposal).not.toHaveProperty("stages");
    expect(judgedStages?.map(({ stage }) => stage.title)).toEqual(["Final"]);
  });

  it.each([" |", " | |"])("keeps the values of a price line that ends in '%s'", (end) => {
    const line = `differ | fee | Cabang Poster | poster: 50000 ; caption: 40000${end}`;

    const { checks } = checkedOf(answerOf([posterCabangWithFee], [line]));

    expect(checks.map((check) => check.field)).toEqual(["fee"]);
    expect(checks[0]?.candidates.map(({ value }) => value)).toEqual(["50000", "40000"]);
  });

  const JANUARY = { year: 2027, month: 1 };

  const closingCabang = (title: string, close: ReturnType<typeof date>) => ({
    ...posterCabangWithFee,
    competition_title: title,
    registration_close: close,
  });

  const stageDaysChecked = (cabangList: unknown[], end: string) => {
    const line = `differ | stage | TM | poster: 0000-12-18 ; caption: 0000-12-19${end}`;
    const stages = ["TM | 0000-12-18 |  | Cabang A"];
    const answer = answerOf(cabangList, [line], { stages });
    const proposal = buildProposal(answer, JANUARY);
    const { checks } = applyRepostReadingChecks(answer, proposal, SENT, JANUARY);
    return checks.map((check) => [check.stageName, check.candidates.map(({ value }) => value)]);
  };

  it.each(["", " |", " | |"])(
    "gives a day without a year on a stage line ending in '%s' the year of the stage",
    (end) => {
      const cabangList = [closingCabang("Cabang A", date(10, 1, 2027))];

      expect(stageDaysChecked(cabangList, end)).toEqual([["TM", ["2026-12-18", "2026-12-19"]]]);
    },
  );

  it("completes the days of a stage line against the cabang of its stage alone", () => {
    const cabangList = [
      closingCabang("Cabang A", date(10, 1, 2027)),
      closingCabang("Cabang B", date(20, 12, 2027)),
    ];

    expect(stageDaysChecked(cabangList, "")).toEqual([["TM", ["2026-12-18", "2026-12-19"]]]);
  });
});

describe("withWebScheme", () => {
  it("withWebScheme keeps a text that already has a scheme", () => {
    expect(withWebScheme("ftp://lomba.example/panduan.pdf")).toBe(
      "ftp://lomba.example/panduan.pdf",
    );
    expect(withWebScheme("bit.ly/x")).toBe("https://bit.ly/x");
    expect(withWebScheme("HTTP://a.example")).toBe("HTTP://a.example");
  });
});

describe("nextYearOf", () => {
  it("suggests the same day one year later, and nothing for a 29 February with no match", () => {
    expect(nextYearOf("2026-01-05")).toBe("2027-01-05");
    expect(nextYearOf("2028-02-29")).toBeNull();
  });
});

describe("withAwardingDateInOrder", () => {
  const readingOf = (
    lomba: Record<string, unknown>,
    cabang: Record<string, unknown> = {},
    readingChecks: string[] = [],
  ) => {
    const answer = {
      competition_name: "Olimpiade Sains Contoh",
      organizer_name: "",
      source_account: "",
      organizer_website: "",
      cabang: [{ ...posterCabangWithFee, ...cabang }],
      reading_checks: readingChecks,
      ...lomba,
    };
    const proposal = buildProposal(answer, TODAY);
    return applyRepostReadingChecks(answer, proposal, ["poster", "caption"], TODAY);
  };
  const awardsCheckOf = (value: string) => ({
    field: "awarding_date",
    cabangIndex: null,
    cabangLabel: null,
    reason: "awarding_out_of_order",
    candidates: [{ source: null, value }],
    suggestion: null,
  });
  const awardsOn = (day: number, month: number, year: number) => ({
    awarding_date: { day, month, year },
  });
  const FEB_6 = { day: 6, month: 2, year: 2027 };

  it("leaves out an awards date before the result date, a stage or the close, with a check in its place", () => {
    const stageOnFeb6 = { stages: ["Final | 2027-02-06 |  | "] };
    const cases = [
      { reading: readingOf(awardsOn(5, 2, 2027), { result_date: FEB_6 }), value: "2027-02-05" },
      { reading: readingOf({ ...awardsOn(5, 2, 2027), ...stageOnFeb6 }), value: "2027-02-05" },
      { reading: readingOf(awardsOn(19, 12, 2026)), value: "2026-12-19" },
    ];

    for (const { reading, value } of cases) {
      const ordered = withAwardingDateInOrder(reading);

      expect(ordered.proposal).not.toHaveProperty("awardingDate");
      expect(ordered.checks).toContainEqual(awardsCheckOf(value));
    }
  });

  it("keeps an awards date on the day of the result date, a stage or the close", () => {
    const stageOnFeb6 = { stages: ["Final | 2027-02-06 |  | "] };
    const cases = [
      { reading: readingOf(awardsOn(6, 2, 2027), { result_date: FEB_6 }), value: "2027-02-06" },
      { reading: readingOf({ ...awardsOn(6, 2, 2027), ...stageOnFeb6 }), value: "2027-02-06" },
      { reading: readingOf(awardsOn(20, 12, 2026)), value: "2026-12-20" },
    ];

    for (const { reading, value } of cases) {
      const ordered = withAwardingDateInOrder(reading);

      expect(ordered.proposal.awardingDate).toBe(value);
      expect(ordered.checks.some((check) => check.field === "awarding_date")).toBe(false);
    }
  });

  it("keeps an awards date before a result date that a differ line leaves out", () => {
    const checked = readingOf(awardsOn(5, 2, 2027), { result_date: FEB_6 }, [
      "differ | result_date | | poster: 2027-02-06 ; caption: 2027-02-01",
    ]);

    expect(checked.proposal.categories?.[0]?.resultAnnouncementDate).toBeNull();

    const ordered = withAwardingDateInOrder(checked);

    expect(ordered.proposal.awardingDate).toBe("2027-02-05");
    expect(ordered.checks.some((check) => check.field === "awarding_date")).toBe(false);
  });

  it("leaves out an awards date before a stage with a check in its place, and keeps one on its day", () => {
    const stageOnFeb6 = { stages: ["Final | 2027-02-06 |  | "] };
    const before = readingOf({ ...awardsOn(5, 2, 2027), ...stageOnFeb6 });

    expect(before.proposal.stages?.[0]?.startDate).toBe("2027-02-06");

    const orderedBefore = withAwardingDateInOrder(before);

    expect(orderedBefore.proposal).not.toHaveProperty("awardingDate");
    expect(orderedBefore.checks).toContainEqual(awardsCheckOf("2027-02-05"));

    const onDay = readingOf({ ...awardsOn(6, 2, 2027), ...stageOnFeb6 });
    const orderedOnDay = withAwardingDateInOrder(onDay);

    expect(orderedOnDay.proposal.awardingDate).toBe("2027-02-06");
    expect(orderedOnDay.checks.some((check) => check.field === "awarding_date")).toBe(false);
  });

  it("never changes the reading it is given", () => {
    const reading = readingOf(awardsOn(5, 2, 2027), { result_date: FEB_6 });
    const before = structuredClone(reading);

    withAwardingDateInOrder(reading);

    expect(reading).toEqual(before);
  });
});

describe("an awards date no cabang takes as its result date", () => {
  const FEB_1 = { day: 1, month: 2, year: 2027 };
  const FEB_6 = { day: 6, month: 2, year: 2027 };
  const answerWith = (stages: string[], cabangList: Record<string, unknown>[]) => ({
    competition_name: "Olimpiade Sains Contoh",
    awarding_date: FEB_6,
    cabang: cabangList.map((overrides) => ({ ...posterCabangWithFee, ...overrides })),
    stages,
    reading_checks: [] as string[],
  });
  const readingFrom = (stages: string[], cabangList: Record<string, unknown>[]) =>
    checkedReadingOfAnswer(answerWith(stages, cabangList), ["poster", "caption"], TODAY);
  const awards = { title: "Penganugerahan", startDate: "2027-02-06", endDate: null };

  it("becomes a stage of that day, behind a final on the same day", () => {
    const reading = readingFrom(["Final | 2027-02-06 |  | "], [{ result_date: FEB_1 }]);

    expect(reading.proposal.stages).toEqual([
      { title: "Final", startDate: "2027-02-06", endDate: null },
      awards,
    ]);
    expect(reading.proposal).not.toHaveProperty("awardingDate");
  });

  it("stays the result date of a cabang that has none, without a stage", () => {
    const reading = readingFrom([], [{}]);

    expect(reading.proposal.categories?.[0]?.resultAnnouncementDate).toBe("2027-02-06");
    expect(reading.proposal.stages).toBeUndefined();
  });

  it("is no stage when it is the result date of every cabang", () => {
    const reading = readingFrom([], [{ result_date: FEB_6 }]);

    expect(reading.proposal.stages).toBeUndefined();
  });

  it.each([
    "Awarding Night",
    "Penganugerahan Juara",
    "Penyerahan Hadiah",
    "Malam Penghargaan",
    "Pameran Karya",
  ])("adds no stage beside %s on that day", (name) => {
    const reading = readingFrom([`${name} | 2027-02-05 | 2027-02-06 | `], [{ result_date: FEB_1 }]);

    expect(reading.proposal.stages?.map(({ title }) => title)).toEqual([name]);
  });

  it("is told when the list of stages is full", () => {
    const stages = Array.from({ length: 15 }, (_, index) => `Sesi ${index + 1} | 2027-02-05 |  | `);
    const answer = answerWith(stages, [{ result_date: FEB_1 }]);

    const reading = checkedReadingOfAnswer(answer, ["poster", "caption"], TODAY);

    expect(reading.proposal.stages).toHaveLength(15);
    const told = readingLeftOutOf(answer, TODAY, reading).map(({ text }) => text);
    expect(told).toContain("Jadwal lain: Penganugerahan · 2027-02-06");
  });
});

describe("the year of an opening date in a check line", () => {
  const closing = (title: string, day: number, month: number, year: number) => ({
    ...posterCabangWithFee,
    competition_title: title,
    registration_close: { day, month, year },
  });

  const openingCandidatesOf = (cabang: unknown[], lines: string[]): (string | undefined)[] => {
    const answer = { competition_name: "Lomba Contoh", cabang, reading_checks: lines };
    const { checks } = checkedReadingOfAnswer(answer, ["poster", "caption"], TODAY);
    const opening = checks.find((check) => check.field === "registration_open");
    return (opening?.candidates ?? []).map((candidate) => candidate.value);
  };

  it("an opening date the sources differ on is not after the close", () => {
    const candidates = openingCandidatesOf(
      [closing("Cabang A", 2, 1, 0)],
      ["differ | registration_open | | poster: 0000-11-02 ; caption: 0000-11-03"],
    );

    expect(candidates).toEqual(["2026-11-02", "2026-11-03"]);
  });

  it("keeps a printed year of an opening date", () => {
    const candidates = openingCandidatesOf(
      [closing("Cabang A", 2, 1, 0)],
      ["differ | registration_open | | poster: 2027-11-02 ; caption: 0000-11-03"],
    );

    expect(candidates).toEqual(["2027-11-02", "2026-11-03"]);
  });

  it("judges a line of the whole post against the earliest close, and a named one against its own", () => {
    const cabang = [closing("Cabang A", 2, 1, 2027), closing("Cabang B", 30, 11, 2027)];
    const values = "poster: 0000-11-02 ; caption: 0000-11-03";

    expect(openingCandidatesOf(cabang, [`differ | registration_open | | ${values}`])).toEqual([
      "2026-11-02",
      "2026-11-03",
    ]);
    expect(
      openingCandidatesOf(cabang, [`differ | registration_open | Cabang B | ${values}`]),
    ).toEqual(["2027-11-02", "2027-11-03"]);
  });

  it("takes the poster's close where the sources differ on the close", () => {
    const candidates = openingCandidatesOf(
      [closing("Cabang A", 2, 1, 2027)],
      [
        "differ | registration_open | | poster: 0000-11-02 ; caption: 0000-11-03",
        "differ | registration_close | | poster: 2027-01-02 ; caption: 2027-11-30",
      ],
    );

    expect(candidates).toEqual(["2026-11-02", "2026-11-03"]);
  });

  it("takes the close of the first of two lines on one cabang, as the draft does", () => {
    const candidates = openingCandidatesOf(
      [closing("Cabang A", 2, 1, 2027)],
      [
        "differ | registration_open | | poster: 0000-11-02 ; caption: 0000-11-03",
        "differ | registration_close | | poster: 2027-01-02 ; caption: 2027-01-05",
        "differ | registration_close | Cabang A | poster: 0000-11-29 ; caption: 0000-11-30",
      ],
    );

    expect(candidates).toEqual(["2026-11-02", "2026-11-03"]);
  });

  describe("takes the close of the last line that concerns a cabang, as the draft does", () => {
    const cabang = [closing("Cabang A", 2, 1, 2027), closing("Cabang B", 30, 11, 2027)];
    const opening =
      "differ | registration_open | Cabang A | poster: 0000-11-02 ; caption: 0000-11-03";
    const wholePost = "differ | registration_close | | poster: 0000-11-29 ; caption: 0000-11-30";
    const ofCabang =
      "differ | registration_close | Cabang A | poster: 2027-01-02 ; caption: 2027-01-05";

    it("when the line of the cabang comes last", () => {
      const candidates = openingCandidatesOf(cabang, [opening, wholePost, ofCabang]);

      expect(candidates).toEqual(["2026-11-02", "2026-11-03"]);
    });

    it("when the line of the whole post comes last", () => {
      const candidates = openingCandidatesOf(cabang, [opening, ofCabang, wholePost]);

      expect(candidates).toEqual(["2027-11-02", "2027-11-03"]);
    });
  });

  it("moves nothing without a close", () => {
    const candidates = openingCandidatesOf(
      [{ ...posterCabangWithFee, registration_close: NOT_PRINTED }],
      ["differ | registration_open | | poster: 0000-11-02 ; caption: 0000-11-03"],
    );

    expect(candidates).toEqual(["2027-11-02", "2027-11-03"]);
  });
});
