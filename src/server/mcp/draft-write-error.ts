import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/draft-write-error");

import { RecruiterTierError } from "@/server/auth/recruiter-tier";
import { CompetitionError } from "@/server/competitions/competition-core";
import { CompetitionTopicsInputError } from "@/server/competitions/competition-topics-core";
import { isNoAccessRefusal } from "@/server/mcp/managed-competition-access";
import type { toLinks } from "@/server/mcp/my-competition-answer";
import {
  competitionFrozenError,
  institutionSuspendedForDraftError,
  managedCompetitionNotFoundError,
  notADraftError,
  organizerStepMissingError,
  staffCheckPendingError,
  type ToolError,
  valueRefusedError,
  waveEndRefusedError,
} from "@/server/mcp/tool-error";

/** The pages of the competition that a refusal of a write can name. */
export type DraftPages = Pick<ReturnType<typeof toLinks>, "manage" | "edit" | "price">;

/** A refusal raised inside the transaction of a write, so that everything is rolled back. */
export class DraftWriteRefusal extends Error {
  constructor(readonly toolError: ToolError) {
    super(toolError.message);
  }
}

// The fields that a tool takes under another name than the service gives them.
const TOOL_FIELD_OF_SERVICE_FIELD: Record<string, string> = { locationCity: "city" };

const toValueError = (
  details: CompetitionError["details"],
  pages: DraftPages | null,
): ToolError => {
  const serviceFields = details?.fields ?? [];
  const fields = serviceFields.map((field) => TOOL_FIELD_OF_SERVICE_FIELD[field] ?? field);
  const reason = details?.reason;
  const isWaveRefusal = reason === "wave_end_not_before_close" || reason === "wave_end_after_close";
  if (isWaveRefusal && pages) return waveEndRefusedError(fields, reason, pages.price);
  return valueRefusedError(fields, reason);
};

const toolErrorOfCompetitionError = (
  error: CompetitionError,
  pages: DraftPages | null,
): ToolError | null => {
  if (error.code === "institution_suspended") return institutionSuspendedForDraftError();
  if (error.code === "competition_invalid_value") return toValueError(error.details, pages);
  if (!pages) return null;
  if (error.code === "competition_host_check_pending") return staffCheckPendingError(pages.manage);
  if (error.code === "competition_frozen") return competitionFrozenError(pages.manage);
  if (error.code === "competition_not_draft") return notADraftError(pages.edit);
  return null;
};

// Without pages there is no competition yet, so no refusal of one applies.
const toolErrorOf = (error: unknown, pages: DraftPages | null): ToolError | null => {
  if (error instanceof RecruiterTierError) return organizerStepMissingError();
  if (error instanceof CompetitionTopicsInputError) {
    return valueRefusedError(error.details?.fields ?? []);
  }
  if (isNoAccessRefusal(error)) return pages ? managedCompetitionNotFoundError() : null;
  if (error instanceof CompetitionError) return toolErrorOfCompetitionError(error, pages);
  return null;
};

/** The refusal that an error of a write stands for. An error of no known kind is thrown on. */
export const toDraftWriteRefusal = (
  error: unknown,
  pages: DraftPages | null,
): DraftWriteRefusal => {
  if (error instanceof DraftWriteRefusal) return error;
  const toolError = toolErrorOf(error, pages);
  if (!toolError) throw error;
  return new DraftWriteRefusal(toolError);
};
