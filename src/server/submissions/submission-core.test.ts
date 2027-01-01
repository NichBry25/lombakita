// @vitest-environment node

import { describe, expect, it } from "vitest";
import { formatWib } from "@/lib/dates/date-format";
import { DEIDENTIFIED_TEXT } from "@/server/accounts/deidentified-identity";
import {
  isSubmissionWindowOpen,
  parseSubmissionDescriptionEdit,
  toCandidateSubmission,
  parseSubmissionFileMetadata,
  submissionWindowClosedMessageOf,
  SubmissionError,
  type ValidatedFileMetadata,
} from "./submission-core";
import { SUBMISSIONS_MAX_FILE_SIZE_BYTES } from "./submission-constants";

const START = new Date("2026-06-01T00:00:00.000Z");
const END = new Date("2026-06-30T00:00:00.000Z");

describe("isSubmissionWindowOpen", () => {
  it("returns false before the window opens", () => {
    expect(
      isSubmissionWindowOpen(
        { eventStartAt: START, submissionClosesAt: END },
        new Date("2026-05-31T23:59:59.000Z"),
      ),
    ).toBe(false);
  });

  it("returns true inside the window", () => {
    expect(
      isSubmissionWindowOpen(
        { eventStartAt: START, submissionClosesAt: END },
        new Date("2026-06-15T12:00:00.000Z"),
      ),
    ).toBe(true);
  });

  it("returns false after the window closes", () => {
    expect(
      isSubmissionWindowOpen(
        { eventStartAt: START, submissionClosesAt: END },
        new Date("2026-07-01T00:00:01.000Z"),
      ),
    ).toBe(false);
  });

  it("returns false when eventStartAt is null", () => {
    expect(
      isSubmissionWindowOpen(
        { eventStartAt: null, submissionClosesAt: END },
        new Date("2026-06-15T00:00:00.000Z"),
      ),
    ).toBe(false);
  });

  it("returns false when submissionClosesAt is null", () => {
    expect(
      isSubmissionWindowOpen(
        { eventStartAt: START, submissionClosesAt: null },
        new Date("2026-06-15T00:00:00.000Z"),
      ),
    ).toBe(false);
  });

  it("is inclusive at both boundaries (now === start and now === end)", () => {
    expect(isSubmissionWindowOpen({ eventStartAt: START, submissionClosesAt: END }, START)).toBe(
      true,
    );
    expect(isSubmissionWindowOpen({ eventStartAt: START, submissionClosesAt: END }, END)).toBe(
      true,
    );
  });
});

describe("the dated sentence of a closed submission window", () => {
  const opensSentence = `Pengumpulan karya dibuka pada ${formatWib(START, "longDateTime")}.`;
  const closesSentence = `Pengumpulan karya ditutup pada ${formatWib(END, "longDateTime")}.`;

  it("says when the window opens before it opens", () => {
    const message = submissionWindowClosedMessageOf(
      { eventStartAt: START, submissionClosesAt: END },
      new Date(START.getTime() - 60_000),
      "id",
    );

    expect(message).toBe(opensSentence);
  });

  it("says nothing at the instant of the start", () => {
    const message = submissionWindowClosedMessageOf(
      { eventStartAt: START, submissionClosesAt: END },
      START,
      "id",
    );

    expect(message).toBeNull();
  });

  it("says nothing at the instant of the close", () => {
    const message = submissionWindowClosedMessageOf(
      { eventStartAt: START, submissionClosesAt: END },
      END,
      "id",
    );

    expect(message).toBeNull();
  });

  it("says when the window closed after it closed", () => {
    const message = submissionWindowClosedMessageOf(
      { eventStartAt: START, submissionClosesAt: END },
      new Date(END.getTime() + 60_000),
      "id",
    );

    expect(message).toBe(closesSentence);
  });

  it("says nothing without a start date while the close is ahead", () => {
    const message = submissionWindowClosedMessageOf(
      { eventStartAt: null, submissionClosesAt: END },
      new Date(END.getTime() - 60_000),
      "id",
    );

    expect(message).toBeNull();
  });

  it("says nothing without a close date after the start", () => {
    const message = submissionWindowClosedMessageOf(
      { eventStartAt: START, submissionClosesAt: null },
      new Date(START.getTime() + 60_000),
      "id",
    );

    expect(message).toBeNull();
  });

  it("says when the window closed with no start date", () => {
    const message = submissionWindowClosedMessageOf(
      { eventStartAt: null, submissionClosesAt: END },
      new Date(END.getTime() + 60_000),
      "id",
    );

    expect(message).toBe(closesSentence);
  });
});

