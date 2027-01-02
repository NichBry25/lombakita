import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/mcp-tools");

import type { Tool } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { ConnectedAppScope } from "@/server/connected-apps/connected-app-authorize-request";
import { createCompetitionDraftTool } from "@/server/mcp/create-competition-draft-tool";
import { getAccountPagesTool } from "@/server/mcp/get-account-pages-tool";
import { listMyCompetitionsTool } from "@/server/mcp/list-my-competitions-tool";
import { listMyOpenInvitationsTool } from "@/server/mcp/list-my-open-invitations-tool";
import { listMyRegistrationsTool } from "@/server/mcp/list-my-registrations-tool";
import { listMySavedCompetitionsTool } from "@/server/mcp/list-my-saved-competitions-tool";
import { listParticipantsTool } from "@/server/mcp/list-participants-tool";
import { readCompetitionTool } from "@/server/mcp/read-competition-tool";
import { readMyRegistrationTool } from "@/server/mcp/read-my-registration-tool";
import { readMyCompetitionTool } from "@/server/mcp/read-my-competition-tool";
import type { ToolPerson } from "@/server/mcp/personal-tool-gate";
import { readRepostDetailsTool } from "@/server/mcp/read-repost-details-tool";
import { saveCompetitionTool } from "@/server/mcp/save-competition-tool";
import { searchCompetitionsTool } from "@/server/mcp/search-competitions-tool";
import { setDraftCabangTool } from "@/server/mcp/set-draft-cabang-tool";
import { showRepostPosterTool } from "@/server/mcp/show-repost-poster-tool";
import { TIME_RULE } from "@/server/mcp/time-rule";
import type { ToolError } from "@/server/mcp/tool-error";
import { unsaveCompetitionTool } from "@/server/mcp/unsave-competition-tool";
import { updateCompetitionDraftTool } from "@/server/mcp/update-competition-draft-tool";

// A picture that goes out beside the answer and is never part of it.
export type ToolImage = { data: string; mimeType: "image/jpeg" };

// isRecorded: the run has checked its answer against outputSchema and written its own call row.
// A recorded run hands back no picture.
export type ToolRunResult =
  | { answer: unknown; isRecorded?: never; image?: ToolImage }
  | { answer: unknown; isRecorded: true; image?: never }
  | { error: ToolError };

export type McpTool<Input = unknown> = {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodType<Input>;
  // inputSchema as the listing and the input errors show it.
  inputJsonSchema: z.core.JSONSchema.BaseSchema;
  outputSchema: z.ZodType;
  // Whether an answer is kept for a short time and given again to the same input.
  isAnswerCopied: boolean;
  // What a connected app must hold to call the tool. Null for a tool that needs no person.
  requiredScope: ConnectedAppScope | null;
  // What the listing says about the effects of a call. Left out for a tool that only reads.
  annotations?: Tool["annotations"];
  // The address of the card that a chat shows for an answer. Left out for a tool without one.
  cardUri?: string;
  // `input` has passed inputSchema. `person` is given to a tool that needs one.
  run(input: Input, person?: ToolPerson | null): Promise<ToolRunResult>;
};

export const MCP_TOOLS: readonly McpTool[] = [
  searchCompetitionsTool,
  readCompetitionTool,
  readRepostDetailsTool,
  showRepostPosterTool,
  listMyCompetitionsTool,
  readMyCompetitionTool,
  listParticipantsTool,
  createCompetitionDraftTool,
  updateCompetitionDraftTool,
  setDraftCabangTool,
  listMySavedCompetitionsTool,
  saveCompetitionTool,
  unsaveCompetitionTool,
  listMyRegistrationsTool,
  readMyRegistrationTool,
  listMyOpenInvitationsTool,
  getAccountPagesTool,
];

export const MCP_TOOL_NAMES = MCP_TOOLS.map((tool) => tool.name);

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

// The long pattern written for a date tells a reader no more than the format beside it.
const dropDatePattern = (jsonSchema: z.core.JSONSchema.BaseSchema): void => {
  if (jsonSchema.format === "date-time") delete jsonSchema.pattern;
};

// A program can hold an older list of tools, and it must accept an answer that gained a field.
const allowFurtherFields = (jsonSchema: z.core.JSONSchema.BaseSchema): void => {
  if (jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties;
};

const relaxListedOutputSchema = ({
  jsonSchema,
}: {
  jsonSchema: z.core.JSONSchema.BaseSchema;
}): void => {
  dropDatePattern(jsonSchema);
  allowFurtherFields(jsonSchema);
};

const holdsDateTimeFormat = (jsonSchemaPart: unknown): boolean => {
  if (typeof jsonSchemaPart !== "object" || jsonSchemaPart === null) return false;
  if ("format" in jsonSchemaPart && jsonSchemaPart.format === "date-time") return true;
  return Object.values(jsonSchemaPart).some(holdsDateTimeFormat);
};

const toToolListing = (tool: McpTool): Tool => {
  const outputJsonSchema = z.toJSONSchema(tool.outputSchema, {
    override: relaxListedOutputSchema,
  });
  const answersATime = holdsDateTimeFormat(outputJsonSchema);
  return {
    name: tool.name,
    title: tool.title,
    description: answersATime ? `${tool.description} ${TIME_RULE}` : tool.description,
    inputSchema: tool.inputJsonSchema as Tool["inputSchema"],
    // Clients of the older protocol need "object" at the root, also on a union of shapes.
    outputSchema: { ...outputJsonSchema, type: "object" } as Tool["outputSchema"],
    annotations: tool.annotations ?? READ_ONLY_ANNOTATIONS,
    ...(tool.cardUri === undefined ? {} : { _meta: { ui: { resourceUri: tool.cardUri } } }),
  };
};

export const MCP_TOOL_LISTING: Tool[] = MCP_TOOLS.map(toToolListing);
