import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/personal-tool-gate");

import { isSpecType, type AuthInfo } from "@modelcontextprotocol/server";
import {
  type BearerGrant,
  refuseEndedGrant,
  refuseMissingScope,
  refuseWithoutSignIn,
} from "@/server/connected-apps/connected-app-bearer";
import { isToolDisabled } from "@/server/mcp/disabled-tools";
import { MCP_TOOLS, MCP_TOOL_NAMES } from "@/server/mcp/mcp-tools";

/** The person an app acts for in one tool call. */
export type ToolPerson = { grantId: string; userId: string };

// The scope that the tool of a well-formed tool call asks for. Null for every other message and for
// a tool that is switched off, so nobody is asked to sign in for a tool that will not answer.
const scopeAskedBy = (message: unknown) => {
  if (!isSpecType.CallToolRequest(message)) return null;
  const tool = MCP_TOOLS.find((candidate) => candidate.name === message.params.name);
  if (!tool || isToolDisabled(tool.name, MCP_TOOL_NAMES)) return null;
  return tool.requiredScope;
};

// The access token itself is never handed on.
const toAuthInfo = ({ id, userId }: BearerGrant): AuthInfo => {
  const person: ToolPerson = { grantId: id, userId };
  return { token: "", clientId: "", scopes: [], extra: person };
};

/** Reads back what the gate handed to the library. Null when it handed on nobody. */
export const toolPersonOf = (authInfo: AuthInfo | undefined): ToolPerson | null =>
  (authInfo?.extra as ToolPerson | undefined) ?? null;

export type GatedMessage = { refusal: Response } | { authInfo?: AuthInfo };

/**
 * Lets a message through to the library. A call of a tool that needs a person goes through only
 * with a grant that holds the tool's scope and is still live.
 */
export const passPersonalToolGate = async (
  message: unknown,
  grant: BearerGrant | null,
): Promise<GatedMessage> => {
  const scope = scopeAskedBy(message);
  if (scope === null) return {};
  if (!grant) return { refusal: refuseWithoutSignIn() };
  if (!grant.scopes.includes(scope)) return { refusal: refuseMissingScope(grant.scopes, scope) };

  // A disconnect can arrive while the body is still on its way.
  const endedRefusal = await refuseEndedGrant(grant.id);
  if (endedRefusal) return { refusal: endedRefusal };

  return { authInfo: toAuthInfo(grant) };
};
