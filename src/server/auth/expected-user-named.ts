import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { AccessError } from "@/server/auth/access-core";

// Unlike assertSessionMatchesExpectedUser, this refuses a request that names no account at all.
export const assertExpectedUserNamed = (request: Request): void => {
  if (!request.headers.get(SESSION_USER_HEADER)) {
    throw new AccessError(
      "session_user_mismatch",
      409,
      "Session changed since this page was rendered — reload the page and try again",
    );
  }
};
