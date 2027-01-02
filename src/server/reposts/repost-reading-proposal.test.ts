// @vitest-environment node

import { describe, expect, it } from "vitest";
import { readCategories } from "@/server/reposts/repost-category-fields";
import { checkedReadingOfAnswer } from "@/server/reposts/repost-reading-checks";
import { readingLeftOutOf } from "@/server/reposts/repost-reading-left-out";
import {
  buildProposal,
  calendarMonthInWib,
  completeDate,
  withDotsForHostStars,
  withPlainLinkHosts,
} from "@/server/reposts/repost-reading-proposal";

// 2026-12-03 in WIB.
const TODAY = { year: 2026, month: 12 };

const parts = (day: number | null, month: number | null, year: number | null) => ({
  day,
  month,
  year,
});

const NO_DATE = parts(null, null, null);

type CabangOverrides = Record<string, unknown>;

const cabang = (overrides: CabangOverrides = {}) => ({
  competition_title: "Cabang Olimpiade",
  registration_link: "",
  guidebook_link: "",
  contacts: [],
  location_type: "",
  city: "",
  registration_open: NO_DATE,
  registration_close: NO_DATE,
  registration_close_time: "",
  event_start: NO_DATE,
  event_end: NO_DATE,
  audience: [],
  mode: "",
  team_min: null,
  team_max: null,
  fee_state: "not_stated",
  fee_waves: [],
  fee_basis: "",
  prize_total_idr: null,
  prize_first_idr: null,
  topics: [],
  description: "",
  ...overrides,
});

const answer = (overrides: Record<string, unknown> = {}, cabangList = [cabang()]) => ({
  competition_name: "Olimpiade Sains Contoh",
  organizer_name: "",
  source_account: "",
  organizer_website: "",
  cabang: cabangList,
  ...overrides,
});

describe("completing a date", () => {
  it("completes a yearless date to this year, or next year when its month has passed", () => {
    expect(completeDate(parts(5, 1, null), TODAY)).toBe("2027-01-05");
    expect(completeDate(parts(12, 12, null), TODAY)).toBe("2026-12-12");
    expect(completeDate(parts(20, 11, null), TODAY)).toBe("2027-11-20");
  });

  it("keeps a printed year as printed", () => {
    expect(completeDate(parts(5, 1, 2025), TODAY)).toBe("2025-01-05");
    expect(completeDate(parts(12, 12, 2030), TODAY)).toBe("2030-12-12");
  });

  it("gives nothing for a missing day or month, a year that is not four digits or a date that does not exist", () => {
    expect(completeDate(parts(null, 12, 2026), TODAY)).toBeNull();
    expect(completeDate(parts(5, null, 2026), TODAY)).toBeNull();
    expect(completeDate(parts(5, 1, 26), TODAY)).toBeNull();
    expect(completeDate(parts(31, 2, null), TODAY)).toBeNull();
    expect(completeDate("2026-12-03", TODAY)).toBeNull();
  });

  it("reads a part of 0 as not printed", () => {
    expect(completeDate(parts(5, 1, 0), TODAY)).toBe("2027-01-05");
    expect(completeDate(parts(0, 12, 2026), TODAY)).toBeNull();
    expect(completeDate(parts(5, 0, 2026), TODAY)).toBeNull();
  });

  it("reads the current month on the WIB calendar, not on UTC", () => {
    expect(calendarMonthInWib(new Date("2026-12-31T20:00:00Z"))).toEqual({ year: 2027, month: 1 });
    expect(calendarMonthInWib(new Date("2026-12-03T01:00:00Z"))).toEqual(TODAY);
  });

  it("completes the dates of a proposal against today", () => {
    const proposal = buildProposal(
      answer({}, [
        cabang({
          registration_open: parts(3, 12, null),
          registration_close: parts(5, 1, null),
          event_start: parts(9, 1, 2027),
          event_end: parts(10, 1, null),
        }),
      ]),
      TODAY,
    );

    expect(proposal.categories?.[0]?.registrationStartDate).toBe("2026-12-03");
    expect(proposal.categories?.[0]?.eventStartDate).toBeNull();
    expect(proposal.categories?.[0]?.eventEndDate).toBeNull();
    expect(proposal.categories?.[0]?.registrationEnd).toEqual({ date: "2027-01-05", time: null });
  });

  it("reads the awards date the post states, completed against today, and none without a day", () => {
    const stated = buildProposal(answer({ awarding_date: parts(27, 2, 0) }), TODAY);
    const notStated = buildProposal(answer({ awarding_date: parts(0, 0, 0) }), TODAY);

    expect(stated.awardingDate).toBe("2027-02-27");
    expect(notStated).not.toHaveProperty("awardingDate");
  });
});

describe("an opening date and its close", () => {
  const cabangDated = (registrationOpen: unknown, registrationClose: unknown) => {
    const dated = cabang({
      registration_open: registrationOpen,
      registration_close: registrationClose,
    });
    return buildProposal(answer({}, [dated]), TODAY).categories?.[0];
  };

  it("an opening date without a year is not after the close", () => {
    const first = cabangDated(parts(2, 11, null), parts(2, 1, null));

    expect(first?.registrationStartDate).toBe("2026-11-02");
    expect(first?.registrationEnd?.date).toBe("2027-01-02");
  });

  it("an opening date in the same turn of the year stays", () => {
    const first = cabangDated(parts(18, 12, null), parts(5, 1, null));

    expect(first?.registrationStartDate).toBe("2026-12-18");
    expect(first?.registrationEnd?.date).toBe("2027-01-05");
  });

  it("a printed year on the opening date is kept", () => {
    const first = cabangDated(parts(2, 11, 2027), parts(2, 1, 2027));

    expect(first?.registrationStartDate).toBe("2027-11-02");
    expect(first?.registrationEnd?.date).toBe("2027-01-02");
  });

  it("an opening date with no close keeps the plain rule", () => {
    const first = cabangDated(parts(1, 11, null), NO_DATE);

    expect(first?.registrationStartDate).toBe("2027-11-01");
  });

  it("a year is counted from the given month", () => {
    const closing = cabang({ registration_close: parts(30, 11, null) });

    const proposal = buildProposal(answer({}, [closing]), { year: 2026, month: 11 });

    expect(proposal.categories?.[0]?.registrationEnd?.date).toBe("2026-11-30");
  });
});

describe("a stated fee of 0", () => {
  const cabangCharging = (feeState: string, feeWaves: unknown[]) => {
    const charging = cabang({
      registration_close: parts(30, 12, 2026),
      fee_state: feeState,
      fee_basis: "per_person",
      fee_waves: feeWaves,
    });
    return buildProposal(answer({}, [charging]), TODAY).categories?.[0];
  };

  it("a fee of 0 is free", () => {
    const zero = cabangCharging("stated", [{ amount_idr: 0, until: NO_DATE }]);
    const free = cabangCharging("free", []);

    expect(zero?.feeState).toBe(free?.feeState);
    expect(zero?.feeState).toBe("free");
    expect(zero?.feeWaves).toEqual([]);
    expect(zero?.feeBasis).toBeNull();
  });

  it("a fee of 0 beside a real price stays paid", () => {
    const paid = cabangCharging("stated", [
      { amount_idr: 0, until: parts(10, 12, 2026) },
      { amount_idr: 50000, until: NO_DATE },
    ]);

    expect(paid?.feeState).toBe("stated");
    expect(paid?.feeBasis).toBe("per_person");
    expect(paid?.feeWaves).toEqual([
      { amount: 0, endsOn: "2026-12-10", name: null },
      { amount: 50000, endsOn: null, name: null },
    ]);
  });
});

