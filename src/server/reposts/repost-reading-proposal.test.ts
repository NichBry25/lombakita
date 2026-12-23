// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  buildProposal,
  calendarMonthInWib,
  completeDate,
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

    expect(proposal.registrationStartDate).toBe("2026-12-03");
    expect(proposal.eventStartDate).toBe("2027-01-09");
    expect(proposal.eventEndDate).toBe("2027-01-10");
    expect(proposal.categories?.[0]?.registrationEnd).toEqual({ date: "2027-01-05", time: null });
  });

  it("reads the awards date the post states, completed against today, and none without a day", () => {
    const stated = buildProposal(answer({ awarding_date: parts(27, 2, 0) }), TODAY);
    const notStated = buildProposal(answer({ awarding_date: parts(0, 0, 0) }), TODAY);

    expect(stated.awardingDate).toBe("2027-02-27");
    expect(notStated).not.toHaveProperty("awardingDate");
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
      answer({ organizer_website: "bukan tautan", source_account: "@himpunanuji" }),
      TODAY,
    );

    expect(proposal.organizerWebsiteUrl).toBeUndefined();
    expect(proposal.sourceAccount).toBe("@himpunanuji");
    expect(proposal.title).toBe("Olimpiade Sains Contoh");
  });

  it("leaves out the field of a cabang the parse refuses and keeps the cabang", () => {
    const proposal = buildProposal(
      answer({}, [
        cabang({
          mode: "team",
          team_min: 5,
          team_max: 2,
          prize_total_idr: 1000,
          prize_first_idr: 5000,
          audience: ["mahasiswa"],
        }),
      ]),
      TODAY,
    );

    const [first] = proposal.categories ?? [];
    expect(first?.title).toBe("Cabang Olimpiade");
    expect(first?.audience).toEqual(["mahasiswa"]);
    expect(first?.prizeFirstAmount).toBeNull();
    expect(first?.prizeTotalAmount).toBe(1000);
    expect(first?.minTeamSize).toBeNull();
    expect(first?.maxTeamSize).toBe(2);
  });

  it("reads a team size or a prize of 0 as not printed, and keeps one that is printed", () => {
    const zero = buildProposal(
      answer({}, [
        cabang({ mode: "team", team_min: 0, team_max: 0, prize_total_idr: 0, prize_first_idr: 0 }),
      ]),
      TODAY,
    );
    const printed = buildProposal(
      answer({}, [
        cabang({
          mode: "team",
          team_min: 2,
          team_max: 5,
          prize_total_idr: 3_000_000,
          prize_first_idr: 1_000_000,
        }),
      ]),
      TODAY,
    );

    const [zeroFirst] = zero.categories ?? [];
    const [printedFirst] = printed.categories ?? [];
    expect(zeroFirst?.minTeamSize).toBeNull();
    expect(zeroFirst?.maxTeamSize).toBeNull();
    expect(zeroFirst?.prizeTotalAmount).toBeNull();
    expect(zeroFirst?.prizeFirstAmount).toBeNull();
    expect(printedFirst?.minTeamSize).toBe(2);
    expect(printedFirst?.maxTeamSize).toBe(5);
    expect(printedFirst?.prizeTotalAmount).toBe(3000000);
    expect(printedFirst?.prizeFirstAmount).toBe(1000000);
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
      { amount: 50000, endsOn: "2026-12-10" },
      { amount: 75000, endsOn: null },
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
      { amount: 50000, endsOn: "2026-12-10" },
      { amount: 75000, endsOn: null },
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
    ["prize total", { prize_total_idr: 3_000_000 }, { prize_total_idr: 5_000_000 }],
    ["prize first", { prize_first_idr: 1_000_000 }, { prize_first_idr: 2_000_000 }],
    ["topics", { topics: ["essay"] }, { topics: ["olympiad"] }],
    [
      "description",
      { description: "Esai untuk siswa SMA." },
      { description: "Esai untuk mahasiswa." },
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

  it("a repost proposal ignores the organiser's Instagram handle", () => {
    const withHandle = buildProposal(answer({ organizer_instagram_handle: "olimnas.id" }), TODAY);

    expect(withHandle).toEqual(buildProposal(answer(), TODAY));
    expect(Object.keys(withHandle).filter((key) => /instagram/i.test(key))).toEqual([]);
  });
});
