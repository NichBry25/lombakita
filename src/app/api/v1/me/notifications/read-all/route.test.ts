// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireAuthenticatedSession, markAllNotificationsAsRead } = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  markAllNotificationsAsRead: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/notifications/notification-service", () => ({ markAllNotificationsAsRead }));

import { POST } from "./route";

const session = (id: string) => ({
  user: { id, role: "candidate", email: `${id}@example.com` },
  expires: new Date(Date.now() + 60_000).toISOString(),
});

const makeRequest = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/v1/me/notifications/read-all", { method: "POST", headers });

describe("POST /api/v1/me/notifications/read-all", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 401 when unauthenticated and marks nothing", async () => {
    requireAuthenticatedSession.mockRejectedValue(new AccessError("unauthenticated", 401, ""));

    const res = await POST(makeRequest());

    expect(res.status).toBe(401);
    expect(markAllNotificationsAsRead).not.toHaveBeenCalled();
  });

  it("marks the notifications of the signed-in account and returns how many", async () => {
    requireAuthenticatedSession.mockResolvedValue(session("user_1"));
    markAllNotificationsAsRead.mockResolvedValue({ markedCount: 3 });

    const res = await POST(makeRequest({ "x-expected-user-id": "user_1" }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, markedCount: 3 });
    expect(markAllNotificationsAsRead).toHaveBeenCalledWith("user_1", expect.anything());
  });

  it("returns 409 when the expected-user header disagrees with the session and marks nothing", async () => {
    requireAuthenticatedSession.mockResolvedValue(session("user_1"));

    const res = await POST(makeRequest({ "x-expected-user-id": "user_2" }));

    expect(res.status).toBe(409);
    expect(markAllNotificationsAsRead).not.toHaveBeenCalled();
  });
});