describe("the contacts of a proposal", () => {
  it("normalises the phone numbers of a proposal and drops one that does not normalise", () => {
    const proposal = buildProposal(
      answer({}, [
        cabang({
          contacts: [
            { name: "Raafi", phone: "+62 857-1075-4041", role: "" },
            { name: "Sinta", phone: "0812 3456 7890", role: "Ketua" },
            { name: "Budi", phone: "12345", role: "" },
            { name: "", phone: "081234567891", role: "" },
          ],
        }),
      ]),
      TODAY,
    );

    expect(proposal.contacts).toEqual([
      { name: "Raafi", phone: "6285710754041", roleLabel: null },
      { name: "Sinta", phone: "6281234567890", roleLabel: "Ketua" },
      { name: "Budi", phone: null, roleLabel: null },
    ]);
  });

  it("lists a number once when two cabang print it", () => {
    const contact = { name: "Raafi", phone: "081234567890", role: "" };

    const proposal = buildProposal(
      answer({}, [cabang({ contacts: [contact] }), cabang({ contacts: [contact] })]),
      TODAY,
    );

    expect(proposal.contacts).toHaveLength(1);
  });
});

describe("the form's parse over a proposal", () => {
  it("leaves out a field the form's parse refuses and keeps the rest", () => {
    const proposal = buildProposal(
      answer({ organizer_website: "bukan tautan", organizer_instagram_handle: "himpunanuji" }),
      TODAY,
    );

    expect(proposal.organizerWebsiteUrl).toBeUndefined();
    expect(proposal.sourceAccount).toBe("@himpunanuji");
    expect(proposal.title).toBe("Olimpiade Sains Contoh");
  });

  it("fills the organiser's account from the handle the post prints, not from the account that posted it", () => {
    const printed = answer({
      source_account: "@pengunggah.uji",
      organizer_instagram_handle: "HimpunanUji",
    });

    const proposal = buildProposal(printed, TODAY);

    expect(proposal.sourceAccount).toBe("@himpunanuji");
  });

  it("leaves the organiser's account empty when the post prints none, and when it prints a promo account", () => {
    const none = answer({ source_account: "@pengunggah.uji" });
    const promo = answer({
      source_account: "@pengunggah.uji",
      organizer_instagram_handle: "@infolomba",
    });

    expect(buildProposal(none, TODAY).sourceAccount).toBeUndefined();
    expect(buildProposal(promo, TODAY).sourceAccount).toBeUndefined();
  });

  it("a website printed without a scheme is kept", () => {
    const bare = buildProposal(answer({ organizer_website: "lombaesaieropa.com" }), TODAY);
    const withWww = buildProposal(answer({ organizer_website: "www.batiknawilis.com" }), TODAY);

    expect(bare.organizerWebsiteUrl).toBe("https://lombaesaieropa.com");
    expect(withWww.organizerWebsiteUrl).toBe("https://www.batiknawilis.com");
  });

  it("a website printed with a scheme is unchanged", () => {
    const proposal = buildProposal(
      answer({ organizer_website: "http://batiknawilis.com/lomba" }),
      TODAY,
    );

    expect(proposal.organizerWebsiteUrl).toBe("http://batiknawilis.com/lomba");
  });

  it("a shared host is not proposed as the website", () => {
    const proposal = buildProposal(answer({ organizer_website: "linktr.ee/himadkv" }), TODAY);

    expect(proposal.organizerWebsiteUrl).toBeUndefined();
  });

  it("a person's link is not proposed as the website", () => {
    const proposal = buildProposal(
      answer({ organizer_website: "https://ig.me/m/himpunanuji" }),
      TODAY,
    );

    expect(proposal.organizerWebsiteUrl).toBeUndefined();
  });

  it("an answer that is no web address is not proposed as the website", () => {
    for (const website of ["TBA", "-", "@himadkv"]) {
      const proposal = buildProposal(answer({ organizer_website: website }), TODAY);

      expect.soft(proposal.organizerWebsiteUrl, website).toBeUndefined();
    }
  });

  it("leaves out the field of a cabang the parse refuses and keeps the cabang", () => {
    const proposal = buildProposal(
      answer({}, [
        cabang({
          mode: "team",
          team_min: 5,
          team_max: 2,
          audience: ["mahasiswa"],
        }),
      ]),
      TODAY,
    );

    const [first] = proposal.categories ?? [];
    expect(first?.title).toBe("Cabang Olimpiade");
    expect(first?.audience).toEqual(["mahasiswa"]);
    expect(first?.minTeamSize).toBeNull();
    expect(first?.maxTeamSize).toBe(2);
  });

  it("reads a team size of 0 as not printed, and keeps one that is printed", () => {
    const zero = buildProposal(
      answer({}, [cabang({ mode: "team", team_min: 0, team_max: 0 })]),
      TODAY,
    );
    const printed = buildProposal(
      answer({}, [cabang({ mode: "team", team_min: 2, team_max: 5 })]),
      TODAY,
    );

    const [zeroFirst] = zero.categories ?? [];
    const [printedFirst] = printed.categories ?? [];
    expect(zeroFirst?.minTeamSize).toBeNull();
    expect(zeroFirst?.maxTeamSize).toBeNull();
    expect(printedFirst?.minTeamSize).toBe(2);
    expect(printedFirst?.maxTeamSize).toBe(5);
  });

  it("leaves out the stated fee of a cabang whose prices are refused", () => {
    const proposal = buildProposal(
      answer({}, [
        cabang({
          registration_close: parts(10, 12, 2026),
          fee_state: "stated",
          fee_basis: "per_person",
          fee_waves: [
            { amount_idr: 50000, until: parts(20, 12, 2026) },
            { amount_idr: 75000, until: NO_DATE },
          ],
        }),
      ]),
      TODAY,
    );

    const [first] = proposal.categories ?? [];
    expect(first?.feeState).toBeNull();
    expect(first?.feeWaves).toEqual([]);
    expect(first?.registrationEnd).toEqual({ date: "2026-12-10", time: null });
  });

  it("keeps the last price when the poster prints an end date on it, and leaves that date out", () => {
    const proposal = buildProposal(
      answer({}, [
        cabang({
          registration_close: parts(30, 12, 2026),
          fee_state: "stated",
          fee_basis: "per_person",
          fee_waves: [
            { amount_idr: 50000, until: parts(10, 12, 2026) },
            { amount_idr: 75000, until: parts(20, 12, 2026) },
          ],
        }),
      ]),
      TODAY,
    );

    expect(proposal.categories?.[0]?.feeState).toBe("stated");
    expect(proposal.categories?.[0]?.feeWaves).toEqual([
      { amount: 50000, endsOn: "2026-12-10", name: null },
      { amount: 75000, endsOn: null, name: null },
    ]);
  });

  it("keeps the prices of a stated fee the parse accepts", () => {
    const proposal = buildProposal(
      answer({}, [
        cabang({
          registration_close: parts(30, 12, 2026),
          fee_state: "stated",
          fee_basis: "per_team",
          fee_waves: [
            { amount_idr: 50000, until: parts(10, 12, 2026) },
            { amount_idr: 75000, until: NO_DATE },
          ],
        }),
      ]),
      TODAY,
    );

    expect(proposal.categories?.[0]?.feeWaves).toEqual([
      { amount: 50000, endsOn: "2026-12-10", name: null },
      { amount: 75000, endsOn: null, name: null },
    ]);
    expect(proposal.categories?.[0]?.feeBasis).toBe("per_team");
  });

  it("gives an empty proposal for an answer that states nothing", () => {
    const proposal = buildProposal(
      {
        competition_name: "",
        organizer_name: "",
        source_account: "",
        organizer_website: "",
        cabang: [],
      },
      TODAY,
    );

    expect(proposal).toEqual({});
  });

  it("refuses an answer that has not the shape of the schema", () => {
    expect(() => buildProposal({ competition_name: "x" }, TODAY)).toThrow();
    expect(() => buildProposal("text", TODAY)).toThrow();
  });
});

