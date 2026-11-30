import { NextResponse } from "next/server";
import {
  MAX_REQUEST_INSTRUCTIONS_LENGTH,
  MAX_REQUEST_TITLE_LENGTH,
} from "@/server/registration-documents/registration-document-core";

// Validation for the list of documents a host needs from participants. A save is a FULL
// replacement of the list in array order; a row that already exists carries its id.

export const MAX_REQUIRED_DOCUMENTS = 10;

export const COMPETITION_DOCUMENT_SCOPES = ["each_member", "once_per_team"] as const;
export type CompetitionDocumentScopeValue = (typeof COMPETITION_DOCUMENT_SCOPES)[number];

export type RequiredDocumentInput = {
  id: string | null;
  title: string;
  note: string | null;
  scope: CompetitionDocumentScopeValue;
};

type CompetitionRequiredDocumentsErrorCode =
  | "competition_documents_invalid_payload"
  | "competition_documents_invalid_value"
  | "competition_document_not_found"
  | "competition_document_locked"
  | "competition_document_list_closed"
  | "competition_document_add_closed_until_start";

export class CompetitionRequiredDocumentsError extends Error {
  constructor(
    public readonly code: CompetitionRequiredDocumentsErrorCode,
    message: string,
    public readonly details?: { fields?: string[] },
    public readonly httpStatus: 400 | 404 | 409 | 422 = 422,
  ) {
    super(message);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const invalidValue = (field: string, message: string): never => {
  throw new CompetitionRequiredDocumentsError("competition_documents_invalid_value", message, {
    fields: [field],
  });
};

const parseTitle = (value: unknown): string => {
  if (typeof value !== "string") return invalidValue("title", "title must be a string");
  const trimmed = value.trim();
  if (trimmed.length === 0) return invalidValue("title", "title is required");
  if (trimmed.length > MAX_REQUEST_TITLE_LENGTH) {
    return invalidValue("title", `title must be ${MAX_REQUEST_TITLE_LENGTH} characters or fewer`);
  }
  return trimmed;
};

const parseNote = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return invalidValue("note", "note must be a string or null");
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > MAX_REQUEST_INSTRUCTIONS_LENGTH) {
    return invalidValue(
      "note",
      `note must be ${MAX_REQUEST_INSTRUCTIONS_LENGTH} characters or fewer`,
    );
  }
  return trimmed;
};

const parseScope = (value: unknown): CompetitionDocumentScopeValue => {
  const scope = COMPETITION_DOCUMENT_SCOPES.find((candidate) => candidate === value);
  if (scope === undefined)
    return invalidValue("scope", "scope must be each_member or once_per_team");
  return scope;
};

const parseId = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || value.trim().length === 0) {
    return invalidValue("id", "id must be a non-empty string when present");
  }
  return value;
};

const assertTitlesAreUnique = (rows: RequiredDocumentInput[]): void => {
  const seen = new Set<string>();
  for (const row of rows) {
    const key = row.title.toLowerCase();
    if (seen.has(key)) {
      invalidValue("title", "Two documents cannot have the same title");
    }
    seen.add(key);
  }
};

const assertIdsAreUnique = (rows: RequiredDocumentInput[]): void => {
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.id === null) continue;
    if (seen.has(row.id)) invalidValue("id", "A document id can appear only once");
    seen.add(row.id);
  }
};

export const parseCompetitionRequiredDocumentsInput = (
  payload: unknown,
): RequiredDocumentInput[] => {
  if (!isRecord(payload) || !Array.isArray(payload.documents)) {
    throw new CompetitionRequiredDocumentsError(
      "competition_documents_invalid_payload",
      "Payload must be an object with a documents array",
      undefined,
      400,
    );
  }
  const rawDocuments: unknown[] = payload.documents;
  if (rawDocuments.length > MAX_REQUIRED_DOCUMENTS) {
    return invalidValue(
      "documents",
      `A competition may list at most ${MAX_REQUIRED_DOCUMENTS} documents`,
    );
  }

  const rows = rawDocuments.map((raw): RequiredDocumentInput => {
    if (!isRecord(raw)) return invalidValue("documents", "each document must be an object");
    return {
      id: parseId(raw.id),
      title: parseTitle(raw.title),
      note: parseNote(raw.note),
      scope: parseScope(raw.scope),
    };
  });
  assertTitlesAreUnique(rows);
  assertIdsAreUnique(rows);
  return rows;
};

export const toCompetitionRequiredDocumentsErrorResponse = (
  error: CompetitionRequiredDocumentsError,
): NextResponse =>
  NextResponse.json(
    { error: { code: error.code, message: error.message, details: error.details ?? {} } },
    { status: error.httpStatus },
  );
