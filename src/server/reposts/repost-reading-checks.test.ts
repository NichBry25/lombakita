// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  applyRepostReadingChecks,
  nextYearOf,
  parseReadingCheckLine,
  readCheckLines,
  valuesAgreeAfterTidying,
} from "@/server/reposts/repost-reading-checks";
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
