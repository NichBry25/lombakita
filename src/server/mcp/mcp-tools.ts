import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/mcp-tools");

import type { Tool } from "@modelcontextprotocol/server";
import { z } from "zod";
import { readCompetitionTool } from "@/server/mcp/read-competition-tool";
import { searchCompetitionsTool } from "@/server/mcp/search-competitions-tool";
import type { ToolError } from "@/server/mcp/tool-error";

export type ToolRunResult = { answer: unknown } | { error: ToolError };

export type McpTool<Input = unknown> = {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodType<Input>;
  outputSchema: z.ZodType;
  // `input` has passed inputSchema.
  run(input: Input): Promise<ToolRunResult>;
};

export const MCP_TOOLS: readonly McpTool[] = [searchCompetitionsTool, readCompetitionTool];

export const MCP_TOOL_NAMES = MCP_TOOLS.map((tool) => tool.name);

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const toToolListing = (tool: McpTool): Tool => {
  const inputJsonSchema = z.toJSONSchema(tool.inputSchema, { io: "input" });
  const outputJsonSchema = z.toJSONSchema(tool.outputSchema);
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: inputJsonSchema as Tool["inputSchema"],
    // Clients of the older protocol need "object" at the root, also on a union of shapes.
    outputSchema: { ...outputJsonSchema, type: "object" } as Tool["outputSchema"],
    annotations: READ_ONLY_ANNOTATIONS,
  };
};

export const MCP_TOOL_LISTING: Tool[] = MCP_TOOLS.map(toToolListing);
