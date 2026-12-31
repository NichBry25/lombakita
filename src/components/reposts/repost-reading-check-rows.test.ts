import { describe, expect, it } from "vitest";
import { emptyCategory } from "@/components/reposts/repost-form-values";
import {
  checkNotesOf,
  checkRowsOf,
  longDateOf,
  repostCheckFieldLabelsOf,
} from "@/components/reposts/repost-reading-check-rows";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { formatRupiah } from "@/lib/finance/payment-display";
import { AI_FILL_WORDS } from "@/lib/language/words/ai-fill-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import {
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import type {
  ReadingCheck,
  ReadingCheckCandidate,
  ReadingCheckField,
  ReadingCheckReason,
} from "@/server/reposts/repost-reading-checks";

const checkOf = (
  field: ReadingCheckField,
  reason: ReadingCheckReason,
  candidates: ReadingCheckCandidate[] = [],
  suggestion: string | null = null,
): ReadingCheck => ({
  field,
  cabangIndex: null,
  cabangLabel: null,
  reason,
  candidates,
  suggestion,
});

describe("the rows of the checks of a reading", () => {
  it("labels each field as the forms do", () => {
    const labelOfField: Record<ReadingCheckField, string> = {
      competition_title: REPOST_CATEGORY_FIELD_LABELS.title,
      registration_open: REPOST_FIELD_LABELS.registrationStartDate,
      registration_close: REPOST_CATEGORY_FIELD_LABELS.registrationEnd,
      submission_deadline: REPOST_CATEGORY_FIELD_LABELS.submissionDeadline,
      event_start: REPOST_FIELD_LABELS.eventStartDate,
      event_end: REPOST_FIELD_LABELS.eventEndDate,
      result_date: REPOST_FIELD_LABELS.resultAnnouncementDate,
      location: REPOST_FIELD_LABELS.location,
      fee: REPOST_CATEGORY_FIELD_LABELS.feeState,
      prize_total: REPOST_CATEGORY_FIELD_LABELS.prizeTotalAmount,
      prize_first: REPOST_CATEGORY_FIELD_LABELS.prizeFirstAmount,
      registration_link: REPOST_FIELD_LABELS.registrationUrl,
      guidebook_link: REPOST_FIELD_LABELS.guidebookUrl,
      awarding_date: REPOST_FIELD_LABELS.awardingDate,
      stage: REPOST_FORM_WORDS.id.stages.heading,
    };

    for (const [field, label] of Object.entries(labelOfField)) {
      const [row] = checkRowsOf([checkOf(field as ReadingCheckField, "not_stated")], "id");

      expect(row?.label).toBe(label);
    }
    expect(repostCheckFieldLabelsOf("id")).toEqual({
      ...labelOfField,
      event_start: REPOST_CATEGORY_FIELD_LABELS.eventStartDate,
      event_end: REPOST_CATEGORY_FIELD_LABELS.eventEndDate,
    });
  });

  it("names the stage a check is on, one row for each stage", () => {
    const final = { ...checkOf("stage", "not_stated"), stageName: "Final" };
    const meeting = { ...checkOf("stage", "not_stated"), stageName: "Technical Meeting" };
    const heading = REPOST_FORM_WORDS.id.stages.heading;

    const rows = checkRowsOf([final, meeting], "id");

    expect(rows.map((row) => row.label)).toEqual([
      `${heading} · Final`,
      `${heading} · Technical Meeting`,
    ]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(2);
  });

  it("names each source as the developer chose", () => {
    expect(AI_FILL_WORDS.id.sources).toEqual({
      poster: "Poster",
      caption: "Keterangan",
      document: "Dokumen",
      website: "Situs",
    });
  });

  it("formats a fee with several prices and its basis", () => {
    const check = checkOf("fee", "sources_differ", [
      { source: "document", value: "150000, 175000 per tim" },
    ]);

    const [row] = checkRowsOf([check], "id");

    expect(row?.lines).toEqual([
      `Dokumen: ${formatRupiah(150000, "IDR")}, ${formatRupiah(175000, "IDR")} per tim`,
    ]);
  });

  it("shows a location value by its label", () => {
    const check = checkOf("location", "sources_differ", [{ source: "poster", value: "offline" }]);

    const [row] = checkRowsOf([check], "id");

    expect(row?.lines).toEqual([`Poster: ${getCompetitionLocationLabel("offline")}`]);
  });

  it("ends the date line after ditutup when there is no suggestion", () => {
    const check = checkOf("result_date", "date_before_close", [
      { source: null, value: "2028-02-29" },
    ]);

    const [row] = checkRowsOf([check], "id");

    expect(row?.lines).toEqual([
      `Terbaca ${longDateOf("2028-02-29", "id")}, sebelum pendaftaran ditutup.`,
    ]);
  });

  it("shows an awards date out of order with its line", () => {
    const check = checkOf("awarding_date", "awarding_out_of_order", [
      { source: null, value: "2027-02-05" },
    ]);

    expect(checkRowsOf([check], "id")).toEqual([
      {
        key: "awarding_date:all",
        label: "Penganugerahan",
        lines: [
          `Terbaca ${longDateOf("2027-02-05", "id")}, sebelum pengumuman hasil, acara selesai, acara mulai atau pendaftaran ditutup.`,
        ],
      },
    ]);
    expect(checkNotesOf([check], [emptyCategory()], "id")).toEqual({});
  });

  it("sources that differ win over a QR line under one field", () => {
    const differ = checkOf("registration_link", "sources_differ");
    const qrOnly = checkOf("registration_link", "qr_only");
    const category = emptyCategory();
    const expected = {
      [category.key]: { registrationUrl: AI_FILL_WORDS.id.checkNotes.sources_differ },
    };

    expect(checkNotesOf([differ, qrOnly], [category], "id")).toEqual(expected);
    expect(checkNotesOf([qrOnly, differ], [category], "id")).toEqual(expected);
  });
});