describe("the cabang of a proposal", () => {
  const baseCabang = (overrides: CabangOverrides = {}) =>
    cabang({
      competition_title: "Lomba Esai",
      registration_close: parts(20, 12, 2026),
      fee_state: "stated",
      fee_waves: [{ amount_idr: 50000, until: NO_DATE }],
      fee_basis: "per_person",
      ...overrides,
    });

  const pairsThatDiffer: Array<[string, CabangOverrides, CabangOverrides]> = [
    ["audience", { audience: ["sma_smk"] }, { audience: ["mahasiswa"] }],
    ["mode", { mode: "individual" }, { mode: "team", team_min: 2, team_max: 5 }],
    [
      "team size",
      { mode: "team", team_min: 2, team_max: 3 },
      { mode: "team", team_min: 2, team_max: 5 },
    ],
    [
      "close",
      { registration_close: parts(20, 12, 2026) },
      { registration_close: parts(21, 12, 2026) },
    ],
    [
      "sign-up link",
      { registration_link: "https://lomba.example/a" },
      { registration_link: "https://lomba.example/b" },
    ],
    ["fee state", { fee_state: "stated" }, { fee_state: "free" }],
    [
      "fee waves",
      { fee_waves: [{ amount_idr: 50000, until: NO_DATE }] },
      { fee_waves: [{ amount_idr: 60000, until: NO_DATE }] },
    ],
  ];

  it.each(pairsThatDiffer)(
    "keeps two cabang under one printed label apart when %s differs",
    (_field, firstOverrides, secondOverrides) => {
      const proposal = buildProposal(
        answer({}, [baseCabang(firstOverrides), baseCabang(secondOverrides)]),
        TODAY,
      );

      expect(proposal.categories).toHaveLength(2);
    },
  );

  it("keeps two levels under one printed label as two cabang, each with its own audience", () => {
    const proposal = buildProposal(
      answer({}, [baseCabang({ audience: ["sma_smk"] }), baseCabang({ audience: ["mahasiswa"] })]),
      TODAY,
    );

    expect(proposal.categories?.[0]?.audience).toEqual(["sma_smk"]);
    expect(proposal.categories?.[1]?.audience).toEqual(["mahasiswa"]);
  });

  it("merges cabang that repeat every field, the name compared after tidying", () => {
    const proposal = buildProposal(
      answer({}, [baseCabang(), baseCabang({ competition_title: "  lomba   ESAI " })]),
      TODAY,
    );

    expect(proposal.categories).toHaveLength(1);
    expect(proposal.categories?.[0]?.title).toBe("Lomba Esai");
  });

  it("a proposal never marks a cabang not stated", () => {
    const proposal = buildProposal(answer({}, [baseCabang({ audience: [], topics: [] })]), TODAY);

    expect(proposal.categories?.[0]?.audienceNotStated).toBe(false);
    expect(proposal.categories?.[0]?.topicsNotStated).toBe(false);
  });

  it("a repost proposal takes only the organiser's account from their Instagram handle", () => {
    const withHandle = buildProposal(answer({ organizer_instagram_handle: "olimnas.id" }), TODAY);

    expect(withHandle).toEqual({
      ...buildProposal(answer(), TODAY),
      sourceAccount: "@olimnas.id",
    });
    expect(Object.keys(withHandle).filter((key) => /instagram/i.test(key))).toEqual([]);
  });

  type OwnKey = "locationCity" | "eventStartDate" | "resultAnnouncementDate";
  type MergedCase = [
    string,
    CabangOverrides,
    CabangOverrides,
    OwnKey | "topics" | "description" | "prizes",
    unknown,
  ];

  const offlineIn = (city: string) => ({ location_type: "offline", city });
  const oneRow = (text: string) => ({ prizes: [{ title: "Juara 1", text }] });

  const pairsThatMerge: MergedCase[] = [
    ["topics", { topics: ["essay"] }, { topics: ["olympiad"] }, "topics", ["essay"]],
    [
      "description",
      { description: "Esai untuk siswa SMA." },
      { description: "Esai untuk mahasiswa." },
      "description",
      "Esai untuk siswa SMA.",
    ],
    ["city", offlineIn("Bandung"), offlineIn("Surabaya"), "locationCity", "Bandung"],
    [
      "event start",
      { event_start: parts(5, 1, 2027) },
      { event_start: parts(6, 1, 2027) },
      "eventStartDate",
      null,
    ],
    [
      "result date",
      { result_date: parts(10, 1, 2027) },
      { result_date: parts(11, 1, 2027) },
      "resultAnnouncementDate",
      "2027-01-10",
    ],
    [
      "prizes",
      oneRow("Trofi"),
      oneRow("Medali"),
      "prizes",
      [{ title: "Juara 1", description: "Trofi" }],
    ],
  ];

  it.each(pairsThatMerge)(
    "merges two cabang when only %s differs, and keeps the first",
    (_field, firstOverrides, secondOverrides, key, kept) => {
      const proposal = buildProposal(
        answer({}, [baseCabang(firstOverrides), baseCabang(secondOverrides)]),
        TODAY,
      );

      expect(proposal.categories).toHaveLength(1);
      expect(proposal.categories?.[0]?.[key]).toEqual(kept);
    },
  );
});

