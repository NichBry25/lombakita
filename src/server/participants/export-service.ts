// CSV export service for institution competition data.
//
// Three export functions: registrants, submissions, results. Each validates institution
// ownership of the competition at the service layer before querying — ownership failure
// throws ExportOwnershipError (caller maps to 404, no info leak), and an actor who holds an entry
// in the competition gets a CompetitionError. On success, returns a
// UTF-8 BOM-prefixed CSV string ready for streaming as text/csv.
//
// Manual CSV construction: no library dependency. Cells containing comma, semicolon, tab,
// double-quote or line break are wrapped in double-quotes; internal double-quotes are doubled
// (RFC 4180).

import { and, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, type Database } from "@/server/db/client";
import {
  competitions,
  competitionRegistrations,
  competitionResults,
  competitionSubmissions,
  teams,
  userProfiles,
  users,
} from "@/server/db/schema";
import { logger } from "@/lib/logger";
import { REMOVED_BY_HOST_CANCELLATION_REASON } from "@/lib/finance/registration-cancellation";
import { assertInstitutionNotSuspended } from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import { assertHostHoldsNoEntry } from "@/server/participants/competition-entry-reads";
import {
  entryHasRequestedDocumentSql,
  entryHasSucceededPaymentSql,
  entryHoldsDocumentRequestSql,
  registrationStandsForEntrySql,
} from "@/server/participants/entry-status-sql";
import { currentSubmissionIdSql } from "@/server/submissions/current-submission-sql";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/participants/export-service");

// isOnlyCabang: the competition holds this one cabang, so its files carry no cabang column.
export type ExportCabang = {
  id: string;
  title: string;
  position: number;
  isPaid: boolean;
  isOnlyCabang: boolean;
};

// UTF-8 BOM for Excel compatibility.
export const CSV_BOM = "﻿";

export class ExportOwnershipError extends Error {
  constructor(message = "Competition not found or access denied") {
    super(message);
    this.name = "ExportOwnershipError";
  }
}

// Leading spaces of any kind and double quotes do not hide a start character, because a spreadsheet
// can drop them when it reads the file.
// \uFF1D, \uFF20, \uFF0B and \uFF0D are the full-width forms of = @ + and -.
const FORMULA_START = /^[\s"]*[=@+\-\t\r\uFF1D\uFF20\uFF0B\uFF0D]/;
// A value that is one signed number or phone number, on one line with no tab or semicolon, stays as
// typed.
const NUMBER_OR_PHONE_ONLY = /^[0-9 .,()+-]*$/;
// A spreadsheet can split a value at any of these breaks, so each piece can become its own cell.
const PIECE_BETWEEN_CELL_BREAKS = /[^;\t\r\n]+/g;

// A spreadsheet runs a formula from a typed value; a leading apostrophe makes it read as text.
const markFormulaAsText = (text: string): string => (FORMULA_START.test(text) ? `'${text}` : text);

const markFormulasInPiecesAndWholeAsText = (value: string): string => {
  // The exemption is for the whole value only: a reader can join the rest of the row to a piece
  // that follows a break, so a number there is not safe on its own.
  if (NUMBER_OR_PHONE_ONLY.test(value)) return value;
  const valueWithPiecesMarked = value.replace(PIECE_BETWEEN_CELL_BREAKS, markFormulaAsText);
  return markFormulaAsText(valueWithPiecesMarked);
};

// A reader that splits at one of these breaks takes a quote right after it as the start of a quoted
// cell. When a value ends in a break, with or without double quotes after it, the closing quote does
// not end that cell, and it runs over the rows below. A space after the value prevents that.
const ENDS_IN_A_CELL_BREAK = /[;\t\r\n]"*$/;

// Wrap a cell value in double-quotes when it contains a comma, semicolon, tab, double-quote or
// line break. Internal double-quotes are doubled. Null/undefined coerced to empty string.
export const escapeCell = (val: string | number | boolean | null | undefined | Date): string => {
  const plain = val == null ? "" : val instanceof Date ? val.toISOString() : String(val);
  const markedText = typeof val === "string" ? markFormulasInPiecesAndWholeAsText(plain) : plain;
  const cellText = ENDS_IN_A_CELL_BREAK.test(markedText) ? `${markedText} ` : markedText;
  if (/[,;\t"\n\r]/.test(cellText)) {
    return `"${cellText.replace(/"/g, '""')}"`;
  }
  return cellText;
};

type CsvCell = string | number | boolean | null | undefined | Date;

const buildRow = (cells: CsvCell[]): string => cells.map(escapeCell).join(",");

const CABANG_TITLE_HEADER = "category_title";

// The header line and one line per row. Each row holds a value for every header, so no value can
// drift from its column. The file of a competition with one cabang is the competition's own, so it
// names no cabang and loses the column by its header.
const buildCsvLines = <Header extends string>(
  cabang: ExportCabang | null,
  headers: readonly Header[],
  rows: Record<Header, CsvCell>[],
): string[] => {
  const shownHeaders = cabang?.isOnlyCabang
    ? headers.filter((header) => header !== CABANG_TITLE_HEADER)
    : headers;
  const dataLines = rows.map((row) => buildRow(shownHeaders.map((header) => row[header])));
  return [buildRow([...shownHeaders]), ...dataLines];
};

export const ownsCompetition = async (
  institutionId: string,
  competitionId: string,
  db: Database,
): Promise<boolean> => {
  const [row] = await db
    .select({ id: competitions.id })
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), eq(competitions.institutionId, institutionId)))
    .limit(1);
  return Boolean(row);
};

