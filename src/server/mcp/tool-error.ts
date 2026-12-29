import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/tool-error");

import type { z } from "zod";
import { absoluteSiteUrl } from "@/config/site-url";

export type ToolErrorCode =
  | "rate_limited"
  | "unknown_tool"
  | "tool_disabled"
  | "invalid_input"
  | "competition_not_found"
  | "no_institution"
  | "cabang_required"
  | "host_holds_entry"
  | "institution_suspended"
  | "temporarily_unavailable";

export type ToolError = {
  code: ToolErrorCode;
  message: string;
  retryable: boolean;
  nextStep: string;
};

export const rateLimitedError = (retryAfterSeconds: number): ToolError => ({
  code: "rate_limited",
  message: "Too many requests right now.",
  retryable: true,
  nextStep: `Wait ${retryAfterSeconds} seconds, then try again.`,
});

export const unknownToolError = (): ToolError => ({
  code: "unknown_tool",
  message: "This tool does not exist.",
  retryable: false,
  nextStep: "List the tools and use one of them.",
});

export const toolDisabledError = (): ToolError => ({
  code: "tool_disabled",
  message: "This tool is switched off for now.",
  retryable: false,
  nextStep: `Send the person to ${absoluteSiteUrl("/competitions")}.`,
});

// A sentence holds only words of our own schema, never the name or the value that was sent.
const describeIssue = (
  issue: z.core.$ZodIssue,
  inputJsonSchema: z.core.JSONSchema.BaseSchema,
): string => {
  if (issue.code === "custom") return issue.message;

  const { properties = {} } = inputJsonSchema;
  const field = String(issue.path[0] ?? "");
  if (!Object.hasOwn(properties, field)) {
    return `Only these fields are allowed: ${Object.keys(properties).join(", ")}.`;
  }
  return `${field} must match ${JSON.stringify(properties[field])}.`;
};

export const invalidInputError = (
  inputJsonSchema: z.core.JSONSchema.BaseSchema,
  inputError: z.ZodError,
): ToolError => {
  const sentences = inputError.issues.map((issue) => describeIssue(issue, inputJsonSchema));
  return {
    code: "invalid_input",
    message: "The input is not valid.",
    retryable: false,
    nextStep: [...new Set(sentences)].join(" "),
  };
};

export const competitionNotFoundError = (): ToolError => ({
  code: "competition_not_found",
  message: "No public competition is at this address.",
  retryable: false,
  nextStep: "Search again and use the institutionSlug and slug of a result.",
});

export const managedCompetitionNotFoundError = (): ToolError => ({
  code: "competition_not_found",
  message: "This account manages no competition with this id.",
  retryable: false,
  nextStep: "Call list_my_competitions and use a competitionId of its result.",
});

export const noInstitutionError = (): ToolError => ({
  code: "no_institution",
  message: "This account is not an active owner or staff member of any institution.",
  retryable: false,
  nextStep:
    "Only an owner or staff member of an institution can use this tool. The organizer pages are " +
    `at ${absoluteSiteUrl("/recruiter-dashboard")}.`,
});

const chooseCabangStep = (cabangIds: readonly string[]): string =>
  `Send cabangId as one of these: ${cabangIds.join(", ")}. read_my_competition says what each ` +
  "cabang is.";

export const cabangRequiredError = (cabangIds: readonly string[]): ToolError => ({
  code: "cabang_required",
  message: "This competition has more than one cabang.",
  retryable: false,
  nextStep: chooseCabangStep(cabangIds),
});

/** A cabangId that names no cabang of the competition. */
export const unknownCabangError = (cabangIds: readonly string[]): ToolError => ({
  code: "invalid_input",
  message: "The input is not valid.",
  retryable: false,
  nextStep: chooseCabangStep(cabangIds),
});

export const hostHoldsEntryError = (participantsPageUrl: string): ToolError => ({
  code: "host_holds_entry",
  message: "The person holds an entry in this competition, so its participants are not given.",
  retryable: false,
  nextStep: `The page the person can open is ${participantsPageUrl}.`,
});

export const institutionSuspendedError = (participantsPageUrl: string): ToolError => ({
  code: "institution_suspended",
  message: "Lombakita has suspended this institution.",
  retryable: false,
  nextStep:
    "Claude cannot read its participants while it is suspended. " +
    `The page the person can open is ${participantsPageUrl}.`,
});

export const temporarilyUnavailableError = (): ToolError => ({
  code: "temporarily_unavailable",
  message: "Lombakita cannot answer right now.",
  retryable: true,
  nextStep: "Try again in a minute.",
});
