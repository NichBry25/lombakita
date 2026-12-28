import { answerTokenRequest } from "@/server/connected-apps/connected-app-token-http";

// Where a connected app turns a one-time code or a refresh token into tokens. No session and no
// cookie is read.

export async function POST(request: Request): Promise<Response> {
  return answerTokenRequest(request);
}
