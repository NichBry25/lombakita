import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-clients");

export type ConnectedAppClient = {
  // The short name of the client in the addresses of this site.
  key: string;
  clientId: string;
  redirectUri: string;
  name: string;
  host: string;
};

// The outside apps a person can connect. Both addresses of a client are written here, so nothing is
// ever fetched from an app.
export const CONNECTED_APP_CLIENTS: readonly ConnectedAppClient[] = [
  {
    key: "claude",
    clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata",
    redirectUri: "https://claude.ai/api/mcp/auth_callback",
    name: "Claude",
    host: "claude.ai",
  },
];

export const findConnectedAppClient = (clientId: string): ConnectedAppClient | null =>
  CONNECTED_APP_CLIENTS.find((client) => client.clientId === clientId) ?? null;

export const findConnectedAppClientByKey = (key: string): ConnectedAppClient | null =>
  CONNECTED_APP_CLIENTS.find((client) => client.key === key) ?? null;
