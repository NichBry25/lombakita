// CSV export service for institution competition data.
//
// Three export functions: registrants, submissions, results. Each validates institution
// ownership of the competition at the service layer before querying — ownership failure
// throws ExportOwnershipError (caller maps to 404, no info leak). On success, returns a
// UTF-8 BOM-prefixed CSV string ready for streaming as text/csv.
//
// Manual CSV construction: no library dependency. Cells containing comma, double-quote,
// or newline are wrapped in double-quotes; internal double-quotes are doubled (RFC 4180).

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
import {
  entryHasRequestedDocumentSql,
  entryHasSucceededPaymentSql,
  entryHoldsDocumentRequestSql,
} from "@/server/participants/entry-status-sql";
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

// Wrap a cell value in double-quotes when it contains a comma, double-quote, or newline.
// Internal double-quotes are doubled. Null/undefined coerced to empty string.
export const escapeCell = (val: string | number | boolean | null | undefined | Date): string => {
  const str = val == null ? "" : val instanceof Date ? val.toISOString() : String(val);
  if (/[,"\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

type CsvCell = string | number | boolean | null | undefined | Date;

const buildRow = (cells: CsvCell[]): string => cells.map(escapeCell).join(",");

// The file of a competition with one cabang is the competition's own, so it names no cabang.
const buildRowWithoutOnlyCabangTitle = (
  cabang: ExportCabang | null,
  titleColumnIndex: number,
  cells: CsvCell[],
): string =>
  buildRow(cabang?.isOnlyCabang ? cells.filter((_, at) => at !== titleColumnIndex) : cells);

const REGISTRANTS_TITLE_COLUMN = 10;
const SUBMISSIONS_TITLE_COLUMN = 1;
const RESULTS_TITLE_COLUMN = 1;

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
  competitionId: string,
  db: Database = getDb(),
  cabang: ExportCabang | null = null,
): Promise<string> => {
  if (!(await ownsCompetition(institutionId, competitionId, db))) {
    throw new ExportOwnershipError();
  }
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
    .leftJoin(
      competitionSubmissions,
      eq(competitionSubmissions.registrationId, competitionRegistrations.id),
    )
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

  const header = buildRowWithoutOnlyCabangTitle(cabang, REGISTRANTS_TITLE_COLUMN, [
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
  ]);

  const dataRows = rows.map((r) => {
    const name = r.participantName ?? r.participantUsername ?? "";
    const isCaptain =
      r.registrationType === "team" && r.teamId != null ? r.studentId === r.captainId : null;
    const hasSubmission = r.submissionRegistrationId != null;

    return buildRowWithoutOnlyCabangTitle(cabang, REGISTRANTS_TITLE_COLUMN, [
      r.registrationId,
      r.registrationType,
      r.teamName ?? "",
      isCaptain == null ? "" : isCaptain ? "true" : "false",
      name,
      r.participantEmail,
      registrationStatusColumn(r),
      r.internalReviewStatus,
      hasSubmission ? "true" : "false",
      r.registeredAt,
      cabang?.title ?? "",
      paymentStatusColumn(cabang, r.entryPaid),
      documentStatusColumn(r.entryHasRequestedDocument, r.entryHoldsDocumentRequest),
    ]);
  });

  const csv = CSV_BOM + [header, ...dataRows].join("\n");
  logger.info("export.registrants", { competitionId, rowCount: dataRows.length });
  return csv;
};

// ─── Submissions export ───────────────────────────────────────────────────────
//
// Columns: registration_id, category_title, participant_name, file_name, file_size_bytes,
//          version, submitted_at

export const exportSubmissionsAsCsv = async (
  institutionId: string,
  competitionId: string,
  db: Database = getDb(),
  cabang: ExportCabang | null = null,
): Promise<string> => {
  if (!(await ownsCompetition(institutionId, competitionId, db))) {
    throw new ExportOwnershipError();
  }
  await assertInstitutionNotSuspended(institutionId, db);

  const participantUser = alias(users, "participant_user");
  const participantProfile = alias(userProfiles, "participant_profile");

  const rows = await db
    .select({
      registrationId: competitionSubmissions.registrationId,
      participantName: participantProfile.displayName,
      participantUsername: participantUser.username,
      fileName: competitionSubmissions.fileName,
      fileSizeBytes: competitionSubmissions.fileSizeBytes,
      version: competitionSubmissions.version,
      submittedAt: competitionSubmissions.submittedAt,
    })
    .from(competitionSubmissions)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionSubmissions.registrationId),
    )
    .innerJoin(participantUser, eq(participantUser.id, competitionRegistrations.studentId))
    .leftJoin(participantProfile, eq(participantProfile.userId, participantUser.id))
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ...(cabang ? [eq(competitionRegistrations.categoryId, cabang.id)] : []),
      ),
    )
    .orderBy(competitionSubmissions.submittedAt);

  const header = buildRowWithoutOnlyCabangTitle(cabang, SUBMISSIONS_TITLE_COLUMN, [
    "registration_id",
    "category_title",
    "participant_name",
    "file_name",
    "file_size_bytes",
    "version",
    "submitted_at",
  ]);

  const dataRows = rows.map((r) =>
    buildRowWithoutOnlyCabangTitle(cabang, SUBMISSIONS_TITLE_COLUMN, [
      r.registrationId,
      cabang?.title ?? "",
      r.participantName ?? r.participantUsername ?? "",
      r.fileName,
      r.fileSizeBytes ?? "",
      r.version,
      r.submittedAt,
    ]),
  );

  const csv = CSV_BOM + [header, ...dataRows].join("\n");
  logger.info("export.submissions", { competitionId, rowCount: dataRows.length });
  return csv;
};

// ─── Results export ───────────────────────────────────────────────────────────
//
// Columns: registration_id, category_title, participant_name, team_name, result_label,
//          result_notes, result_status, published_at
//
// Includes both draft and published results (status column distinguishes them).

export const exportResultsAsCsv = async (
  institutionId: string,
  competitionId: string,
  db: Database = getDb(),
  cabang: ExportCabang | null = null,
): Promise<string> => {
  if (!(await ownsCompetition(institutionId, competitionId, db))) {
    throw new ExportOwnershipError();
  }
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

  const header = buildRowWithoutOnlyCabangTitle(cabang, RESULTS_TITLE_COLUMN, [
    "registration_id",
    "category_title",
    "participant_name",
    "team_name",
    "result_label",
    "result_notes",
    "result_status",
    "published_at",
  ]);

  const dataRows = rows.map((r) =>
    buildRowWithoutOnlyCabangTitle(cabang, RESULTS_TITLE_COLUMN, [
      r.registrationId,
      cabang?.title ?? "",
      r.participantName ?? r.participantUsername ?? "",
      r.teamName ?? "",
      r.resultLabel ?? "",
      r.resultNotes ?? "",
      r.resultStatus,
      r.publishedAt ?? "",
    ]),
  );

  const csv = CSV_BOM + [header, ...dataRows].join("\n");
  logger.info("export.results", { competitionId, rowCount: dataRows.length });
  return csv;
};
