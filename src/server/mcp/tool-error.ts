import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/tool-error");

import type { z } from "zod";
import { absoluteSiteUrl } from "@/config/site-url";
import type { ListingText } from "@/server/mcp/competition-answers";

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
  | "institution_required"
  | "organizer_step_missing"
  | "not_a_draft"
  | "competition_frozen"
  | "staff_check_pending"
  | "changed_since_read"
  | "value_refused"
  | "draft_limit_reached"
  | "save_limit_reached"
  | "connection_ended"
  | "role_not_allowed"
  | "registration_not_found"
  | "temporarily_unavailable";

export type ToolError = {
  code: ToolErrorCode;
  message: string;
  retryable: boolean;
  nextStep: string;
  // Names of input fields, never their values.
  fields?: string[];
  reason?: string;
  institutions?: { slug: string; name: ListingText }[];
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
    const fieldNames = Object.keys(properties);
    if (fieldNames.length === 0) return "This tool takes no input.";
    return `Only these fields are allowed: ${fieldNames.join(", ")}.`;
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

export const institutionRequiredError = (
  institutions: readonly { slug: string; displayName: string }[],
): ToolError => ({
  code: "institution_required",
  message: "The institution for this draft is not clear.",
  retryable: false,
  nextStep: "Send institutionSlug as the slug of one entry of institutions.",
  institutions: institutions.map(({ slug, displayName }) => ({
    slug,
    name: { listingText: displayName },
  })),
});

export const organizerStepMissingError = (): ToolError => ({
  code: "organizer_step_missing",
  message: "This account cannot make competitions yet.",
  retryable: false,
  nextStep:
    "The person completes the organizer step at " +
    `${absoluteSiteUrl("/auth/verify-role?as=recruiter")}.`,
});

/** For a tool that makes or changes a draft of a suspended institution. */
export const institutionSuspendedForDraftError = (): ToolError => ({
  code: "institution_suspended",
  message: "Lombakita has suspended this institution.",
  retryable: false,
  nextStep:
    "Its drafts cannot be made or changed while it is suspended. " +
    `The organizer pages are at ${absoluteSiteUrl("/recruiter-dashboard")}.`,
});

export const draftLimitError = (): ToolError => ({
  code: "draft_limit_reached",
  message:
    "Connected apps have asked for 50 drafts for this account in the last 24 hours, which is " +
    "the limit.",
  retryable: false,
  nextStep:
    "The person can make more drafts on the site at " +
    `${absoluteSiteUrl("/recruiter-dashboard")}.`,
});

export const saveLimitError = (): ToolError => ({
  code: "save_limit_reached",
  message:
    "Connected apps have saved 100 times for this account in the last 24 hours, which is the limit.",
  retryable: false,
  nextStep:
    "Removing saved lomba does not make room. " +
    `The person can save more lomba on the site at ${absoluteSiteUrl("/competitions")}.`,
});

export const notADraftError = (editPageUrl: string): ToolError => ({
  code: "not_a_draft",
  message: "This competition is not a draft, so this tool cannot change it.",
  retryable: false,
  nextStep: `The person can change it at ${editPageUrl}.`,
});

export const competitionFrozenError = (managePageUrl: string): ToolError => ({
  code: "competition_frozen",
  message: "Lombakita staff have frozen this competition, so it cannot be changed.",
  retryable: false,
  nextStep: `The page the person can open is ${managePageUrl}.`,
});

export const staffCheckPendingError = (managePageUrl: string): ToolError => ({
  code: "staff_check_pending",
  message: "Lombakita staff are checking this draft, so it cannot be changed now.",
  retryable: false,
  nextStep:
    `The person can withdraw the check at ${managePageUrl}. ` +
    "After that the draft can be changed.",
});

export const changedSinceReadError = (): ToolError => ({
  code: "changed_since_read",
  message: "This part of the draft was changed after it was read.",
  retryable: false,
  nextStep: "Call read_my_competition and use the editedAt of its answer.",
});

const valueRefused = (fields: readonly string[], reason: string, nextStep: string): ToolError => ({
  code: "value_refused",
  message: "The draft cannot take these values, so nothing was saved.",
  retryable: false,
  nextStep,
  fields: [...fields],
  reason,
});

/** `reason` is the code of the service that refused. Its sentence is not handed on. */
export const valueRefusedError = (
  fields: readonly string[],
  reason: string = "not_valid",
): ToolError =>
  valueRefused(
    fields,
    reason,
    "Correct the values named in fields. read_my_competition gives the stored ones.",
  );

export const waveEndRefusedError = (
  fields: readonly string[],
  reason: "wave_end_not_before_close" | "wave_end_after_close",
  pricePageUrl: string,
): ToolError =>
  valueRefused(
    fields,
    reason,
    "A price of this cabang ends on or after the new close date. " +
      `The person changes the price at ${pricePageUrl}.`,
  );

export const connectionEndedError = (): ToolError => ({
  code: "connection_ended",
  message: "This connection to Lombakita has ended, so nothing was changed.",
  retryable: false,
  nextStep: "The person can connect Lombakita again in Claude.",
});

export const candidateRoleRequiredError = (): ToolError => ({
  code: "role_not_allowed",
  message: "This account has no verified candidate role.",
  retryable: false,
  nextStep:
    "The person can verify the candidate role at " +
    `${absoluteSiteUrl("/auth/verify-role?as=candidate")}.`,
});

/** The one answer for every registration that the person cannot read, so that none is told apart. */
export const registrationNotFoundError = (): ToolError => ({
  code: "registration_not_found",
  message: "This account has no registration with this id.",
  retryable: false,
  nextStep: "Call list_my_registrations and use a registrationId of its result that has a url.",
});

export const temporarilyUnavailableError = (): ToolError => ({
  code: "temporarily_unavailable",
  message: "Lombakita cannot answer right now.",
  retryable: true,
  nextStep: "Try again in a minute.",
});