describe("the dated sentence of a closed submission window in English", () => {
  const window = {
    eventStartAt: new Date("2026-11-02T10:00:00.000Z"),
    submissionClosesAt: new Date("2026-11-20T16:30:00.000Z"),
  };

  it.each([
    [
      "before it opens",
      "2026-11-01T00:00:00.000Z",
      "Submissions open on 2 November 2026 at 17:00.",
    ],
    [
      "after it closed",
      "2026-11-21T00:00:00.000Z",
      "Submissions closed on 20 November 2026 at 23:30.",
    ],
  ])("is written %s", (_case, now, sentence) => {
    expect(submissionWindowClosedMessageOf(window, new Date(now), "en")).toBe(sentence);
  });
});

describe("parseSubmissionFileMetadata", () => {
  it("accepts valid input and normalizes fields", () => {
    const result = parseSubmissionFileMetadata({
      fileKey: " submissions/comp_1/reg_1/abc ",
      fileName: " report.pdf ",
      fileSizeBytes: 1024,
      fileMimeType: " application/pdf ",
    });
    expect(result).not.toBeInstanceOf(SubmissionError);
    const meta = result as ValidatedFileMetadata;
    expect(meta.fileKey).toBe("submissions/comp_1/reg_1/abc");
    expect(meta.fileName).toBe("report.pdf");
    expect(meta.fileSizeBytes).toBe(1024);
    // A declared MIME is accepted and dropped: the stored type comes from the confirmed bytes.
    expect(meta).not.toHaveProperty("fileMimeType");
  });

  it("defaults optional fields to null when omitted", () => {
    const result = parseSubmissionFileMetadata({
      fileKey: "submissions/comp_1/reg_1/abc",
      fileName: "report.pdf",
    });
    const meta = result as ValidatedFileMetadata;
    expect(meta.fileSizeBytes).toBeNull();
  });

  it("rejects a blank fileKey with submission_invalid_file_key", () => {
    const result = parseSubmissionFileMetadata({ fileKey: "   ", fileName: "report.pdf" });
    expect(result).toBeInstanceOf(SubmissionError);
    expect((result as SubmissionError).code).toBe("submission_invalid_file_key");
  });

  it("rejects a missing fileName with submission_invalid_payload", () => {
    const result = parseSubmissionFileMetadata({ fileKey: "submissions/comp_1/reg_1/abc" });
    expect(result).toBeInstanceOf(SubmissionError);
    expect((result as SubmissionError).code).toBe("submission_invalid_payload");
  });

  it("rejects a file size over the ceiling", () => {
    const result = parseSubmissionFileMetadata({
      fileKey: "submissions/comp_1/reg_1/abc",
      fileName: "big.zip",
      fileSizeBytes: SUBMISSIONS_MAX_FILE_SIZE_BYTES + 1,
    });
    expect(result).toBeInstanceOf(SubmissionError);
    expect((result as SubmissionError).code).toBe("submission_invalid_payload");
  });

  it("trims the description and stores an empty one as null", () => {
    const base = { fileKey: "submissions/comp_1/reg_1/abc", fileName: "report.pdf" };

    const trimmed = parseSubmissionFileMetadata({
      ...base,
      description: "  Tautan video: https://example.test/v  ",
      shownDescription: null,
    }) as ValidatedFileMetadata;
    expect(trimmed.textChange).toEqual({
      description: "Tautan video: https://example.test/v",
      shownDescription: null,
    });

    const blank = parseSubmissionFileMetadata({
      ...base,
      description: "   ",
      shownDescription: "Lama",
    });
    expect((blank as ValidatedFileMetadata).textChange).toEqual({
      description: null,
      shownDescription: "Lama",
    });

    const nulled = parseSubmissionFileMetadata({
      ...base,
      description: null,
      shownDescription: "Lama",
    });
    expect((nulled as ValidatedFileMetadata).textChange).toEqual({
      description: null,
      shownDescription: "Lama",
    });
  });

  it.each([
    ["the description", { description: "a\u0000b", shownDescription: null }],
    ["the file name", { fileName: "a\u0000b.pdf" }],
  ])("refuses a NUL character in %s", (_case, field) => {
    const result = parseSubmissionFileMetadata({
      fileKey: "submissions/comp_1/reg_1/abc",
      fileName: "report.pdf",
      ...field,
    });

    expect(result).toBeInstanceOf(SubmissionError);
    expect((result as SubmissionError).code).toBe("submission_invalid_payload");
    expect((result as SubmissionError).status).toBe(400);
  });

  it("an upload without a text names none", () => {
    const result = parseSubmissionFileMetadata({
      fileKey: "submissions/comp_1/reg_1/abc",
      fileName: "report.pdf",
      shownDescription: "Lama",
    });

    expect(result).not.toBeInstanceOf(SubmissionError);
    expect(result).not.toHaveProperty("textChange");
  });

  it.each([
    ["nothing shown", {}],
    ["a shown text that is no text", { shownDescription: 1 }],
  ])("a text without what the page showed asks for a reload: %s", (_case, shown) => {
    const result = parseSubmissionFileMetadata({
      fileKey: "submissions/comp_1/reg_1/abc",
      fileName: "report.pdf",
      description: "Versi baru",
      ...shown,
    });

    expect(result).toBeInstanceOf(SubmissionError);
    expect((result as SubmissionError).code).toBe("submission_changed_since_seen");
    expect((result as SubmissionError).status).toBe(409);
  });

  it("refuses a description over 2,000 characters", () => {
    const base = { fileKey: "submissions/comp_1/reg_1/abc", fileName: "report.pdf" };

    const tooLong = parseSubmissionFileMetadata({ ...base, description: "x".repeat(2001) });
    expect(tooLong).toBeInstanceOf(SubmissionError);
    expect((tooLong as SubmissionError).code).toBe("submission_description_too_long");
    expect((tooLong as SubmissionError).status).toBe(400);
    expect((tooLong as SubmissionError).details).toEqual({ maxLength: 2000 });

    const paddedToLimit = parseSubmissionFileMetadata({
      ...base,
      description: ` ${"x".repeat(2000)} `,
      shownDescription: null,
    }) as ValidatedFileMetadata;
    expect(paddedToLimit.textChange?.description).toHaveLength(2000);

    const notAString = parseSubmissionFileMetadata({ ...base, description: 42 });
    expect(notAString).toBeInstanceOf(SubmissionError);
    expect((notAString as SubmissionError).code).toBe("submission_invalid_payload");
  });
});

