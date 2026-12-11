// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileCollectionError } from "@/server/user-profile/profile-collections-core";

const { requireAuthenticatedSession, reorderSkills } = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  reorderSkills: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/user-profile/profile-collections-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/user-profile/profile-collections-service")>()),
  reorderSkills,
}));

import { PUT } from "./route";

const session = {
  user: { id: "usr_1", role: "candidate", email: "kandidat@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeRequest = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/v1/users/me/profile/skill-order", {
    method: "PUT",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  requireAuthenticatedSession.mockResolvedValue(session);
  reorderSkills.mockResolvedValue(undefined);
});

afterEach(() => vi.clearAllMocks());

describe("PUT users/me/profile/skill-order", () => {
  it("PUT refuses a mismatched X-Expected-User-Id before the service", async () => {
    const res = await PUT(makeRequest({ skillIds: ["s1"] }, { "x-expected-user-id": "usr_2" }));

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("session_user_mismatch");
    expect(reorderSkills).not.toHaveBeenCalled();
  });

  it("PUT saves the order of the session user", async () => {
    const res = await PUT(
      makeRequest({ skillIds: ["s2", "s1"] }, { "x-expected-user-id": "usr_1" }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(reorderSkills).toHaveBeenCalledWith("usr_1", { skillIds: ["s2", "s1"] });
  });

  it("PUT refuses a body without a list", async () => {
    const res = await PUT(makeRequest({ skillIds: "s1" }));

    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("profile_collection_invalid_payload");
    expect(reorderSkills).not.toHaveBeenCalled();
  });

  it("PUT refuses more than 1000 ids before the service", async () => {
    const skillIds = Array.from({ length: 1001 }, (_, index) => `s${index + 1}`);

    const res = await PUT(makeRequest({ skillIds }, { "x-expected-user-id": "usr_1" }));

    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("profile_collection_invalid_value");
    expect(body.error.details).toEqual({ fields: ["skillIds"] });
    expect(reorderSkills).not.toHaveBeenCalled();
  });

  it("PUT refuses an id longer than 120 characters before the service", async () => {
    const res = await PUT(
      makeRequest({ skillIds: ["x".repeat(121)] }, { "x-expected-user-id": "usr_1" }),
    );

    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("profile_collection_invalid_value");
    expect(body.error.details).toEqual({ fields: ["skillIds"] });
    expect(reorderSkills).not.toHaveBeenCalled();
  });

  it("PUT passes exactly 1000 ids of up to 120 characters", async () => {
    const skillIds = [
      "x".repeat(120),
      ...Array.from({ length: 999 }, (_, index) => `s${index + 2}`),
    ];

    const res = await PUT(makeRequest({ skillIds }, { "x-expected-user-id": "usr_1" }));

    expect(res.status).toBe(200);
    expect(reorderSkills).toHaveBeenCalledWith("usr_1", { skillIds });
  });

  it("PUT keeps the service's refusal", async () => {
    reorderSkills.mockRejectedValue(
      new ProfileCollectionError(
        "profile_collection_invalid_value",
        "skillIds must list each of your skills exactly once",
        { fields: ["skillIds"] },
      ),
    );

    const res = await PUT(makeRequest({ skillIds: ["s1"] }));

    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("profile_collection_invalid_value");
  });
});
