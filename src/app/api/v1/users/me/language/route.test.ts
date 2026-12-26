// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireAuthenticatedSession, saveAccountLanguage } = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  saveAccountLanguage: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({
  requireAuthenticatedSession,
}));

vi.mock("@/server/accounts/account-language-service", () => ({
  saveAccountLanguage,
}));

import { PUT } from "@/app/api/v1/users/me/language/route";

const sessionFixture = {
  user: { id: "user_1", role: "candidate", email: "user@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const putBody = (body: string, headers: Record<string, string> = {}) =>
  PUT(
    new Request("http://localhost/api/v1/users/me/language", {
      method: "PUT",
      headers: { "content-type": "application/json", ...headers },
      body,
    }) as never,
  );

beforeEach(() => {
  requireAuthenticatedSession.mockResolvedValue(sessionFixture);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("PUT /api/v1/users/me/language", () => {
  it("answers 401 without a session and saves nothing", async () => {
    requireAuthenticatedSession.mockRejectedValue(
      new AccessError("unauthenticated", 401, "Authentication required"),
    );

    const response = await putBody(JSON.stringify({ language: "en" }));

    expect(response.status).toBe(401);
    expect(saveAccountLanguage).not.toHaveBeenCalled();
  });

  it("answers 409 for a page rendered for another account and saves nothing", async () => {
    const response = await putBody(JSON.stringify({ language: "en" }), {
      "X-Expected-User-Id": "user_2",
    });
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("session_user_mismatch");
    expect(saveAccountLanguage).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown language", JSON.stringify({ language: "fr" })],
    ["a language that is no text", JSON.stringify({ language: 1 })],
    ["no language", JSON.stringify({})],
    ["a body that is no object", JSON.stringify("en")],
    ["a null body", "null"],
    ["a body that is no JSON", "{language:"],
    ["an empty body", ""],
  ])("answers 400 for %s and saves nothing", async (_case, sentBody) => {
    const response = await putBody(sentBody, { "X-Expected-User-Id": "user_1" });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe("account_language_invalid");
    expect(saveAccountLanguage).not.toHaveBeenCalled();
  });

  it.each(["id", "en"])("saves %s for the account of the session", async (language) => {
    const response = await putBody(JSON.stringify({ language, userId: "user_2" }), {
      "X-Expected-User-Id": "user_1",
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(saveAccountLanguage.mock.calls).toEqual([["user_1", language]]);
  });
});
