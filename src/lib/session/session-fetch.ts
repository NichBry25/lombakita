// Client-side helper for forms that mutate the calling user's own data, and for an action of an
// organizer, which is recorded under the calling user's account.
//
// Multi-account / multi-tab race protection: when the same browser carries cookies for two
// accounts at different times, a form rendered for Account A can be submitted while the session
// cookie has flipped to Account B. The server endpoint would then use Account B's session and
// mutate the wrong account silently.
//
// Defense-in-depth: every user-owned mutation request attaches the rendered-for user id via the
// `X-Expected-User-Id` header. The server compares it against `session.user.id` and rejects
// with HTTP 409 `session_user_mismatch` on disagreement. See
// `src/server/auth/access-core.ts#assertSessionMatchesExpectedUser`.
//
// Usage:
//   const res = await sessionFetch(currentUserId, "/api/v1/candidate/me/profile", {
//     method: "PATCH",
//     headers: { "content-type": "application/json" },
//     body: JSON.stringify(...),
//   });

import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";

export const SESSION_USER_HEADER = "X-Expected-User-Id";
export const SESSION_MISMATCH_CODE = "session_user_mismatch";

export const sessionFetch = (
  expectedUserId: string,
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> => {
  const headers = new Headers(init.headers);
  headers.set(SESSION_USER_HEADER, expectedUserId);
  return fetch(input, { ...init, headers, credentials: "include" });
};

// Convenience: extracts the `error.code` from a JSON error envelope without throwing if the
// body isn't JSON. Returns null on any failure to read or parse.
export const readErrorCode = async (response: Response): Promise<string | null> => {
  try {
    const body = await response.clone().json();
    const code = body?.error?.code;
    return typeof code === "string" ? code : null;
  } catch {
    return null;
  }
};

// The Indonesian sentence for the session-mismatch error.
export const SESSION_MISMATCH_MESSAGE = SHARED_REFUSAL_WORDS.id.refusals.session_user_mismatch;

// What a surface says when a mutation was refused. The server's own message is written for a log —
// English, and phrased for whoever reads the logs — so every surface that renders a refusal passes
// it through here first. Exactly one code is replaced: the mismatch names a condition the user
// resolves by reloading, and it is the one refusal the server's prose would describe wrongly.
export const resolveSessionMismatchMessage = (
  code: string | null | undefined,
  fallback: string,
  language: AppLanguage,
) => {
  if (code !== SESSION_MISMATCH_CODE) return fallback;
  return wordsIn(SHARED_REFUSAL_WORDS, language).refusals.session_user_mismatch;
};
