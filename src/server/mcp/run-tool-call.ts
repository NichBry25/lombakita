import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/run-tool-call");

import type { CallToolResult } from "@modelcontextprotocol/server";
import { logger } from "@/lib/logger";
import { answerCopyKey, readAnswerCopy, storeAnswerCopy } from "@/server/mcp/answer-copy";
import { isToolDisabled } from "@/server/mcp/disabled-tools";
import { callerGroupOf, checkMcpCallLimit } from "@/server/mcp/mcp-call-limit";
import { MCP_TOOLS, MCP_TOOL_NAMES, type McpTool } from "@/server/mcp/mcp-tools";
import {
  invalidInputError,
  rateLimitedError,
  temporarilyUnavailableError,
  toolDisabledError,
  unknownToolError,
  type ToolError,
  type ToolErrorCode,
} from "@/server/mcp/tool-error";
import { reportUnexpectedError } from "@/server/observability/report-unexpected-error";

type CallOutcome = {
  result: CallToolResult;
  outcome: "ok" | ToolErrorCode;
  fromCopy: boolean;
};

const toCallResult = (body: Record<string, unknown>, isError: boolean): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(body) }],
  structuredContent: body,
  isError,
});

const refused = (error: ToolError): CallOutcome => ({
  result: toCallResult({ error }, true),
  outcome: error.code,
  fromCopy: false,
});

const answered = (answer: Record<string, unknown>, fromCopy: boolean): CallOutcome => ({
  result: toCallResult(answer, false),
  outcome: "ok",
  fromCopy,
});

const refusedAsUnexpected = (error: unknown): CallOutcome => {
  reportUnexpectedError("mcp.tool", error);
  return refused(temporarilyUnavailableError());
};

const runAndStore = async (
  tool: McpTool,
  input: unknown,
  copyKey: string,
): Promise<CallOutcome> => {
  const run = await tool.run(input);
  if ("error" in run) return refused(run.error);

  // The check reads what the caller would get, where a date is already text.
  const text = JSON.stringify(run.answer);
  const answer = JSON.parse(text) as Record<string, unknown>;
  tool.outputSchema.parse(answer);
  await storeAnswerCopy(copyKey, text);
  return answered(answer, false);
};

const answerFromCopyOrRun = async (tool: McpTool, input: unknown): Promise<CallOutcome> => {
  const copyKey = answerCopyKey(tool.name, input);
  const copy = await readAnswerCopy(copyKey, tool.outputSchema);
  if (copy) return answered(copy, true);
  return runAndStore(tool, input, copyKey);
};

// The limit comes first, so that an unknown tool and a bad input count against it too. The off
// switch and the input check stand before the stored copy.
const answerToolCall = async (
  tool: McpTool | undefined,
  rawArguments: unknown,
  clientIp: string,
): Promise<CallOutcome> => {
  const rate = await checkMcpCallLimit(clientIp);
  if (!rate.allowed) return refused(rateLimitedError(rate.retryAfterSeconds));
  if (!tool) return refused(unknownToolError());
  if (isToolDisabled(tool.name, MCP_TOOL_NAMES)) return refused(toolDisabledError());
  const input = tool.inputSchema.safeParse(rawArguments ?? {});
  if (!input.success) return refused(invalidInputError(tool.inputSchema, input.error));
  return answerFromCopyOrRun(tool, input.data);
};

export const runToolCall = async (
  toolName: string,
  rawArguments: unknown,
  clientIp: string,
): Promise<CallToolResult> => {
  const startedAt = Date.now();
  const tool = MCP_TOOLS.find((candidate) => candidate.name === toolName);
  const call = await answerToolCall(tool, rawArguments, clientIp).catch(refusedAsUnexpected);
  logger.info("mcp.tool_call", {
    tool: tool?.name ?? "unknown",
    outcome: call.outcome,
    durationMs: Date.now() - startedAt,
    fromCopy: call.fromCopy,
    callerGroup: callerGroupOf(clientIp),
  });
  return call.result;
};
