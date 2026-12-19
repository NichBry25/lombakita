import { NextResponse } from "next/server";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { suggestUsersByPrefix } from "@/server/moderation/lookup-service";

// GET: the users whose email or username starts with the typed text. platform_ops only. It reads
// only and acts on no account, so it carries no Rule 16 guard and writes no audit row, the same
// as the user lookup.
export async function GET(request: Request): Promise<Response> {
  try {
    await requireSessionRole(["platform_ops"]);
    const query = new URL(request.url).searchParams.get("q") ?? "";
    const suggestions = await suggestUsersByPrefix(query);
    return NextResponse.json({ suggestions }, { status: 200 });
  } catch (error) {
    return toAccessDeniedResponse(error);
  }
}