const assertExporterHoldsNoEntry = (
  db: Database,
  actorUserId: string,
  competitionId: string,
): Promise<void> =>
  assertHostHoldsNoEntry(
    db,
    actorUserId,
    competitionId,
    (code, message) => new CompetitionError(code, 403, message),
  );

// A row the host removed reads "Dihapus", apart from a row that was cancelled.
const REMOVED_STATUS_CELL = "Dihapus";

const registrationStatusColumn = (row: {
  registrationStatus: string;
  cancellationReason: string | null;
}): string =>
  row.registrationStatus === "cancelled" &&
  row.cancellationReason === REMOVED_BY_HOST_CANCELLATION_REASON
    ? REMOVED_STATUS_CELL
    : row.registrationStatus;

// ─── Registrants export ──────────────────────────────────────────────────────
//
// Columns: registration_id, registration_type, team_name, is_captain,
//          participant_name, participant_email, registration_status,
//          internal_review_status, has_submission, registered_at,
//          category_title, payment_status, document_status
//
// One row per person: a person who registered again shows once, with the registration that is not
// cancelled, else the latest. Each team member gets their own row. The three last columns are
// labels of states the file already reads, so they add no personal data. internal_notes is
// intentionally excluded.

const REGISTRANTS_HEADERS = [
  "registration_id",
  "registration_type",
  "team_name",
  "is_captain",
  "participant_name",
  "participant_email",
  "registration_status",
  "internal_review_status",
  "has_submission",
  "registered_at",
  "category_title",
  "payment_status",
  "document_status",
] as const;

type RegistrantsHeader = (typeof REGISTRANTS_HEADERS)[number];

const PAYMENT_STATUS_NOT_REQUIRED = "not_required";

const paymentStatusColumn = (cabang: ExportCabang | null, entryPaid: boolean): string => {
  if (!cabang?.isPaid) return PAYMENT_STATUS_NOT_REQUIRED;
  return entryPaid ? "paid" : "unpaid";
};

const documentStatusColumn = (entryHasRequested: boolean, entryHoldsRequest: boolean): string => {
  if (entryHasRequested) return "missing";
  return entryHoldsRequest ? "complete" : "none";
};

