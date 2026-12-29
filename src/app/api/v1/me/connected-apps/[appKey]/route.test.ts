// @vitest-environment node
//
// The disconnect, with the real session and access gates. Only the session source and the write are
// stand-ins.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";

const { getServerSession, disconnectConnectedApp, reportUnavailable } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  disconnectConnectedApp: vi.fn(),
  reportUnavailable: vi.fn(),
}));

vi.mock("next-auth", () => ({ getServerSession }));
vi.mock("@/server/auth/auth.config", () => ({ authOptions: {} }));
vi.mock("@/server/connected-apps/connected-app-list-service", () => ({ disconnectConnectedApp }));
vi.mock("@/server/connected-apps/connected-app-grant-service", () => ({
  reportUnavailableConnectedApps: reportUnavailable,
}));

import { DELETE } from "./route";

const sessionOf = (user: Record<string, unknown> = {}) => ({
  user: {
    id: "user-1",
    role: "candidate",
    verifiedRoles: ["candidate"],
    mfaStatus: "not_applicable",
    ...user,
  },
});

const disconnect = (
  appKey = "claude",
  headers: Record<string, string> = { "x-expected-user-id": "user-1" },
): Promise<Response> =>
  DELETE(
    new Request(`https://lombakita.local/api/v1/me/connected-apps/${appKey}`, {
      method: "DELETE",
      headers,
    }),
    { params: Promise.resolve({ appKey }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  getServerSession.mockResolvedValue(sessionOf());
});

describe("disconnecting an app", () => {
  it("ends the caller's connections to the app of the key", async () => {
    const response = await disconnect();

    expect(response.status).toBe(204);
    expect(disconnectConnectedApp.mock.calls).toEqual([
      ["user-1", CONNECTED_APP_CLIENTS[0]!.clientId],
    ]);
  });

  it.each([
    ["no session", null, 401],
    ["a suspended account", sessionOf({ suspendedAt: "2026-01-01T00:00:00Z" }), 403],
    ["an account that cannot be read", sessionOf({ accountStateUnavailable: true }), 503],
    [
      "staff without MFA",
      sessionOf({ role: "platform_ops", mfaStatus: "challenge_required" }),
      403,
    ],
  ])("refuses %s and ends nothing", async (_case, session, status) => {
    getServerSession.mockResolvedValue(session);

    const response = await disconnect();

    expect(response.status).toBe(status);
    expect(disconnectConnectedApp).not.toHaveBeenCalled();
  });

  it("refuses a request that names no account, and ends nothing", async () => {
    const response = await disconnect("claude", {});

    expect(response.status).toBe(409);
    expect(disconnectConnectedApp).not.toHaveBeenCalled();
  });

  it("refuses the request of another account's page, and ends nothing", async () => {
    const response = await disconnect("claude", { "x-expected-user-id": "user-2" });

    expect(response.status).toBe(409);
    expect(disconnectConnectedApp).not.toHaveBeenCalled();
  });

  it("answers a missing account exactly as a different one", async () => {
    const missing = await disconnect("claude", {});
    const different = await disconnect("claude", { "x-expected-user-id": "user-2" });

    expect(missing.status).toBe(different.status);
    expect(await missing.text()).toBe(await different.text());
  });

  it("does not know another key", async () => {
    const response = await disconnect("chatgpt");

    expect(response.status).toBe(404);
    expect(disconnectConnectedApp).not.toHaveBeenCalled();
  });

  it("answers 503 and reports it when the write fails", async () => {
    const failure = new Error("write failed");
    disconnectConnectedApp.mockRejectedValue(failure);

    const response = await disconnect();

    expect(response.status).toBe(503);
    expect(reportUnavailable).toHaveBeenCalledWith("connected_app_disconnect", failure);
  });
});
