import { refuseBearerOrRecordUse } from "@/server/connected-apps/connected-app-bearer";
import { mcpHandler, refuseForeignOrigin, screenRequestBody } from "@/server/mcp/mcp-http";

// The public MCP address. Its tools only read what the public API gives. No session and no cookie
// is read. A token in the Authorization header must be a live one of a connected app.

export const maxDuration = 30;

// The origin and then the token are judged before any of the body is read.
const refuseBeforeBody = async (request: Request): Promise<Response | null> =>
  refuseForeignOrigin(request) ?? (await refuseBearerOrRecordUse(request));

export async function POST(request: Request): Promise<Response> {
  const refusal = await refuseBeforeBody(request);
  if (refusal) return refusal;
  const screened = await screenRequestBody(request);
  if ("refusal" in screened) return screened.refusal;
  return mcpHandler.fetch(request, { parsedBody: screened.parsedBody });
}

// The handler answers 405 to both.
const answerWithoutBody = async (request: Request): Promise<Response> =>
  (await refuseBeforeBody(request)) ?? mcpHandler.fetch(request);

export async function GET(request: Request): Promise<Response> {
  return answerWithoutBody(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return answerWithoutBody(request);
}
