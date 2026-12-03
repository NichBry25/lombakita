import { sessionFetch } from "@/lib/session/session-fetch";

/** Calls a repost route. A poster's call carries the session match header, and a staff call does not. */
export const repostApiFetch = (
  expectedUserId: string | null,
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> => {
  if (typeof expectedUserId === "string") return sessionFetch(expectedUserId, input, init);
  return fetch(input, init);
};