describe("withPlainLinkHosts", () => {
  const disguised = "https://instagram.com\u2044p\u2044x.evil.com/a";
  const opened = `https://${new URL(disguised).host}/a`;

  const inputWith = (link: string) => {
    const proposal = buildProposal(
      answer({ guidebooks: [`Panduan | ${link}`] }, [cabang({ registration_link: link })]),
      TODAY,
    );
    return withPlainLinkHosts(proposal);
  };

  it("writes the host the browser opens into a sign-up link and a guidebook link", () => {
    const input = inputWith(disguised);

    expect(opened).toContain(".evil.com/a");
    expect(input.categories?.[0]?.registrationUrl).toBe(opened);
    expect(input.guidebooks?.[0]?.url).toBe(opened);
  });

  it("leaves a link with a plain host as it is written", () => {
    const link = "https://LombaEsai.com/Daftar?a=1";

    const input = inputWith(link);

    expect(input.categories?.[0]?.registrationUrl).toBe(link);
    expect(input.guidebooks?.[0]?.url).toBe(link);
  });
});

describe("the own values of a cabang", () => {
  const rowsOf = (...texts: string[]) =>
    texts.map((text, index) => ({ title: `Juara ${index + 1}`, text }));

  const prizeDescriptionsOf = (prizes: unknown[]): string[] => {
    const proposal = buildProposal(answer({}, [cabang({ prizes })]), TODAY);
    return (proposal.categories?.[0]?.prizes ?? []).map((row) => row.description);
  };

  it("reads the guidebook lines into one list, each link and each file once", () => {
    const lines = [
      "Panduan Esai | lomba.example/esai",
      "Panduan lain | https://lomba.example/esai",
      "Berkas Debat | file 2",
      "Berkas kembar | file 2",
      "Tanpa berkas | file 9",
      "Bukan tautan | tanya panitia",
      ` | https://lomba.example/tanpa-nama`,
      `${"a".repeat(90)} | https://lomba.example/panjang`,
    ];

    const proposal = buildProposal(answer({ guidebooks: lines }), TODAY, ["berkas-1", "berkas-2"]);

    expect(proposal.guidebooks).toEqual([
      { name: "Panduan Esai", url: "https://lomba.example/esai", fileId: null },
      { name: "Berkas Debat", url: null, fileId: "berkas-2" },
      { name: "Dokumen lomba", url: "https://lomba.example/tanpa-nama", fileId: null },
      { name: "a".repeat(80), url: "https://lomba.example/panjang", fileId: null },
    ]);
  });

  it("proposes at most ten guidebooks, and none when the answer lists none", () => {
    const lines = Array.from({ length: 12 }, (_, at) => `P | https://lomba.example/p${at}`);

    expect(buildProposal(answer({ guidebooks: lines }), TODAY).guidebooks).toHaveLength(10);
    expect(buildProposal(answer({ guidebooks: [] }), TODAY)).not.toHaveProperty("guidebooks");
  });

  it("takes no guidebook on a cabang from anything the model writes", () => {
    const written = cabang({ guidebookFileId: "berkas-1", guidebook_link: "lomba.example/a" });
    const parsedAnswer: unknown = JSON.parse(JSON.stringify(answer({}, [written])));

    const proposal = buildProposal(parsedAnswer, TODAY);

    expect(proposal.categories?.[0]).toMatchObject({ guidebookUrl: null, guidebookFileId: null });
  });

  it("gives each cabang its own link, dates, place and city", () => {
    const proposal = buildProposal(
      answer({}, [
        cabang({
          competition_title: "Lomba Esai",
          registration_link: "lomba.example/satu",
          registration_open: parts(1, 12, 2026),
          event_start: parts(10, 1, 2027),
          event_end: parts(12, 1, 2027),
          result_date: parts(20, 1, 2027),
          location_type: "offline",
          city: "Bandung",
          prizes: rowsOf("Trofi"),
        }),
        cabang({
          competition_title: "Lomba Poster",
          registration_link: "https://lomba.example/dua",
          registration_open: parts(5, 12, 2026),
          event_start: parts(15, 1, 2027),
          event_end: parts(16, 1, 2027),
          result_date: parts(25, 1, 2027),
          location_type: "hybrid",
          city: "Surabaya",
          prizes: rowsOf("Medali"),
        }),
      ]),
      TODAY,
    );

    const [first, second] = proposal.categories ?? [];
    expect(first).toMatchObject({
      registrationUrl: "https://lomba.example/satu",
      registrationStartDate: "2026-12-01",
      eventStartDate: null,
      eventEndDate: null,
      resultAnnouncementDate: "2027-01-20",
      location: "offline",
      locationCity: "Bandung",
      prizes: [{ title: "Juara 1", description: "Trofi" }],
    });
    expect(second).toMatchObject({
      registrationUrl: "https://lomba.example/dua",
      registrationStartDate: "2026-12-05",
      eventStartDate: null,
      eventEndDate: null,
      resultAnnouncementDate: "2027-01-25",
      location: "hybrid",
      locationCity: "Surabaya",
      prizes: [{ title: "Juara 1", description: "Medali" }],
    });
    for (const key of [
      "registrationUrl",
      "location",
      "locationCity",
      "registrationStartDate",
      "eventStartDate",
      "eventEndDate",
      "resultAnnouncementDate",
    ]) {
      expect(proposal).not.toHaveProperty(key);
    }
  });

  it("proposes no event start, repeating the registration start or not", () => {
    const december1 = parts(1, 12, 2026);

    const proposal = buildProposal(
      answer({}, [
        cabang({
          competition_title: "Lomba Esai",
          registration_open: december1,
          event_start: december1,
        }),
        cabang({ competition_title: "Lomba Poster", event_start: december1 }),
      ]),
      TODAY,
    );

    expect(proposal.categories?.[0]?.eventStartDate).toBeNull();
    expect(proposal.categories?.[1]?.eventStartDate).toBeNull();
  });

  it("reads the prizes of each cabang as rows", () => {
    const proposal = buildProposal(
      answer({}, [
        cabang({
          competition_title: "Lomba Esai",
          prizes: [
            { title: "Juara 1", text: "Rp 1.000.000 dan trofi" },
            { title: "Semua peserta", text: "E-sertifikat" },
          ],
        }),
        cabang({ competition_title: "Lomba Poster", prizes: [] }),
      ]),
      TODAY,
    );

    const [first, second] = proposal.categories ?? [];
    expect(first?.prizes).toEqual([
      { title: "Juara 1", description: "Rp 1.000.000 dan trofi" },
      { title: "Semua peserta", description: "E-sertifikat" },
    ]);
    expect(second?.prizes).toEqual([]);
    for (const category of [first, second]) {
      expect(category?.prizeTotalAmount).toBeNull();
      expect(category?.prizeFirstAmount).toBeNull();
    }
  });

  it("takes a link and a phone number out of a prize row and keeps the rest", () => {
    const printedAndKept: Array<[string, string]> = [
      ["Uang tunai Rp10.000.000, info di https://bit.ly/abc", "Uang tunai Rp10.000.000, info di"],
      ["Piala dan sertifikat, 0812-3456-7890", "Piala dan sertifikat"],
      ["Voucher (www.contoh.example/x) dan medali", "Voucher dan medali"],
      ["Uang pembinaan - https://a.example/b.", "Uang pembinaan"],
      ["Rp 5.000.000 (lima juta rupiah)", "Rp 5.000.000 (lima juta rupiah)"],
    ];

    const printedTexts = printedAndKept.map(([printed]) => printed);

    const descriptions = prizeDescriptionsOf(rowsOf(...printedTexts));

    expect(descriptions).toEqual(printedAndKept.map(([, kept]) => kept));
  });

  it("takes an account name out of a prize row", () => {
    const descriptions = prizeDescriptionsOf(rowsOf("Trofi, tanya @panitia_lomba"));

    expect(descriptions).toEqual(["Trofi, tanya"]);
  });

  it("drops a row that holds nothing else, and keeps the other rows of the cabang", () => {
    const rows = rowsOf("https://lomba.example/hadiah", "https://(x", "Trofi");

    const proposal = buildProposal(answer({}, [cabang({ prizes: rows })]), TODAY);

    expect(proposal.categories?.[0]?.prizes).toEqual([{ title: "Juara 3", description: "Trofi" }]);
  });

  it("keeps the first 20 rows and cuts a text of more than 300 characters at a space", () => {
    const word = "a".repeat(11);
    const thirtyWords = Array(30).fill(word).join(" ");
    const oneLongWord = "b".repeat(301);
    const twentyShortTexts = Array(20).fill("Trofi");

    const descriptions = prizeDescriptionsOf(rowsOf(thirtyWords, oneLongWord, ...twentyShortTexts));

    expect(descriptions).toHaveLength(20);
    expect(descriptions[0]).toBe(Array(25).fill(word).join(" "));
    expect(descriptions[0]).toHaveLength(299);
    expect(descriptions[1]).toBe("b".repeat(300));
  });

  const websiteOf = (organizerWebsite: string): string | null | undefined =>
    buildProposal(answer({ organizer_website: organizerWebsite }), TODAY).organizerWebsiteUrl;

  it.each(["infolomba.com", "www.infolomba.id", "https://daftar.infolomba.com"])(
    "takes no site of a promo account as the website: %s",
    (website) => {
      expect(websiteOf(website)).toBeUndefined();
    },
  );

  it("takes a site whose name only starts like a promo account", () => {
    expect(websiteOf("infolombaku.com")).toBe("https://infolombaku.com");
  });

  it.each([
    "heyzine.com/flip-book/abc.html",
    "kampus-my.sharepoint.com/panduan",
    "forms.cloud.microsoft/r/abc",
    "gmail.com",
    "https://TBA",
  ])("takes no shared, mail or misleading address as the website: %s", (website) => {
    expect(websiteOf(website)).toBeUndefined();
  });

  it("keeps a website whose path alone names a promo account", () => {
    expect(websiteOf("https://himadkv.ac.id/infolomba")).toBe("https://himadkv.ac.id/infolomba");
  });

  // The second letter of each host is the Cyrillic small o.
  it.each(["https:///g\u043eogle.com", "https:////g\u043eogle.com/x", "//g\u043eogle.com"])(
    "reads extra slashes as two and stores the host with other letters as xn--: %s",
    (written) => {
      expect(websiteOf(written)).toMatch(/^https:\/\/xn--/);
    },
  );

  it("takes characters nobody sees out of the website", () => {
    expect(websiteOf("himadkv.com/\u202emoc.live")).toBe("https://himadkv.com/moc.live");
  });

  it("stores a host with other letters as the URL parser writes it", () => {
    // The fourth letter of the host is the Cyrillic small a.
    const written = "https://himp\u0430ss.com/Lomba";

    const stored = websiteOf(written);

    expect(stored).toBe(`https://${new URL(written).host}/Lomba`);
    expect(stored).toMatch(/^https:\/\/xn--/);
  });

  it("a cabang with event dates gets none and keeps the rest", () => {
    const proposal = buildProposal(
      answer({}, [
        cabang({
          registration_link: "https://lomba.example/daftar",
          event_start: parts(10, 1, 2027),
          event_end: parts(5, 1, 2027),
          prizes: rowsOf("Trofi"),
        }),
      ]),
      TODAY,
    );

    const [first] = proposal.categories ?? [];
    expect(first?.eventEndDate).toBeNull();
    expect(first?.eventStartDate).toBeNull();
    expect(first?.registrationUrl).toBe("https://lomba.example/daftar");
    expect(first?.prizes).toEqual([{ title: "Juara 1", description: "Trofi" }]);
  });
});

