import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-scope-choice");

import {
  addNeededScopes,
  dropScopesLeftWithoutNeed,
  isOrganizerScope,
} from "@/lib/connected-apps/connected-app-scope-needs";
import type { ConnectedAppScope } from "@/server/connected-apps/connected-app-authorize-request";
import { managesAnInstitution } from "@/server/institution-workspace/managed-institution-check";

/** Which permissions this account can be offered on the consent page, for what an app asked. */
export const listShowableScopes = async (
  userId: string,
  asked: readonly ConnectedAppScope[],
): Promise<ConnectedAppScope[]> => {
  const needed = addNeededScopes(asked);
  if (!needed.some(isOrganizerScope)) return needed;
  if (await managesAnInstitution(userId)) return needed;
  return needed.filter((scope) => !isOrganizerScope(scope));
};

/** The permissions a press gives: asked or needed, ticked and showable to this account. */
export const listGrantedScopes = async (
  userId: string,
  asked: readonly ConnectedAppScope[],
  ticked: readonly string[],
): Promise<ConnectedAppScope[]> => {
  const showable = await listShowableScopes(userId, asked);
  const tickedScopes = showable.filter((scope) => ticked.includes(scope));
  return dropScopesLeftWithoutNeed(tickedScopes);
};
