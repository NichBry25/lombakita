import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-scope-choice");

import type { ConnectedAppScope } from "@/server/connected-apps/connected-app-authorize-request";
import { managesAnInstitution } from "@/server/institution-workspace/managed-institution-check";

/** Which of the asked permissions this account can be offered on the consent page. */
export const listShowableScopes = async (
  userId: string,
  asked: readonly ConnectedAppScope[],
): Promise<ConnectedAppScope[]> => {
  if (!asked.includes("competitions_view")) return [...asked];
  if (await managesAnInstitution(userId)) return [...asked];
  return asked.filter((scope) => scope !== "competitions_view");
};

/** The permissions a press gives: asked, ticked and showable to this account. */
export const listGrantedScopes = async (
  userId: string,
  asked: readonly ConnectedAppScope[],
  ticked: readonly string[],
): Promise<ConnectedAppScope[]> => {
  const showable = await listShowableScopes(userId, asked);
  return showable.filter((scope) => ticked.includes(scope));
};
