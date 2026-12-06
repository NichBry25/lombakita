export const COMPETITION_REPORT_REASONS = [
  "penipuan",
  "informasi_palsu",
  "konten_tidak_pantas",
  "lainnya",
] as const;

export type CompetitionReportReason = (typeof COMPETITION_REPORT_REASONS)[number];

export const REPORT_NOTE_MAX_LENGTH = 1000;
export const REPORT_DECISION_NOTE_MAX_LENGTH = 1000;
export const REPORT_OVERDUE_AFTER_DAYS = 7;

export const COMPETITION_REPORTS_CLOSED_EVENT = "platform_ops_competition_reports_closed";
export const COMPETITION_FROZEN_EVENT = "platform_ops_competition_frozen";
export const COMPETITION_HOSTED_CONTACT_REMOVED_EVENT = "platform_ops_hosted_contact_removed";

export type CompetitionReportErrorCode =
  | "report_reason_invalid"
  | "report_note_required"
  | "report_note_too_long"
  | "report_competition_not_found"
  | "report_by_host"
  | "report_already_sent"
  | "report_nothing_open"
  | "report_decision_note_required";

export class CompetitionReportError extends Error {
  constructor(
    public readonly code: CompetitionReportErrorCode,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "CompetitionReportError";
  }
}

export const toCompetitionReportErrorResponse = (error: CompetitionReportError): Response => {
  return Response.json(
    { error: { code: error.code, message: error.message } },
    { status: error.status },
  );
};

const isCompetitionReportReason = (value: unknown): value is CompetitionReportReason =>
  COMPETITION_REPORT_REASONS.some((reason) => reason === value);

const trimmedTextOrNull = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

export const parseCompetitionReportInput = (input: {
  reason: unknown;
  note: unknown;
}): { reason: CompetitionReportReason; note: string | null } => {
  const { reason } = input;
  if (!isCompetitionReportReason(reason)) {
    throw new CompetitionReportError(
      "report_reason_invalid",
      400,
      "The reason must be one of penipuan, informasi_palsu, konten_tidak_pantas or lainnya",
    );
  }

  const note = trimmedTextOrNull(input.note);
  if (note !== null && note.length > REPORT_NOTE_MAX_LENGTH) {
    throw new CompetitionReportError(
      "report_note_too_long",
      400,
      "A report note is at most 1000 characters",
    );
  }

  if (reason === "lainnya" && note === null) {
    throw new CompetitionReportError(
      "report_note_required",
      400,
      "A report with the reason lainnya carries a note",
    );
  }

  return { reason, note };
};

const readReportIds = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  if (!value.every((entry) => typeof entry === "string")) return [];
  return value;
};

export const parseReportDecisionInput = (input: {
  reportIds: unknown;
  note: unknown;
}): { reportIds: string[]; note: string } => {
  const reportIds = readReportIds(input.reportIds);

  const note = trimmedTextOrNull(input.note);
  if (note === null || note.length > REPORT_DECISION_NOTE_MAX_LENGTH) {
    throw new CompetitionReportError(
      "report_decision_note_required",
      400,
      "A decision on reports carries a note of 1 to 1000 characters",
    );
  }

  return { reportIds, note };
};