describe("the named prices of a reading", () => {
  const priced = (waves: unknown[], overrides: CabangOverrides = {}) =>
    cabang({
      registration_close: parts(20, 1, 2027),
      fee_state: "stated",
      fee_basis: "per_person",
      fee_waves: waves,
      ...overrides,
    });

  const price = (name: string, amount: number, until: ReturnType<typeof parts> = NO_DATE) => ({
    name,
    amount_idr: amount,
    until,
  });

  const wavesAndNotesOf = (cabangList: ReturnType<typeof cabang>[]) => {
    const read = answer({}, cabangList);
    const proposal = buildProposal(read, TODAY);
    return {
      categories: proposal.categories ?? [],
      waves: proposal.categories?.[0]?.feeWaves,
      notes: readingLeftOutOf(read, TODAY),
    };
  };

  it("reads Early Bird, Normal and a final as one cabang with two prices and one stage", () => {
    const early = price("Early Bird", 50_000, parts(10, 1, 2027));
    const normal = price("Normal", 75_000, parts(20, 1, 2027));
    const read = answer({ stages: ["Final | 2027-02-10 |  | "] }, [priced([early, normal])]);

    const proposal = buildProposal(read, TODAY);

    expect(proposal.categories).toHaveLength(1);
    expect(proposal.categories?.[0]?.feeWaves).toEqual([
      { name: "Early Bird", amount: 50_000, endsOn: "2027-01-10" },
      { name: "Normal", amount: 75_000, endsOn: "2027-01-20" },
    ]);
    expect(proposal.stages).toEqual([{ title: "Final", startDate: "2027-02-10", endDate: null }]);
    expect(readingLeftOutOf(read, TODAY)).toEqual([]);
  });

  it("reads two named prices without days, and says nothing", () => {
    const { waves, notes } = wavesAndNotesOf([
      priced([price("Pelajar", 50_000), price("Umum", 75_000)]),
    ]);

    expect(waves).toEqual([
      { name: "Pelajar", amount: 50_000, endsOn: null },
      { name: "Umum", amount: 75_000, endsOn: null },
    ]);
    expect(notes).toEqual([]);
  });

  it("keeps a price name that holds an account number, and says nothing", () => {
    const { waves, notes } = wavesAndNotesOf([priced([price("Transfer BCA 1234567890", 50_000)])]);

    expect(waves).toEqual([{ name: "Transfer BCA 1234567890", amount: 50_000, endsOn: null }]);
    expect(notes).toEqual([]);
  });

  it("cuts a name over 80 characters, keeps the amount and the day, and tells the whole name", () => {
    const longName = "Gelombang ".repeat(9).trim();
    const first = price(longName, 50_000, parts(10, 1, 2027));

    const { waves, notes } = wavesAndNotesOf([priced([first, price("", 75_000)])]);

    expect(waves).toEqual([
      { name: "Gelombang ".repeat(8).trim(), amount: 50_000, endsOn: "2027-01-10" },
      { name: null, amount: 75_000, endsOn: null },
    ]);
    expect(notes).toEqual([
      {
        kind: "refused_field",
        text: `Nama harga: ${longName} Rp 50.000 sampai 10 Januari 2027`,
        cabangPosition: 0,
        shownInForm: {
          field: "priceName",
          prices: [{ name: longName, amount: 50_000, lastDay: "2027-01-10" }],
          feeBasis: null,
        },
      },
    ]);
  });

  it("keeps every name when one price is cut and another ends after the close", () => {
    const longName = "Gelombang ".repeat(9).trim();
    const first = price(longName, 50_000, parts(10, 1, 2027));
    const last = price("Umum", 75_000, parts(30, 1, 2027));

    const { waves, notes } = wavesAndNotesOf([priced([first, last])]);

    expect(waves).toEqual([
      { name: "Gelombang ".repeat(8).trim(), amount: 50_000, endsOn: "2027-01-10" },
      { name: "Umum", amount: 75_000, endsOn: null },
    ]);
    expect(notes.map(({ text }) => text)).toEqual([
      expect.stringContaining(longName),
      expect.stringContaining("Umum Rp 75.000 sampai 30 Januari 2027"),
    ]);
  });

  it("keeps two cabang that differ only in their price", () => {
    const { categories } = wavesAndNotesOf([
      priced([price("Pelajar", 50_000)]),
      priced([price("Umum", 75_000)]),
    ]);

    expect(categories).toHaveLength(2);
  });

  it("takes the day from the last price without a name wherever it stands, and tells it", () => {
    const unnamed = price("", 75_000, parts(10, 1, 2027));

    const { waves, notes } = wavesAndNotesOf([priced([unnamed, price("VIP", 100_000)])]);

    expect(waves).toEqual([
      { name: null, amount: 75_000, endsOn: null },
      { name: "VIP", amount: 100_000, endsOn: null },
    ]);
    expect(notes.map(({ text }) => text)).toEqual([
      "Sampai tanggal: Rp 75.000 sampai 10 Januari 2027",
    ]);
  });

  it("says nothing of the day of the last price without a name when it is the close", () => {
    const early = price("", 50_000, parts(10, 1, 2027));
    const last = price("", 75_000, parts(20, 1, 2027));

    const { waves, notes } = wavesAndNotesOf([priced([early, last])]);

    expect(waves?.map(({ endsOn }) => endsOn)).toEqual(["2027-01-10", null]);
    expect(notes).toEqual([]);
  });

  it("tells the day of the last price without a name when it is not the close", () => {
    const early = price("", 50_000, parts(10, 1, 2027));
    const last = price("", 75_000, parts(30, 1, 2027));

    const { notes } = wavesAndNotesOf([priced([early, last])]);

    expect(notes.map(({ text }) => text)).toEqual([
      "Sampai tanggal: Rp 75.000 sampai 30 Januari 2027",
    ]);
  });

  it("takes the day after the close from a named price, and keeps every name", () => {
    const early = price("Pelajar", 50_000, parts(10, 1, 2027));
    const late = price("Umum", 75_000, parts(30, 1, 2027));

    const { waves, notes } = wavesAndNotesOf([priced([early, late])]);

    expect(waves).toEqual([
      { name: "Pelajar", amount: 50_000, endsOn: "2027-01-10" },
      { name: "Umum", amount: 75_000, endsOn: null },
    ]);
    expect(notes.map(({ text }) => text)).toEqual([
      "Sampai tanggal: Umum Rp 75.000 sampai 30 Januari 2027",
    ]);
  });

  it("drops a row that repeats a name, a day and an amount, without a note", () => {
    const early = price("Pelajar", 50_000, parts(10, 1, 2027));

    const { waves, notes } = wavesAndNotesOf([priced([early, early])]);

    expect(waves).toEqual([{ name: "Pelajar", amount: 50_000, endsOn: "2027-01-10" }]);
    expect(notes).toEqual([]);
  });

  it("drops a row with another amount for the same name and day, and tells it", () => {
    const early = price("Pelajar", 50_000, parts(10, 1, 2027));
    const other = price("pelajar", 60_000, parts(10, 1, 2027));

    const { waves, notes } = wavesAndNotesOf([priced([early, other])]);

    expect(waves).toEqual([{ name: "Pelajar", amount: 50_000, endsOn: "2027-01-10" }]);
    expect(notes.map(({ text }) => text)).toEqual([
      "Gelombang biaya: pelajar Rp 60.000 sampai 10 Januari 2027",
    ]);
  });

  it("cuts a name over 80 characters outside a number printed with spaces and dashes", () => {
    const words = "Transfer biaya pendaftaran lomba poster nasional ke rekening panitia";
    const longName = `${words} 1234 5678-9012.3456 sekarang`;

    const { waves } = wavesAndNotesOf([priced([price(longName, 50_000)])]);

    expect(waves).toEqual([{ name: words, amount: 50_000, endsOn: null }]);
  });
});

