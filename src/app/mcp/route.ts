import { mcpHandler, refuseForeignOrigin, screenPostRequest } from "@/server/mcp/mcp-http";

// The public MCP address. Its tools only read what the public API gives, and no session and no
// cookie is read.

export const maxDuration = 30;

export async function POST(request: Request): Promise<Response> {
  const screened = await screenPostRequest(request);
  if ("refusal" in screened) return screened.refusal;
  return mcpHandler.fetch(request, { parsedBody: screened.parsedBody });
}

// The handler answers 405 to both.
const answerWithoutBody = async (request: Request): Promise<Response> =>
  refuseForeignOrigin(request) ?? mcpHandler.fetch(request);

export async function GET(request: Request): Promise<Response> {
  return answerWithoutBody(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return answerWithoutBody(request);
}
