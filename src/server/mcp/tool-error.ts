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

// A long list raises one issue for every wrong element, so only the first of each field is kept.
const firstIssueOfEachField = (issues: z.core.$ZodIssue[]): z.core.$ZodIssue[] => {
  const firstIssues = new Map<string, z.core.$ZodIssue>();
  for (const issue of issues) {
    const field = issue.path.length > 0 ? String(issue.path[0]) : issue.message;
    if (!firstIssues.has(field)) firstIssues.set(field, issue);
  }
  return [...firstIssues.values()];
};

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
  const issues = firstIssueOfEachField(inputError.issues);
  const sentences = issues.map((issue) => describeIssue(issue, inputJsonSchema));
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

export const temporarilyUnavailableError = (): ToolError => ({
  code: "temporarily_unavailable",
  message: "Lombakita cannot answer right now.",
  retryable: true,
  nextStep: "Try again in a minute.",
});
