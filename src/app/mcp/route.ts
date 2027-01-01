import {
  type BearerJudgement,
  judgeBearer,
  recordUseOrRefuse,
} from "@/server/connected-apps/connected-app-bearer";
import { mcpHandler, refuseForeignOrigin, screenRequestBody } from "@/server/mcp/mcp-http";
import { passPersonalToolGate } from "@/server/mcp/personal-tool-gate";

// The public MCP address. A tool reads, writes a draft or changes the saved list of its person, and
// none publishes, unpublishes or cancels a competition or deletes a draft. No session and no cookie
// is read. A token in the Authorization header must be a live one of a connected app, and a tool
// that needs a person takes the person from that token.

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
  const gated = await passPersonalToolGate(screened.parsedBody, judged.grant);
  if ("refusal" in gated) return gated.refusal;
  // Only a request the handler gets counts as use of a grant.
  const useRefusal = judged.grant === null ? null : await recordUseOrRefuse(judged.grant.id);
  if (useRefusal) return useRefusal;
  return mcpHandler.fetch(request, { parsedBody: screened.parsedBody, authInfo: gated.authInfo });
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