export const exportRegistrantsAsCsv = async (
  institutionId: string,
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  cabang: ExportCabang | null = null,
): Promise<string> => {
  if (!(await ownsCompetition(institutionId, competitionId, db))) {
    throw new ExportOwnershipError();
  }
  await assertExporterHoldsNoEntry(db, actorUserId, competitionId);
  await assertInstitutionNotSuspended(institutionId, db);

  const participantUser = alias(users, "participant_user");
  const participantProfile = alias(userProfiles, "participant_profile");

  const distinctRows = await db
    .selectDistinctOn([competitionRegistrations.studentId], {
      registrationId: competitionRegistrations.id,
      registrationType: competitionRegistrations.registrationType,
      teamId: competitionRegistrations.teamId,
      studentId: competitionRegistrations.studentId,
      registrationStatus: competitionRegistrations.status,
      cancellationReason: competitionRegistrations.cancellationReason,
      internalReviewStatus: competitionRegistrations.internalReviewStatus,
      registeredAt: competitionRegistrations.registeredAt,
      teamName: teams.name,
      captainId: teams.captainId,
      participantName: participantProfile.displayName,
      participantUsername: participantUser.username,
      participantEmail: participantUser.email,
      submissionRegistrationId: competitionSubmissions.registrationId,
      entryPaid: entryHasSucceededPaymentSql(),
      entryHasRequestedDocument: entryHasRequestedDocumentSql(),
      entryHoldsDocumentRequest: entryHoldsDocumentRequestSql(),
    })
    .from(competitionRegistrations)
    .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId))
    .innerJoin(participantUser, eq(participantUser.id, competitionRegistrations.studentId))
    .leftJoin(participantProfile, eq(participantProfile.userId, participantUser.id))
    .leftJoin(competitionSubmissions, eq(competitionSubmissions.id, currentSubmissionIdSql()))
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ...(cabang ? [eq(competitionRegistrations.categoryId, cabang.id)] : []),
      ),
    )
    .orderBy(
      competitionRegistrations.studentId,
      sql`(${competitionRegistrations.status} = 'cancelled')`,
      desc(competitionRegistrations.registeredAt),
      desc(competitionRegistrations.id),
    );

  const rows = [...distinctRows].sort(
    (a, b) => new Date(a.registeredAt).getTime() - new Date(b.registeredAt).getTime(),
  );

  const dataRows = rows.map((r): Record<RegistrantsHeader, CsvCell> => {
    const name = r.participantName ?? r.participantUsername ?? "";
    const isCaptain =
      r.registrationType === "team" && r.teamId != null ? r.studentId === r.captainId : null;
    const hasSubmission = r.submissionRegistrationId != null;

    return {
      registration_id: r.registrationId,
      registration_type: r.registrationType,
      team_name: r.teamName ?? "",
      is_captain: isCaptain == null ? "" : isCaptain ? "true" : "false",
      participant_name: name,
      participant_email: r.participantEmail,
      registration_status: registrationStatusColumn(r),
      internal_review_status: r.internalReviewStatus,
      has_submission: hasSubmission ? "true" : "false",
      registered_at: r.registeredAt,
      category_title: cabang?.title ?? "",
      payment_status: paymentStatusColumn(cabang, r.entryPaid),
      document_status: documentStatusColumn(
        r.entryHasRequestedDocument,
        r.entryHoldsDocumentRequest,
      ),
    };
  });

  const csv = CSV_BOM + buildCsvLines(cabang, REGISTRANTS_HEADERS, dataRows).join("\n");
  logger.info("export.registrants", { competitionId, rowCount: dataRows.length });
  return csv;
};

// ─── Submissions export ───────────────────────────────────────────────────────
//
// Columns: registration_id, category_title, participant_name, file_name, file_size_bytes,
//          version, submitted_at
//
// One line per listed entry with a current submission. A team's line carries the captain's
// registration and name, whoever sent the file.

const SUBMISSIONS_HEADERS = [
  "registration_id",
  "category_title",
  "participant_name",
  "file_name",
  "file_size_bytes",
  "version",
  "submitted_at",
] as const;

type SubmissionsHeader = (typeof SUBMISSIONS_HEADERS)[number];

