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

type LoggedCall = {
  tool: string;
  outcome: "ok" | ToolErrorCode | "malformed_call";
  fromCopy: boolean;
};

type CallOutcome = {
  result: CallToolResult;
  outcome: "ok" | ToolErrorCode;
  fromCopy: boolean;
};

type CheckedRun = { error: ToolError } | { answer: Record<string, unknown>; text: string };

const toTextContent = (body: Record<string, unknown>): CallToolResult["content"] => [
  { type: "text", text: JSON.stringify(body) },
];

// An error is text only: a client may check structured content against the output schema on an
// error too, and then drop the message.
const refused = (error: ToolError): CallOutcome => ({
  result: { content: toTextContent({ error }), isError: true },
  outcome: error.code,
  fromCopy: false,
});

const answered = (answer: Record<string, unknown>, fromCopy: boolean): CallOutcome => ({
  result: { content: toTextContent(answer), structuredContent: answer, isError: false },
  outcome: "ok",
  fromCopy,
});

const refusedAsUnexpected = (error: unknown): CallOutcome => {
  reportUnexpectedError("mcp.tool", error);
  return refused(temporarilyUnavailableError());
};

const runAndCheck = async (tool: McpTool, input: unknown): Promise<CheckedRun> => {
  const run = await tool.run(input);
  if ("error" in run) return run;

  // The check reads what the caller would get, where a date is already text.
  const text = JSON.stringify(run.answer);
  const answer = JSON.parse(text) as Record<string, unknown>;
  tool.outputSchema.parse(answer);
  return { answer, text };
};

const answerFromRun = async (tool: McpTool, input: unknown): Promise<CallOutcome> => {
  const run = await runAndCheck(tool, input);
  if ("error" in run) return refused(run.error);
  return answered(run.answer, false);
};

const answerFromCopyOrRun = async (tool: McpTool, input: unknown): Promise<CallOutcome> => {
  const copyKey = answerCopyKey(tool.name, input);
  const copy = await readAnswerCopy(copyKey, tool.outputSchema);
  if (copy) return answered(copy, true);

  const run = await runAndCheck(tool, input);
  if ("error" in run) return refused(run.error);
  await storeAnswerCopy(copyKey, run.text);
  return answered(run.answer, false);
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
  if (!input.success) return refused(invalidInputError(tool.inputJsonSchema, input.error));
  if (!tool.isAnswerCopied) return answerFromRun(tool, input.data);
  return answerFromCopyOrRun(tool, input.data);
};

const logToolCall = (call: LoggedCall, startedAt: number, clientIp: string): void => {
  logger.info("mcp.tool_call", {
    tool: call.tool,
    outcome: call.outcome,
    durationMs: Date.now() - startedAt,
    fromCopy: call.fromCopy,
    callerGroup: callerGroupOf(clientIp),
  });
};

export const runToolCall = async (
  toolName: string,
  rawArguments: unknown,
  clientIp: string,
): Promise<CallToolResult> => {
  const startedAt = Date.now();
  const tool = MCP_TOOLS.find((candidate) => candidate.name === toolName);
  const call = await answerToolCall(tool, rawArguments, clientIp).catch(refusedAsUnexpected);
  const logged = { tool: tool?.name ?? "unknown", outcome: call.outcome, fromCopy: call.fromCopy };
  logToolCall(logged, startedAt, clientIp);
  return call.result;
};

/**
 * Counts and logs a tool call that is not shaped like one, and gives the JSON-RPC error that
 * answers it.
 */
export const refuseMalformedToolCall = async (
  clientIp: string,
): Promise<{ code: number; message: string }> => {
  const startedAt = Date.now();
  const rate = await checkMcpCallLimit(clientIp);
  const outcome = rate.allowed ? "malformed_call" : "rate_limited";
  logToolCall({ tool: "unknown", outcome, fromCopy: false }, startedAt, clientIp);

  if (rate.allowed) {
    return { code: -32602, message: "A tool call needs a tool name and an object of arguments." };
  }
  const { message, nextStep } = rateLimitedError(rate.retryAfterSeconds);
  return { code: -32000, message: `${message} ${nextStep}` };
};