describe("parseSubmissionDescriptionEdit", () => {
  const seen = {
    version: 2,
    submittedAt: "2026-11-02T10:00:00.123Z",
    shownDescription: "Versi lama",
  };
  const parsedSeen = {
    seenVersion: 2,
    seenSubmittedAt: new Date(seen.submittedAt),
    seenDescription: "Versi lama",
  };

  it("returns the description the body sets and null when it clears", () => {
    expect(parseSubmissionDescriptionEdit({ description: "Versi baru", ...seen })).toEqual({
      description: "Versi baru",
      ...parsedSeen,
    });
    expect(parseSubmissionDescriptionEdit({ description: null, ...seen })).toEqual({
      description: null,
      ...parsedSeen,
    });
  });

  it("refuses a NUL character in the description", () => {
    const result = parseSubmissionDescriptionEdit({ description: "a\u0000b", ...seen });

    expect(result).toBeInstanceOf(SubmissionError);
    expect((result as SubmissionError).code).toBe("submission_invalid_payload");
    expect((result as SubmissionError).status).toBe(400);
  });

  it("refuses a body that does not name a description", () => {
    const emptyObject = parseSubmissionDescriptionEdit({});
    expect(emptyObject).toBeInstanceOf(SubmissionError);
    expect((emptyObject as SubmissionError).code).toBe("submission_invalid_payload");

    const notAnObject = parseSubmissionDescriptionEdit("teks");
    expect(notAnObject).toBeInstanceOf(SubmissionError);
    expect((notAnObject as SubmissionError).code).toBe("submission_invalid_payload");
  });

  it("refuses a description over 2,000 characters", () => {
    const result = parseSubmissionDescriptionEdit({ description: "x".repeat(2001) });
    expect(result).toBeInstanceOf(SubmissionError);
    expect((result as SubmissionError).code).toBe("submission_description_too_long");
  });

  it.each([
    ["nothing shown", { version: 2, submittedAt: seen.submittedAt }],
    ["a shown text that is no text", { ...seen, shownDescription: 1 }],
  ])("a text without what the page showed asks for a reload: %s", (_case, pair) => {
    const result = parseSubmissionDescriptionEdit({ description: "Versi baru", ...pair });

    expect(result).toBeInstanceOf(SubmissionError);
    expect((result as SubmissionError).code).toBe("submission_changed_since_seen");
    expect((result as SubmissionError).status).toBe(409);
  });

  it.each([
    ["no version", { submittedAt: seen.submittedAt }],
    ["no date", { version: 2 }],
    ["a version of zero", { ...seen, version: 0 }],
    ["a version that is no whole number", { ...seen, version: 1.5 }],
    ["a version past the column", { ...seen, version: 2147483648 }],
    ["a version written as text", { ...seen, version: "2" }],
    ["a date that is none", { ...seen, submittedAt: "kemarin" }],
    ["a date that is no text", { ...seen, submittedAt: 1 }],
  ])("a body without the version or the date asks for a reload: %s", (_case, pair) => {
    const result = parseSubmissionDescriptionEdit({ description: "Versi baru", ...pair });

    expect(result).toBeInstanceOf(SubmissionError);
    expect((result as SubmissionError).code).toBe("submission_changed_since_seen");
    expect((result as SubmissionError).status).toBe(409);
  });

  it.each([
    "+275760-09-13T00:00:00.000Z",
    "-000001-01-01T00:00:00.000Z",
    "0000-01-01T00:00:00.000Z",
    "2027-02-30T00:00:00.000Z",
    "2027-01-01",
    "Fri, 01 Jan 2027 00:00:00 GMT",
  ])("a date in another form or with an extreme year asks for a reload: %s", (submittedAt) => {
    const result = parseSubmissionDescriptionEdit({
      description: "Versi baru",
      version: 2,
      submittedAt,
    });

    expect(result).toBeInstanceOf(SubmissionError);
    expect((result as SubmissionError).code).toBe("submission_changed_since_seen");
    expect((result as SubmissionError).status).toBe(409);
  });

  it("a date from toISOString() passes", () => {
    const submittedAt = new Date().toISOString();

    const result = parseSubmissionDescriptionEdit({
      description: "Versi baru",
      version: 2,
      submittedAt,
      shownDescription: null,
    });

    expect(result).toEqual({
      description: "Versi baru",
      seenVersion: 2,
      seenSubmittedAt: new Date(submittedAt),
      seenDescription: null,
    });
  });
});