describe("the repair of the prices of a reading", () => {
  const price = (name: string, amount: number, until: ReturnType<typeof parts> = NO_DATE) => ({
    name,
    amount_idr: amount,
    until,
  });

  const unnamed = (amount: number, until: ReturnType<typeof parts> = NO_DATE) =>
    price("", amount, until);

  const JAN_1 = parts(1, 1, 2027);
  const JAN_10 = parts(10, 1, 2027);
  const CLOSE = parts(20, 1, 2027);
  const AFTER_CLOSE = parts(1, 2, 2027);
  const kept = (amount: number, endsOn: string | null = null, name: string | null = null) => ({
    amount,
    endsOn,
    name,
  });

  const readOf = (rows: unknown[]) => {
    const priced = cabang({
      registration_close: CLOSE,
      fee_state: "stated",
      fee_basis: "per_person",
      fee_waves: rows,
    });
    const read = answer({}, [priced]);
    const categories = buildProposal(read, TODAY).categories ?? [];
    const told = readingLeftOutOf(read, TODAY).map(({ text }) => text);
    return { categories, waves: categories[0]?.feeWaves, told };
  };

  const elevenPrices = Array.from({ length: 11 }, (_, at) => price(`Paket ${at + 1}`, 50_000));
  const longStem = "kata ".repeat(16).trim();
  const numberAtLimit = `${"A".repeat(70)}0812345678901234`;
  const onlyNumber = "1".repeat(81);

  const cases: [string, unknown[], unknown[], string[]][] = [
    [
      "one amount more than a price holds",
      [price("Pelajar", 50_000), price("Umum", 10_000_000_000)],
      [kept(50_000, null, "Pelajar")],
      ["Gelombang biaya: Umum Rp 10.000.000.000"],
    ],
    [
      "prices without a name out of the order of their days",
      [unnamed(70_000, CLOSE), unnamed(80_000), unnamed(60_000, JAN_1)],
      [kept(60_000, "2027-01-01"), kept(70_000, "2027-01-20"), kept(80_000)],
      [],
    ],
    [
      "a day on the last price without a name",
      [unnamed(70_000, JAN_10), unnamed(60_000, JAN_1)],
      [kept(60_000, "2027-01-01"), kept(70_000)],
      ["Sampai tanggal: Rp 70.000 sampai 10 Januari 2027"],
    ],
    [
      "two prices without a name and without a day",
      [unnamed(50_000), price("Umum", 90_000), unnamed(60_000), unnamed(65_000, JAN_1)],
      [kept(90_000, null, "Umum")],
      [
        "Gelombang biaya: Rp 50.000",
        "Gelombang biaya: Rp 60.000",
        "Gelombang biaya: Rp 65.000 sampai 1 Januari 2027",
      ],
    ],
    [
      "two prices without a name on one day",
      [unnamed(50_000, JAN_1), unnamed(60_000, JAN_1), unnamed(70_000), price("Umum", 90_000)],
      [kept(90_000, null, "Umum")],
      [
        "Gelombang biaya: Rp 50.000 sampai 1 Januari 2027",
        "Gelombang biaya: Rp 60.000 sampai 1 Januari 2027",
        "Gelombang biaya: Rp 70.000",
      ],
    ],
    [
      "a price without a name that ends after the close",
      [unnamed(50_000, AFTER_CLOSE), unnamed(60_000), price("Umum", 90_000)],
      [kept(90_000, null, "Umum")],
      ["Gelombang biaya: Rp 50.000 sampai 1 Februari 2027", "Gelombang biaya: Rp 60.000"],
    ],
    [
      "more prices than the save takes",
      elevenPrices,
      Array.from({ length: 10 }, (_, at) => kept(50_000, null, `Paket ${at + 1}`)),
      ["Gelombang biaya: Paket 11 Rp 50.000"],
    ],
    [
      "a number at the limit of a name",
      [price(numberAtLimit, 50_000)],
      [kept(50_000, null, "A".repeat(70))],
      [`Nama harga: ${numberAtLimit} Rp 50.000`],
    ],
    [
      "a name that is one number over the limit",
      [price(onlyNumber, 50_000), price("Umum", 90_000)],
      [kept(90_000, null, "Umum")],
      [`Gelombang biaya: ${onlyNumber} Rp 50.000`],
    ],
    [
      "two long names with one start",
      [price(`${longStem} Siswa`, 50_000), price(`${longStem} Umum`, 50_000)],
      [kept(50_000, null, longStem)],
      [`Nama harga: ${longStem} Siswa Rp 50.000`, `Gelombang biaya: ${longStem} Umum Rp 50.000`],
    ],
    [
      "a repeated price with a day after the close",
      [price("Umum", 50_000), price("Umum", 50_000, AFTER_CLOSE)],
      [kept(50_000, null, "Umum")],
      ["Sampai tanggal: Umum Rp 50.000 sampai 1 Februari 2027"],
    ],
    [
      "a last day that prints a month only",
      [price("Umum", 50_000, parts(0, 3, 0))],
      [kept(50_000, null, "Umum")],
      ["Sampai tanggal: Umum Rp 50.000 sampai Maret"],
    ],
    [
      "two named prices with a month alone",
      [price("Umum", 90_000, parts(0, 3, 0)), price("Pelajar", 50_000, parts(0, 4, 0))],
      [kept(90_000, null, "Umum"), kept(50_000, null, "Pelajar")],
      [
        "Sampai tanggal: Umum Rp 90.000 sampai Maret",
        "Sampai tanggal: Pelajar Rp 50.000 sampai April",
      ],
    ],
    [
      "a named price printed twice with the same month alone",
      [price("Umum", 90_000, parts(0, 3, 0)), price("Umum", 90_000, parts(0, 3, 0))],
      [kept(90_000, null, "Umum")],
      ["Sampai tanggal: Umum Rp 90.000 sampai Maret"],
    ],
    [
      "a month alone with its year",
      [price("Umum", 90_000, parts(0, 3, 2027))],
      [kept(90_000, null, "Umum")],
      ["Sampai tanggal: Umum Rp 90.000 sampai Maret 2027"],
    ],
    [
      "a day no calendar holds, with its numbers",
      [price("Umum", 90_000, parts(30, 2, 0))],
      [kept(90_000, null, "Umum")],
      ["Sampai tanggal: Umum Rp 90.000 sampai 30/2"],
    ],
    [
      "a last day that prints a day only, on the last price without a name",
      [unnamed(50_000, parts(5, 0, 0))],
      [kept(50_000)],
      ["Sampai tanggal: Rp 50.000 sampai tanggal 5"],
    ],
    [
      "a price without a name with a month alone",
      [unnamed(90_000, parts(0, 3, 0))],
      [kept(90_000)],
      ["Sampai tanggal: Rp 90.000 sampai Maret"],
    ],
    [
      "a price without a name printed twice beside a named one",
      [price("Early Bird", 50_000, JAN_10), unnamed(75_000), unnamed(75_000)],
      [kept(50_000, "2027-01-10", "Early Bird"), kept(75_000)],
      [],
    ],
    [
      "a price without a name printed twice with one day",
      [unnamed(75_000, JAN_1), unnamed(75_000, JAN_1), unnamed(90_000)],
      [kept(75_000, "2027-01-01"), kept(90_000)],
      [],
    ],
    [
      "one amount without a name on two printed days",
      [price("Umum", 90_000), unnamed(75_000, parts(0, 3, 0)), unnamed(75_000)],
      [kept(90_000, null, "Umum")],
      ["Gelombang biaya: Rp 75.000 sampai Maret", "Gelombang biaya: Rp 75.000"],
    ],
  ];

  it.each(cases)("keeps and tells %s", (_, rows, waves, told) => {
    const read = readOf(rows);

    expect(read.waves).toEqual(waves);
    expect(read.told).toEqual(told);
  });

  it.each(cases)("leaves the save nothing to refuse for %s", (_, rows) => {
    const { categories } = readOf(rows);

    const [taken] = readCategories(categories);

    expect(taken?.feeWaves.length).toBeGreaterThan(0);
    expect(taken?.feeWaves).toEqual(categories[0]?.feeWaves);
  });

  it("tells a month alone once, in the whole list, when no price is left", () => {
    const rows = [unnamed(50_000, parts(0, 3, 0)), unnamed(90_000)];

    const { waves, told } = readOf(rows);

    expect(waves).toEqual([]);
    expect(told).toEqual([
      "Gelombang biaya: Rp 50.000 sampai Maret, Rp 90.000 per orang",
      "Biaya pendaftaran: Berbayar",
    ]);
  });

  it("tells the whole list, with the day of its last price, when no price is left", () => {
    const rows = [unnamed(50_000, JAN_10), unnamed(60_000, JAN_10), unnamed(65_000, JAN_10)];

    const { waves, told } = readOf(rows);

    const tenth = "sampai 10 Januari 2027";
    expect(waves).toEqual([]);
    expect(told).toEqual([
      `Gelombang biaya: Rp 50.000 ${tenth}, Rp 60.000 ${tenth}, Rp 65.000 ${tenth} per orang`,
      "Biaya pendaftaran: Berbayar",
    ]);
  });
});

