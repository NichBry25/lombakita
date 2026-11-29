// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  CompetitionReportError,
  parseCompetitionReportInput,
  parseReportDecisionInput,
} from "./competition-report-core";

const refusalOf = (read: () => unknown): unknown => {
  try {
    read();
  } catch (error) {
    return error;
  }
  return null;
};

describe("parseCompetitionReportInput", () => {
  it("parses the four reasons and refuses the rest", () => {
    const missingNote = refusalOf(() =>
      parseCompetitionReportInput({ reason: "lainnya", note: undefined }),
    );
    expect(missingNote).toBeInstanceOf(CompetitionReportError);
    expect(missingNote).toMatchObject({ code: "report_note_required", status: 400 });

    const blankNote = refusalOf(() =>
      parseCompetitionReportInput({ reason: "lainnya", note: "   " }),
    );
    expect(blankNote).toBeInstanceOf(CompetitionReportError);
    expect(blankNote).toMatchObject({ code: "report_note_required", status: 400 });

    const longNote = refusalOf(() =>
      parseCompetitionReportInput({ reason: "penipuan", note: "a".repeat(1001) }),
    );
    expect(longNote).toBeInstanceOf(CompetitionReportError);
    expect(longNote).toMatchObject({ code: "report_note_too_long", status: 400 });

    const unknownReason = refusalOf(() =>
      parseCompetitionReportInput({ reason: "spam", note: undefined }),
    );
    expect(unknownReason).toBeInstanceOf(CompetitionReportError);
    expect(unknownReason).toMatchObject({ code: "report_reason_invalid", status: 400 });

    expect(parseCompetitionReportInput({ reason: "informasi_palsu", note: undefined })).toEqual({
      reason: "informasi_palsu",
      note: null,
    });

    expect(
      parseCompetitionReportInput({ reason: "penipuan", note: "  Panitia minta transfer  " }),
    ).toEqual({ reason: "penipuan", note: "Panitia minta transfer" });

    const wholeNote = "b".repeat(1000);
    expect(parseCompetitionReportInput({ reason: "penipuan", note: wholeNote }).note).toBe(
      wholeNote,
    );
  });
});

describe("parseReportDecisionInput", () => {
  it("a decision needs a note and reads report ids as a list", () => {
    const emptyNote = refusalOf(() => parseReportDecisionInput({ reportIds: ["r1"], note: "" }));
    expect(emptyNote).toBeInstanceOf(CompetitionReportError);
    expect(emptyNote).toMatchObject({ code: "report_decision_note_required", status: 400 });

    const longNote = refusalOf(() =>
      parseReportDecisionInput({ reportIds: ["r1"], note: "c".repeat(1001) }),
    );
    expect(longNote).toBeInstanceOf(CompetitionReportError);
    expect(longNote).toMatchObject({ code: "report_decision_note_required", status: 400 });

    expect(parseReportDecisionInput({ reportIds: "r1", note: "Tidak ada pelanggaran." })).toEqual({
      reportIds: [],
      note: "Tidak ada pelanggaran.",
    });

    expect(
      parseReportDecisionInput({ reportIds: ["r1", "r2"], note: " Tidak ada pelanggaran. " }),
    ).toEqual({ reportIds: ["r1", "r2"], note: "Tidak ada pelanggaran." });
  });
});
