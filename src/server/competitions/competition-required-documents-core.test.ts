// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  CompetitionRequiredDocumentsError,
  MAX_REQUIRED_DOCUMENTS,
  parseCompetitionRequiredDocumentsInput,
} from "./competition-required-documents-core";

const row = (overrides: Record<string, unknown> = {}) => ({
  title: "Kartu pelajar",
  note: null,
  scope: "each_member",
  ...overrides,
});

const catchError = (payload: unknown): CompetitionRequiredDocumentsError => {
  try {
    parseCompetitionRequiredDocumentsInput(payload);
  } catch (error) {
    if (error instanceof CompetitionRequiredDocumentsError) return error;
    throw error;
  }
  throw new Error("expected CompetitionRequiredDocumentsError to be thrown");
};

describe("parseCompetitionRequiredDocumentsInput", () => {
  it("returns rows in array order with the id, the trimmed title and a null note when blank", () => {
    const parsed = parseCompetitionRequiredDocumentsInput({
      documents: [
        row({ id: "doc_1", title: "  Kartu pelajar  ", note: "   " }),
        row({ title: "Surat tugas", note: "Cap sekolah", scope: "once_per_team" }),
      ],
    });

    expect(parsed).toEqual([
      { id: "doc_1", title: "Kartu pelajar", note: null, scope: "each_member" },
      { id: null, title: "Surat tugas", note: "Cap sekolah", scope: "once_per_team" },
    ]);
  });

  it("accepts an empty list, which asks nothing", () => {
    expect(parseCompetitionRequiredDocumentsInput({ documents: [] })).toEqual([]);
  });

  it("refuses a payload that is not an object with a documents array", () => {
    const error = catchError({ documents: "x" });

    expect(error.code).toBe("competition_documents_invalid_payload");
    expect(error.httpStatus).toBe(400);
  });

  it("refuses 11 rows", () => {
    const documents = Array.from({ length: MAX_REQUIRED_DOCUMENTS + 1 }, (_, index) =>
      row({ title: `Dokumen ${index}` }),
    );

    const error = catchError({ documents });

    expect(error.code).toBe("competition_documents_invalid_value");
    expect(error.details).toEqual({ fields: ["documents"] });
  });

  it("refuses an empty title", () => {
    const error = catchError({ documents: [row({ title: "   " })] });

    expect(error.code).toBe("competition_documents_invalid_value");
    expect(error.details).toEqual({ fields: ["title"] });
  });

  it("refuses a title over 160 characters", () => {
    const error = catchError({ documents: [row({ title: "a".repeat(161) })] });

    expect(error.code).toBe("competition_documents_invalid_value");
    expect(error.details).toEqual({ fields: ["title"] });
  });

  it("refuses a note over 2000 characters", () => {
    const error = catchError({ documents: [row({ note: "a".repeat(2001) })] });

    expect(error.code).toBe("competition_documents_invalid_value");
    expect(error.details).toEqual({ fields: ["note"] });
  });

  it("refuses two titles that differ only in case", () => {
    const error = catchError({
      documents: [row({ title: "Kartu Pelajar" }), row({ title: "kartu pelajar" })],
    });

    expect(error.code).toBe("competition_documents_invalid_value");
    expect(error.details).toEqual({ fields: ["title"] });
  });

  it("refuses an unknown scope", () => {
    const error = catchError({ documents: [row({ scope: "per_school" })] });

    expect(error.code).toBe("competition_documents_invalid_value");
    expect(error.details).toEqual({ fields: ["scope"] });
  });

  it("refuses the same id twice", () => {
    const error = catchError({
      documents: [row({ id: "doc_1" }), row({ id: "doc_1", title: "Surat tugas" })],
    });

    expect(error.code).toBe("competition_documents_invalid_value");
    expect(error.details).toEqual({ fields: ["id"] });
  });
});
