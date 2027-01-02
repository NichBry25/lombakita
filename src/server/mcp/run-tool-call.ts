import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/run-tool-call");

import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import {
  CONNECTED_APP_PERSON_LIMIT,
  CONNECTED_APP_WRITE_LIMIT,
} from "@/server/auth/rate-limit-constants";
import { checkOptionalBound } from "@/server/auth/rate-limit-response";
import {
  type ConnectedAppCall,
  recordConnectedAppCall,
} from "@/server/connected-apps/connected-app-call-record";
import { answerCopyKey, readAnswerCopy, storeAnswerCopy } from "@/server/mcp/answer-copy";
import { toCheckedAnswer, toSentAnswer, type SentAnswer } from "@/server/mcp/checked-answer";
import { isToolDisabled } from "@/server/mcp/disabled-tools";
import { callerGroupOf, checkMcpCallLimit } from "@/server/mcp/mcp-call-limit";
import { MCP_TOOLS, MCP_TOOL_NAMES, type McpTool, type ToolImage } from "@/server/mcp/mcp-tools";
import type { ToolPerson } from "@/server/mcp/personal-tool-gate";
import {
  invalidInputError,
  noInstitutionError,
  rateLimitedError,
  temporarilyUnavailableError,
  toolDisabledError,
  unknownToolError,
  type ToolError,
  type ToolErrorCode,
} from "@/server/mcp/tool-error";
import { describeFailureWithoutAddress } from "@/server/observability/describe-failure-without-address";
import { reportUnexpectedErrorWithoutText } from "@/server/observability/report-unexpected-error";

type LoggedCall = {
  tool: string;
  outcome: "ok" | ToolErrorCode | "malformed_call";
  fromCopy: boolean;
};

type CallOutcome = {
  result: CallToolResult;
  outcome: "ok" | ToolErrorCode;
  fromCopy: boolean;
  // The call ended in an error of no kind that a tool answers with.
  isUnexpected?: boolean;
  // The run wrote the row of the call itself.
  isRecorded?: true;
};

type CheckedRun = { error: ToolError } | (SentAnswer & { isRecorded?: true; image?: ToolImage });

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

const toImageContent = (image: ToolImage | undefined): CallToolResult["content"] =>
  image === undefined ? [] : [{ type: "image", ...image }];

const answered = (
  answer: Record<string, unknown>,
  fromCopy: boolean,
  image?: ToolImage,
): CallOutcome => ({
  result: {
    content: [...toTextContent(answer), ...toImageContent(image)],
    structuredContent: answer,
    isError: false,
  },
  outcome: "ok",
  fromCopy,
});

const REPORTED_ISSUE_LIMIT = 5;

// A path holds only names of our own output schemas and positions.
const describeFailedCheck = (error: z.ZodError): string => {
  const places = error.issues.slice(0, REPORTED_ISSUE_LIMIT).map(({ code, path }) => {
    const field = path.length === 0 ? "the answer" : path.join(".");
    return `${code} at ${field}`;
  });
  return `ZodError ${places.join(", ")}`;
};

const describeToolFailure = (error: unknown): string =>
  error instanceof z.ZodError ? describeFailedCheck(error) : describeFailureWithoutAddress(error);

// What a tool reads was written by other people, and an error of its run can quote it.
const refusedAsUnexpected = (toolName: string, error: unknown): CallOutcome => {
  const summary = `A tool call failed: ${toolName}: ${describeToolFailure(error)}`;
  reportUnexpectedErrorWithoutText("mcp.tool", error, summary);
  return { ...refused(temporarilyUnavailableError()), isUnexpected: true };
};

const runAndCheck = async (
  tool: McpTool,
  input: unknown,
  person: ToolPerson | null,
): Promise<CheckedRun> => {
  const run = await tool.run(input, person);
  if ("error" in run) return run;
  // A recorded run is committed by now, so a failed check here could not undo its write.
  if (run.isRecorded) return { ...toSentAnswer(run.answer), isRecorded: true };
  return { ...toCheckedAnswer(tool.outputSchema, run.answer), image: run.image };
};