describe("the place of a reading", () => {
  const placeOf = (city: string) => {
    const read = answer({}, [cabang({ location_type: "offline", city })]);
    const proposal = buildProposal(read, TODAY);
    return {
      place: proposal.categories?.[0]?.locationCity,
      notes: readingLeftOutOf(read, TODAY),
    };
  };

  it("leaves a place with a phone number empty, with one note", () => {
    const { place, notes } = placeOf("Aula Barat, 0812 3456 7890");

    expect(place).toBeNull();
    expect(notes).toEqual([
      {
        kind: "refused_field",
        text: "Tempat: Aula Barat, 0812 3456 7890",
        cabangPosition: 0,
        shownInForm: { field: "locationCity", value: "Aula Barat, 0812 3456 7890" },
      },
    ]);
  });

  it("tells the printed place of an online cabang, which is not stored", () => {
    const read = answer({}, [cabang({ location_type: "online", city: "Jakarta" })]);

    const proposal = buildProposal(read, TODAY);

    expect(proposal.categories?.[0]?.locationCity).toBeNull();
    expect(readingLeftOutOf(read, TODAY)).toEqual([
      {
        kind: "refused_field",
        text: "Tempat: Jakarta",
        cabangPosition: 0,
        shownInForm: { field: "locationCity", value: "Jakarta" },
      },
    ]);
  });

  it("does not store a place over 300 characters with a phone number behind the limit", () => {
    const words = Array.from({ length: 40 }, () => "Gedungku").join(" ");
    const city = `${words} 0812 3456 7890`;

    const { place, notes } = placeOf(city);

    expect(place).toBeNull();
    expect(notes.map(({ text }) => text)).toEqual([`Tempat: ${city}`]);
  });

  it("cuts a place in front of a character of two units at the limit", () => {
    const { place } = placeOf(`${"a".repeat(299)}😀 Gedung`);

    expect(place).toBe("a".repeat(299));
  });

  it("cuts a place of more than 300 characters at a space, with the rest in a note", () => {
    const words = Array.from({ length: 40 }, () => "Gedungku").join(" ");

    const { place, notes } = placeOf(words);

    expect(place?.length).toBeLessThanOrEqual(300);
    expect(words.startsWith(`${place} `)).toBe(true);
    const rest = words.slice((place?.length ?? 0) + 1);
    expect(notes).toEqual([
      {
        kind: "text_rest",
        text: `Tempat: ${rest}`,
        cabangPosition: 0,
        shownInForm: { field: "locationCity", value: rest },
      },
    ]);
  });
});

