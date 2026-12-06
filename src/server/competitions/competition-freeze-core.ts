import {
  isCompetitionGuidelineCode,
  type CompetitionGuidelineCode,
} from "@/lib/competitions/competition-guidelines";
import { parseReportDecisionInput } from "@/server/competitions/competition-report-core";

export const COMPETITION_FREEZE_LIFTED_EVENT = "platform_ops_competition_freeze_lifted";
export const COMPETITION_CANCELLED_FOR_FRAUD_EVENT = "platform_ops_competition_cancelled_for_fraud";

export type CompetitionFreezeErrorCode =
  | "competition_not_found"
  | "competition_not_hosted"
  | "competition_not_freezable"
  | "competition_already_frozen"
  | "competition_not_frozen"
  | "freeze_lift_workspace_suspended"
  | "competition_already_cancelled"
  | "fraud_cancel_retry"
  | "report_guideline_required"
  | "report_guideline_unknown"
  | "report_ids_invalid";

export class CompetitionFreezeError extends Error {
  constructor(
    public readonly code: CompetitionFreezeErrorCode,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "CompetitionFreezeError";
  }
}

export const toCompetitionFreezeErrorResponse = (error: CompetitionFreezeError): Response => {
  return Response.json(
    { error: { code: error.code, message: error.message } },
    { status: error.status },
  );
};

const readGuidelineItem = (value: unknown): CompetitionGuidelineCode => {
  if (typeof value !== "string" || value === "") {
    throw new CompetitionFreezeError(
      "report_guideline_required",
      400,
      "A staff decision on reports names a guideline item",
    );
  }

  if (!isCompetitionGuidelineCode(value)) {
    throw new CompetitionFreezeError(
      "report_guideline_unknown",
      400,
      "The guideline item is not one of the competition guidelines",
    );
  }

  return value;
};

const isListOfReportIds = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

// A missing list still means no report. A value that is present and is not a list of ids is
// refused, so a malformed body is never read as an empty selection.
const readFreezeReportIds = (value: unknown): string[] => {
  if (value === undefined) return [];
  if (isListOfReportIds(value)) return value;

  throw new CompetitionFreezeError(
    "report_ids_invalid",
    400,
    "The report ids must be a list of report ids",
  );
};

export const parseFreezeInput = (input: {
  reportIds: unknown;
  guidelineItem: unknown;
  note: unknown;
}): { reportIds: string[]; guidelineItem: CompetitionGuidelineCode; note: string } => {
  const reportIds = readFreezeReportIds(input.reportIds);
  const guidelineItem = readGuidelineItem(input.guidelineItem);
  const { note } = parseReportDecisionInput({ reportIds, note: input.note });

  return { reportIds, guidelineItem, note };
};

export const parseLiftInput = (input: { note: unknown }): { note: string } => {
  const { note } = parseReportDecisionInput({ reportIds: [], note: input.note });

  return { note };
};

const isAfter = (moment: Date | null, now: Date): boolean => moment === null || moment > now;

// A lift needs the date check when any registration close of the competition, its own or one of
// its open cabang, fell inside the freeze, and the event start is still ahead, so the organizer
// can still move that close. Once the event has started, the close can no longer move and the
// competition returns at once.
export const liftNeedsDateCheck = (
  competition: {
    frozenAt: Date;
    registrationEndAt: Date | null;
    cabangRegistrationEndAts: (Date | null)[];
    eventStartAt: Date | null;
  },
  now: Date,
): boolean => {
  const closes = [competition.registrationEndAt, ...competition.cabangRegistrationEndAts];
  const closeFellInsideFreeze = closes.some(
    (close) => close !== null && competition.frozenAt <= close && close <= now,
  );
  if (!closeFellInsideFreeze) return false;

  return isAfter(competition.eventStartAt, now);
};
