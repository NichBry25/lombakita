import { NextResponse } from "next/server";
import { requireAuthenticatedSession } from "@/server/auth/session";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { getDb } from "@/server/db/client";
import { markAllNotificationsAsRead } from "@/server/notifications/notification-service";

// Marks every unread notification of the caller as read. The account comes from the session
// alone, so the cross-session guard runs right after the auth gate. A repeat marks nothing and
// still answers 200.
export async function POST(request: Request) {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);

    const { markedCount } = await markAllNotificationsAsRead(session.user.id, getDb());

    return NextResponse.json({ ok: true, markedCount });
  } catch (error) {
    return toAccessDeniedResponse(error);
  }
}