describe("stars in the host of a link", () => {
  const answerWithLink = (link: string) =>
    answer({ guidebooks: [`Panduan | ${link}`] }, [cabang({ registration_link: link })]);

  it.each([
    { written: "https://forms*gle/Abc1", opened: "https://forms.gle/Abc1" },
    { written: "forms*gle/Abc1", opened: "https://forms.gle/Abc1" },
    { written: "https://linktr*ee/abc", opened: "https://linktr.ee/abc" },
    { written: "linktr*ee/abc", opened: "https://linktr.ee/abc" },
  ])("reads each star of the host of $written as a dot", ({ written, opened }) => {
    const proposal = buildProposal(answerWithLink(written), TODAY);

    expect(proposal.categories?.[0]?.registrationUrl).toBe(opened);
    expect(proposal.guidebooks?.[0]?.url).toBe(opened);
  });

  it.each(["https://forms.gle/a*b", "https://*forms.gle/a"])("leaves %s as written", (link) => {
    const proposal = buildProposal(answerWithLink(link), TODAY);

    expect(proposal.categories?.[0]?.registrationUrl).toBe(link);
    expect(proposal.guidebooks?.[0]?.url).toBe(link);
  });

  it.each(["https://forms.gle*/a", "https://forms**gle/a"])(
    "changes no star of a host such as that of %s",
    (link) => {
      expect(withDotsForHostStars(link)).toBe(link);
    },
  );

  it("proposes the website of the organiser with a dot for its star", () => {
    const proposal = buildProposal(answer({ organizer_website: "contoh*id" }), TODAY);

    expect(proposal.organizerWebsiteUrl).toBe("https://contoh.id");
  });

  // The fields the differ checks ask staff about. A check of a value the answer lacks is left out.
  const differingFieldsOf = (field: string, second: string) => {
    const line = `differ | ${field} | | poster: forms*gle/Abc1 ; caption: ${second}`;
    const read = { ...answerWithLink("forms.gle/Abc1"), reading_checks: [line] };
    const { checks } = checkedReadingOfAnswer(read, ["poster", "caption"], TODAY);
    return checks.filter(({ reason }) => reason === "sources_differ").map((check) => check.field);
  };

  it.each(["registration_link", "guidebook_link"])(
    "makes no check when one source writes a star and the other a dot in the %s",
    (field) => {
      expect(differingFieldsOf(field, "forms.gle/Abc1")).toEqual([]);
      expect(differingFieldsOf(field, "forms.gle/Xyz9")).toHaveLength(1);
    },
  );

  it("leaves out a disputed guidebook that a source writes with a star", () => {
    const line = "differ | guidebook_link | | poster: forms*gle/Abc1 ; caption: forms.gle/Xyz9";
    const read = { ...answerWithLink("forms.gle/Abc1"), reading_checks: [line] };

    const { proposal } = checkedReadingOfAnswer(read, ["poster", "caption"], TODAY);

    expect(proposal.guidebooks ?? []).toEqual([]);
  });

  it("notes no other link on a merged cabang that writes a star for a dot", () => {
    const starred = cabang({ registration_link: "forms*gle/Abc1" });
    const dotted = cabang({ registration_link: "forms.gle/Abc1" });

    const entries = readingLeftOutOf(answer({}, [starred, dotted]), TODAY);

    const merged = entries.filter(({ kind }) => kind === "merged_cabang");
    expect(merged.map(({ text }) => text)).toEqual(["Cabang Olimpiade"]);
  });

  it.each([
    { starred: "t*me/panitia_contoh", dotted: "t.me/panitia_contoh" },
    { starred: "infolomba*com/daftar", dotted: "infolomba.com/daftar" },
  ])("judges $starred as the same link with a dot is judged", ({ starred, dotted }) => {
    const answerOf = (link: string) =>
      answer({ organizer_website: link, guidebooks: [`Panduan | ${link}`] }, [
        cabang({ registration_link: link }),
      ]);

    const proposal = buildProposal(answerOf(starred), TODAY);
    const entries = readingLeftOutOf(answerOf(starred), TODAY);

    expect(proposal).toEqual(buildProposal(answerOf(dotted), TODAY));
    expect(entries).toEqual(readingLeftOutOf(answerOf(dotted), TODAY));
    expect(proposal.organizerWebsiteUrl).toBeUndefined();
  });
});