export const exportSubmissionsAsCsv = async (
  institutionId: string,
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  cabang: ExportCabang | null = null,
): Promise<string> => {
  if (!(await ownsCompetition(institutionId, competitionId, db))) {
    throw new ExportOwnershipError();
  }
  await assertExporterHoldsNoEntry(db, actorUserId, competitionId);
  await assertInstitutionNotSuspended(institutionId, db);

  const participantUser = alias(users, "participant_user");
  const participantProfile = alias(userProfiles, "participant_profile");

  const rows = await db
    .select({
      registrationId: competitionRegistrations.id,
      participantName: participantProfile.displayName,
      participantUsername: participantUser.username,
      fileName: competitionSubmissions.fileName,
      fileSizeBytes: competitionSubmissions.fileSizeBytes,
      version: competitionSubmissions.version,
      submittedAt: competitionSubmissions.submittedAt,
    })
    .from(competitionRegistrations)
    .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId))
    .innerJoin(competitionSubmissions, eq(competitionSubmissions.id, currentSubmissionIdSql()))
    .innerJoin(participantUser, eq(participantUser.id, competitionRegistrations.studentId))
    .leftJoin(participantProfile, eq(participantProfile.userId, participantUser.id))
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        registrationStandsForEntrySql(),
        ...(cabang ? [eq(competitionRegistrations.categoryId, cabang.id)] : []),
      ),
    )
    .orderBy(competitionSubmissions.submittedAt, competitionRegistrations.id);

  const dataRows = rows.map(
    (r): Record<SubmissionsHeader, CsvCell> => ({
      registration_id: r.registrationId,
      category_title: cabang?.title ?? "",
      participant_name: r.participantName ?? r.participantUsername ?? "",
      file_name: r.fileName,
      file_size_bytes: r.fileSizeBytes ?? "",
      version: r.version,
      submitted_at: r.submittedAt,
    }),
  );

  const csv = CSV_BOM + buildCsvLines(cabang, SUBMISSIONS_HEADERS, dataRows).join("\n");
  logger.info("export.submissions", { competitionId, rowCount: dataRows.length });
  return csv;
};

// ─── Results export ───────────────────────────────────────────────────────────
//
// Columns: registration_id, category_title, participant_name, team_name, result_label,
//          result_notes, result_status, published_at
//
// Includes both draft and published results (status column distinguishes them).

const RESULTS_HEADERS = [
  "registration_id",
  "category_title",
  "participant_name",
  "team_name",
  "result_label",
  "result_notes",
  "result_status",
  "published_at",
] as const;

type ResultsHeader = (typeof RESULTS_HEADERS)[number];

export const exportResultsAsCsv = async (
  institutionId: string,
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  cabang: ExportCabang | null = null,
): Promise<string> => {
  if (!(await ownsCompetition(institutionId, competitionId, db))) {
    throw new ExportOwnershipError();
  }
  await assertExporterHoldsNoEntry(db, actorUserId, competitionId);
  await assertInstitutionNotSuspended(institutionId, db);

  const participantUser = alias(users, "participant_user");
  const participantProfile = alias(userProfiles, "participant_profile");

  const rows = await db
    .select({
      registrationId: competitionResults.registrationId,
      participantName: participantProfile.displayName,
      participantUsername: participantUser.username,
      teamName: teams.name,
      resultLabel: competitionResults.resultLabel,
      resultNotes: competitionResults.resultNotes,
      resultStatus: competitionResults.resultStatus,
      publishedAt: competitionResults.publishedAt,
    })
    .from(competitionResults)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionResults.registrationId),
    )
    .innerJoin(participantUser, eq(participantUser.id, competitionRegistrations.studentId))
    .leftJoin(participantProfile, eq(participantProfile.userId, participantUser.id))
    .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId))
    .where(
      and(
        eq(competitionResults.competitionId, competitionId),
        ...(cabang ? [eq(competitionRegistrations.categoryId, cabang.id)] : []),
      ),
    )
    .orderBy(competitionResults.publishedAt);

  const dataRows = rows.map(
    (r): Record<ResultsHeader, CsvCell> => ({
      registration_id: r.registrationId,
      category_title: cabang?.title ?? "",
      participant_name: r.participantName ?? r.participantUsername ?? "",
      team_name: r.teamName ?? "",
      result_label: r.resultLabel ?? "",
      result_notes: r.resultNotes ?? "",
      result_status: r.resultStatus,
      published_at: r.publishedAt ?? "",
    }),
  );

  const csv = CSV_BOM + buildCsvLines(cabang, RESULTS_HEADERS, dataRows).join("\n");
  logger.info("export.results", { competitionId, rowCount: dataRows.length });
  return csv;
};
