// @vitest-environment node

import { describe, expect, it } from "vitest";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import {
  pricesOverOf,
  pricesOverSince,
  ranksNotInPrizes,
} from "@/server/reposts/repost-reading-warnings";

const NOW = new Date("2027-01-02T03:00:00Z");

const cabang = (overrides: Partial<RepostCabangInput> = {}): RepostCabangInput => ({
  title: "Cabang Uji",
  registrationEnd: { date: "2027-01-20", time: null },
  submissionDeadline: null,
  audience: ["umum"],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  feeState: "stated",
  feeBasis: "per_person",
  feeWaves: [],
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: [],
  description: null,
  audienceNotStated: false,
  topicsNotStated: false,
  ...overrides,
});

const pricedUntil = (...days: Array<string | null>): RepostCabangInput =>
  cabang({ feeWaves: days.map((endsOn) => ({ amount: 50_000, endsOn })) });

describe("pricesOverSince", () => {
  it("gives the latest last day when every price has ended and registration is open", () => {
    expect(pricesOverSince(pricedUntil("2027-01-01", "2026-12-20"), NOW)).toBe("2027-01-01");
  });

  it("gives nothing for a cabang without a close", () => {
    const withoutClose = { ...pricedUntil("2027-01-01"), registrationEnd: null };

    expect(pricesOverSince(withoutClose, NOW)).toBeNull();
  });

  it("gives nothing when the last day of a price is today", () => {
    expect(pricesOverSince(pricedUntil("2026-12-20", "2027-01-02"), NOW)).toBeNull();
  });

  it("counts the days in WIB, not in UTC", () => {
    const category = pricedUntil("2027-01-01");
    const beforeMidnightWib = new Date("2027-01-01T16:30:00Z");
    const afterMidnightWib = new Date("2027-01-01T17:30:00Z");

    expect(pricesOverSince(category, beforeMidnightWib)).toBeNull();
    expect(pricesOverSince(category, afterMidnightWib)).toBe("2027-01-01");
  });

  it("gives nothing when a price has no last day", () => {
    expect(pricesOverSince(pricedUntil("2026-12-20", null), NOW)).toBeNull();
  });

  it("gives nothing when there is no price", () => {
    expect(pricesOverSince(pricedUntil(), NOW)).toBeNull();
  });

  it("gives nothing when the fee is not stated", () => {
    const free = { ...pricedUntil("2026-12-20"), feeState: "free" as const };

    expect(pricesOverSince(free, NOW)).toBeNull();
  });

  it("gives nothing when the registration close is over", () => {
    const closed = {
      ...pricedUntil("2026-12-20"),
      registrationEnd: { date: "2027-01-01", time: null },
    };

    expect(pricesOverSince(closed, NOW)).toBeNull();
  });
});

describe("pricesOverOf", () => {
  it("names no cabang when the proposal has one", () => {
    expect(pricesOverOf([pricedUntil("2027-01-01")], NOW)).toEqual([
      { cabangTitle: null, lastDay: "2027-01-01" },
    ]);
  });

  it("names the cabang when the proposal has two", () => {
    const essay = { ...pricedUntil("2027-01-01"), title: "Esai" };
    const poster = { ...pricedUntil("2027-01-10"), title: "Poster" };

    expect(pricesOverOf([essay, poster], NOW)).toEqual([
      { cabangTitle: "Esai", lastDay: "2027-01-01" },
    ]);
  });
});

const winner = { title: "Juara 1", description: "Rp 1.000.000" };

const ranksOf = (caption: string, ...prizes: Array<{ title: string; description: string }>) =>
  ranksNotInPrizes(caption, [cabang({ prizes: [winner, ...prizes] })]);

describe("ranksNotInPrizes", () => {
  it.each([
    ["Juara 1, 2, 3, Harapan 1, dan 2", "Harapan 1"],
    ["Ada juara harapan", "juara harapan"],
    ["HARAPAN III", "HARAPAN III"],
    ["Harapan II dan harapan III", "Harapan II"],
    ["harapan satu", "harapan satu"],
    ["Juara Favorit mendapat trofi", "Juara Favorit"],
  ])("gives the rank as the caption prints it: %s", (caption, rank) => {
    expect(ranksOf(caption)).toEqual([rank]);
  });

  it.each([
    "dengan harapan peserta dapat berkembang",
    "Harapan Indonesia ada pada pemuda",
    "Temukan lagu favorit kamu",
  ])("reads no rank in a sentence: %s", (caption) => {
    expect(ranksOf(caption)).toEqual([]);
  });

  it.each([
    ["𝐉𝐮𝐚𝐫𝐚 𝐅𝐚𝐯𝐨𝐫𝐢𝐭", "Juara Favorit"],
    ["𝐉𝐮𝐚𝐫𝐚 𝐇𝐚𝐫𝐚𝐩𝐚𝐧 𝟏", "Juara Harapan"],
  ])("gives a rank in decorated letters as plain text: %s", (caption, rank) => {
    expect(ranksOf(caption)).toEqual([rank]);
  });

  it.each(["Generasi Harapan 2045", "harapan satu-satunya"])(
    "reads no rank in a year or a doubled word: %s",
    (caption) => {
      expect(ranksOf(caption)).toEqual([]);
    },
  );

  it("counts Terfavorit as the Favorit group", () => {
    const named = { title: "Apresiasi", description: "untuk karya favorit" };

    expect(ranksOf("Juara Terfavorit")).toEqual(["Juara Terfavorit"]);
    expect(ranksOf("Juara Terfavorit", named)).toEqual([]);
  });

  it("gives both groups, each once", () => {
    const caption = "Juara Harapan 1, Harapan 2, Juara Favorit";

    expect(ranksOf(caption)).toEqual(["Juara Harapan", "Juara Favorit"]);
  });

  it("counts a group as named by the title or the description of any prize row", () => {
    const caption = "Harapan 1 dan Juara Favorit";
    const named = { title: "HARAPAN", description: "Sertifikat" };
    const described = { title: "Apresiasi", description: "untuk karya Favorit" };

    expect(ranksOf(caption, named, described)).toEqual([]);
  });

  it("counts a rank that a prize row of another cabang names", () => {
    const essay = cabang({ prizes: [winner] });
    const poster = cabang({ prizes: [{ title: "Harapan 1", description: "Trofi" }] });

    expect(ranksNotInPrizes("Harapan 1", [essay, poster])).toEqual([]);
  });
});