const answerFromRun = async (
  tool: McpTool,
  input: unknown,
  person: ToolPerson | null,
): Promise<CallOutcome> => {
  const run = await runAndCheck(tool, input, person);
  if ("error" in run) return refused(run.error);
  return { ...answered(run.answer, false, run.image), isRecorded: run.isRecorded };
};

// A copy is given to anybody who sends the same input, so the run is told of no person.
const answerFromCopyOrRun = async (tool: McpTool, input: unknown): Promise<CallOutcome> => {
  const copyKey = answerCopyKey(tool.name, input);
  const copy = await readAnswerCopy(copyKey, tool.outputSchema);
  if (copy) return answered(copy, true);

  const run = await runAndCheck(tool, input, null);
  if ("error" in run) return refused(run.error);
  await storeAnswerCopy(copyKey, run.text);
  return answered(run.answer, false);
};

// The limits come first, so that an unknown tool and a bad input count against them too. The off
// switch and the input check stand before the stored copy.
const answerToolCall = async (
  tool: McpTool | undefined,
  rawArguments: unknown,
  clientIp: string,
  person: ToolPerson | null,
): Promise<CallOutcome> => {
  const rate = await checkMcpCallLimit(clientIp);
  if (!rate.allowed) return refused(rateLimitedError(rate.retryAfterSeconds));
  const personRate = await checkOptionalBound(person?.userId ?? null, CONNECTED_APP_PERSON_LIMIT);
  if (!personRate.allowed) return refused(rateLimitedError(personRate.retryAfterSeconds));
  const isWriting = tool?.annotations?.readOnlyHint === false;
  const writingUserId = isWriting ? (person?.userId ?? null) : null;
  const writeRate = await checkOptionalBound(writingUserId, CONNECTED_APP_WRITE_LIMIT);
  if (!writeRate.allowed) return refused(rateLimitedError(writeRate.retryAfterSeconds));
  if (!tool) return refused(unknownToolError());
  if (isToolDisabled(tool.name, MCP_TOOL_NAMES)) return refused(toolDisabledError());
  if (tool.requiredScope !== null && person === null) {
    throw new Error("A tool that needs a person was called with nobody signed in");
  }
  if (person?.managesNoInstitution) return refused(noInstitutionError());
  const input = tool.inputSchema.safeParse(rawArguments ?? {});
  if (!input.success) return refused(invalidInputError(tool.inputJsonSchema, input.error));
  if (!tool.isAnswerCopied) return answerFromRun(tool, input.data, person);
  return answerFromCopyOrRun(tool, input.data);
};

const recordedOutcomeOf = (call: CallOutcome): ConnectedAppCall["outcome"] => {
  if (call.isUnexpected) return "failed";
  return call.outcome === "ok" ? "answered" : "refused";
};

// The row is written before the answer goes out, so no answer made for a person goes unrecorded.
const recordBeforeAnswering = async (
  toolName: string,
  person: ToolPerson,
  call: CallOutcome,
): Promise<CallOutcome> => {
  if (call.isRecorded) return call;
  const outcome = recordedOutcomeOf(call);
  const isRecorded = await recordConnectedAppCall({
    grantId: person.grantId,
    tool: toolName,
    outcome,
  });
  return isRecorded ? call : refused(temporarilyUnavailableError());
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

/** `person` is who an app acts for, given only for a call of a tool that needs one. */
export const runToolCall = async (
  toolName: string,
  rawArguments: unknown,
  clientIp: string,
  person: ToolPerson | null = null,
): Promise<CallToolResult> => {
  const startedAt = Date.now();
  const tool = MCP_TOOLS.find((candidate) => candidate.name === toolName);
  // A name of our own list or "unknown", so that no text of a caller is logged or reported.
  const knownName = tool?.name ?? "unknown";
  const ran = await answerToolCall(tool, rawArguments, clientIp, person).catch((error: unknown) =>
    refusedAsUnexpected(knownName, error),
  );
  const call = tool && person ? await recordBeforeAnswering(tool.name, person, ran) : ran;
  const logged = { tool: knownName, outcome: call.outcome, fromCopy: call.fromCopy };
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
