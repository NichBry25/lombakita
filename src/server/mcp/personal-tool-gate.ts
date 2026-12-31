import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/personal-tool-gate");

import { isSpecType, type AuthInfo } from "@modelcontextprotocol/server";
import { isOrganizerScope } from "@/lib/connected-apps/connected-app-scope-needs";
import {
  type BearerGrant,
  refuseEndedGrant,
  refuseMissingScope,
  refuseWithoutSignIn,
  reportAndRefuseUnavailable,
} from "@/server/connected-apps/connected-app-bearer";
import type { ConnectedAppScope } from "@/server/connected-apps/connected-app-authorize-request";
import { managesAnInstitution } from "@/server/institution-workspace/managed-institution-check";
import { isToolDisabled } from "@/server/mcp/disabled-tools";
import { MCP_TOOLS, MCP_TOOL_NAMES } from "@/server/mcp/mcp-tools";

/**
 * The person an app acts for in one tool call. managesNoInstitution marks a call that lacks a
 * permission which this account cannot be given, so it is answered without running the tool.
 */
export type ToolPerson = { grantId: string; userId: string; managesNoInstitution?: true };

// The scope that the tool of a well-formed tool call asks for. Null for every other message and for
// a tool that is switched off, so nobody is asked to sign in for a tool that will not answer.
const scopeAskedBy = (message: unknown) => {
  if (!isSpecType.CallToolRequest(message)) return null;
  const tool = MCP_TOOLS.find((candidate) => candidate.name === message.params.name);
  if (!tool || isToolDisabled(tool.name, MCP_TOOL_NAMES)) return null;
  return tool.requiredScope;
};

// The access token itself is never handed on.
const toAuthInfo = (person: ToolPerson): AuthInfo => {
  return { token: "", clientId: "", scopes: [], extra: person };
};

/** Reads back what the gate handed to the library. Null when it handed on nobody. */
export const toolPersonOf = (authInfo: AuthInfo | undefined): ToolPerson | null =>
  (authInfo?.extra as ToolPerson | undefined) ?? null;

export type GatedMessage = { refusal: Response } | { authInfo?: AuthInfo };

type ScopeJudgement = { refusal: Response } | { marker: Pick<ToolPerson, "managesNoInstitution"> };

// A new consent gives competitions_view and competitions_draft to no account without an
// institution, so a 403 would send the app to ask for nothing.
const judgeScope = async (
  scope: ConnectedAppScope,
  grant: BearerGrant,
): Promise<ScopeJudgement> => {
  if (grant.scopes.includes(scope)) return { marker: {} };
  const refusal = refuseMissingScope(grant.scopes, scope);
  if (!isOrganizerScope(scope)) return { refusal };

  try {
    if (await managesAnInstitution(grant.userId)) return { refusal };
  } catch (error) {
    return { refusal: reportAndRefuseUnavailable(error) };
  }
  return { marker: { managesNoInstitution: true } };
};

/**
 * Lets a message through to the library. A call of a tool that needs a person goes through only
 * with a live grant that holds the tool's scope, or with a live grant of an account that cannot be
 * given that scope, which is marked.
 */
export const passPersonalToolGate = async (
  message: unknown,
  grant: BearerGrant | null,
): Promise<GatedMessage> => {
  const scope = scopeAskedBy(message);
  if (scope === null) return {};
  if (!grant) return { refusal: refuseWithoutSignIn() };
  const judged = await judgeScope(scope, grant);
  if ("refusal" in judged) return judged;

  // A disconnect can arrive while the body is still on its way.
  const endedRefusal = await refuseEndedGrant(grant.id);
  if (endedRefusal) return { refusal: endedRefusal };

  const person = { grantId: grant.id, userId: grant.userId, ...judged.marker };
  return { authInfo: toAuthInfo(person) };
};
