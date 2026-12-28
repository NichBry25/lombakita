import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-live-check");

import { loadLiveAccountState } from "@/server/auth/live-account-state";
import { isSessionRevoked } from "@/server/auth/session-revocation";

export const CONNECTED_APP_UNUSED_LAPSE_MS = 30 * 24 * 60 * 60 * 1000;

export type ConnectedAppLiveness = "live" | "not_live" | "unavailable";

export type ConnectedAppGrantState = {
  userId: string;
  sessionSignedInAt: Date;
  createdAt: Date;
  lastUsedAt: Date | null;
  endedAt: Date | null;
};

/** The roles an account can have while an app acts for it. */
export const isConnectableRole = (role: string | null): boolean =>
  role === "candidate" || role === "recruiter";

/**
 * Whether an app may still act on a grant. An account read that does not answer is `unavailable`,
 * never `live`.
 */
export const checkConnectedAppGrantLive = async (
  grant: ConnectedAppGrantState,
): Promise<ConnectedAppLiveness> => {
  if (grant.endedAt !== null) return "not_live";

  const lastActivityAt = grant.lastUsedAt ?? grant.createdAt;
  const unusedMs = Date.now() - lastActivityAt.getTime();
  if (unusedMs >= CONNECTED_APP_UNUSED_LAPSE_MS) return "not_live";

  const account = await loadLiveAccountState(grant.userId);
  if (account.status === "unavailable") return "unavailable";
  if (account.status === "missing") return "not_live";
  if (account.suspendedAt !== null) return "not_live";
  if (!isConnectableRole(account.role)) return "not_live";

  const isRevoked = isSessionRevoked({
    sessionsInvalidBefore: account.sessionsInvalidBefore,
    tokenSignedInAtMs: grant.sessionSignedInAt.getTime(),
  });
  return isRevoked ? "not_live" : "live";
};