describe("toCandidateSubmission", () => {
  it("the candidate's answer holds no key and no account", () => {
    const answer = toCandidateSubmission({
      id: "sub_1",
      registrationId: "reg_1",
      submittedById: "stud_1",
      fileKey: "submissions/comp_1/reg_1/abc",
      fileName: "report.pdf",
      fileSizeBytes: 1024,
      fileMimeType: "application/pdf",
      description: "Catatan",
      descriptionById: "stud_2",
      version: 3,
      submittedAt: new Date("2026-11-02T10:00:00.123Z"),
      updatedAt: new Date("2026-11-03T10:00:00.000Z"),
    });

    expect(Object.keys(answer).sort()).toEqual([
      "description",
      "fileErased",
      "fileName",
      "submittedAt",
      "version",
    ]);
    expect(answer.submittedAt).toBe("2026-11-02T10:00:00.123Z");
  });

  it.each([
    ["an emptied key", DEIDENTIFIED_TEXT, true],
    ["a live key", "submissions/comp_1/reg_1/abc", false],
  ])("says whether the file is erased for %s", (_case, fileKey, fileErased) => {
    const answer = toCandidateSubmission({
      id: "sub_1",
      registrationId: "reg_1",
      submittedById: "stud_1",
      fileKey,
      fileName: "report.pdf",
      fileSizeBytes: 1024,
      fileMimeType: "application/pdf",
      description: null,
      descriptionById: null,
      version: 1,
      submittedAt: new Date("2026-11-02T10:00:00.000Z"),
      updatedAt: new Date("2026-11-02T10:00:00.000Z"),
    });

    expect(answer.fileErased).toBe(fileErased);
  });
});
