import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-viewer");

import type { Session } from "next-auth";

/**
 * The viewer who gets the full repost: one with a session whose account is not suspended, or
 * null. The session carries the suspension as the database holds it at this request. The repost
 * page and the poster route both decide by it.
 */
export const fullRepostViewerOf = (session: Session | null) => {
  const user = session?.user;
  return user && !user.suspendedAt ? user : null;
};
