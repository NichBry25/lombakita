// Which permissions of a connected app stand alone and which need another. The server and the
// consent form read the same rules.

import type { ConnectedAppScope } from "@/server/connected-apps/connected-app-authorize-request";

/** The permissions that only read. */
export const READING_CONNECTED_APP_SCOPES: readonly ConnectedAppScope[] = [
  "repost_details",
  "competitions_view",
  "candidate_view",
];

/** Puts the view permission before a draft permission that is there without it. */
export const addNeededScopes = (scopes: readonly ConnectedAppScope[]): ConnectedAppScope[] => {
  if (scopes.includes("competitions_view")) return [...scopes];
  return scopes.flatMap((scope): ConnectedAppScope[] =>
    scope === "competitions_draft" ? ["competitions_view", scope] : [scope],
  );
};

/** Takes out a draft permission that is there without the view permission. */
export const dropScopesLeftWithoutNeed = (
  scopes: readonly ConnectedAppScope[],
): ConnectedAppScope[] => {
  if (scopes.includes("competitions_view")) return [...scopes];
  return scopes.filter((scope) => scope !== "competitions_draft");
};

/** A permission that only an owner or staff member of an institution can give. */
export const isOrganizerScope = (scope: ConnectedAppScope): boolean =>
  scope === "competitions_view" || scope === "competitions_draft";
