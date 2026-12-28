import {
  type BearerJudgement,
  judgeBearer,
  recordUseOrRefuse,
} from "@/server/connected-apps/connected-app-bearer";
import { mcpHandler, refuseForeignOrigin, screenRequestBody } from "@/server/mcp/mcp-http";

// The public MCP address. Its tools only read what the public API gives. No session and no cookie
// is read. A token in the Authorization header must be a live one of a connected app.

export const maxDuration = 30;

// The origin and then the token are judged before any of the body is read.
const judgeBeforeBody = async (request: Request): Promise<BearerJudgement> => {
  const originRefusal = refuseForeignOrigin(request);
  if (originRefusal) return { refusal: originRefusal };
  return judgeBearer(request);
};

export async function POST(request: Request): Promise<Response> {
  const judged = await judgeBeforeBody(request);
  if ("refusal" in judged) return judged.refusal;
  const screened = await screenRequestBody(request);
  if ("refusal" in screened) return screened.refusal;
  // Only a request the handler gets counts as use of a grant.
  const useRefusal = judged.grantId === null ? null : await recordUseOrRefuse(judged.grantId);
  if (useRefusal) return useRefusal;
  return mcpHandler.fetch(request, { parsedBody: screened.parsedBody });
}

// The handler answers 405 to both.
const answerWithoutBody = async (request: Request): Promise<Response> => {
  const judged = await judgeBeforeBody(request);
  if ("refusal" in judged) return judged.refusal;
  return mcpHandler.fetch(request);
};

export async function GET(request: Request): Promise<Response> {
  return answerWithoutBody(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return answerWithoutBody(request);
}
