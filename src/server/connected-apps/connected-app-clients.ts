import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-clients");

export type ConnectedAppClient = {
  clientId: string;
  redirectUri: string;
  name: string;
  host: string;
};

// The outside apps a person can connect. Both addresses of a client are written here, so nothing is
// ever fetched from an app.
export const CONNECTED_APP_CLIENTS: readonly ConnectedAppClient[] = [
  {
    clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata",
    redirectUri: "https://claude.ai/api/mcp/auth_callback",
    name: "Claude",
    host: "claude.ai",
  },
];

export const findConnectedAppClient = (clientId: string): ConnectedAppClient | null =>
  CONNECTED_APP_CLIENTS.find((client) => client.clientId === clientId) ?? null;
