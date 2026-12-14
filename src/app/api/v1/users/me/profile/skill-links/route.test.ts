// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileCollectionError } from "@/server/user-profile/profile-collections-core";

const { requireAuthenticatedSession, linkSkillToItem, unlinkSkillFromItem } = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  linkSkillToItem: vi.fn(),
  unlinkSkillFromItem: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/user-profile/profile-collections-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/user-profile/profile-collections-service")>()),
  linkSkillToItem,
  unlinkSkillFromItem,
}));

import { DELETE, POST } from "./route";

const session = {
  user: { id: "usr_1", role: "candidate", email: "kandidat@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const linkBody = { skillId: "s1", kind: "experience", itemId: "e1" };

const makeRequest = (method: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/v1/users/me/profile/skill-links", {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  requireAuthenticatedSession.mockResolvedValue(session);
  linkSkillToItem.mockResolvedValue(undefined);
  unlinkSkillFromItem.mockResolvedValue(undefined);
});

afterEach(() => vi.clearAllMocks());

describe("skill-links route", () => {
  it("POST refuses a mismatched X-Expected-User-Id before the service", async () => {
    const res = await POST(makeRequest("POST", linkBody, { "x-expected-user-id": "usr_2" }));

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("session_user_mismatch");
    expect(linkSkillToItem).not.toHaveBeenCalled();
  });

  it("DELETE refuses a mismatched X-Expected-User-Id before the service", async () => {
    const res = await DELETE(makeRequest("DELETE", linkBody, { "x-expected-user-id": "usr_2" }));

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("session_user_mismatch");
    expect(unlinkSkillFromItem).not.toHaveBeenCalled();
  });

  it("POST and DELETE act for the session user", async () => {
    const linked = await POST(makeRequest("POST", linkBody, { "x-expected-user-id": "usr_1" }));
    expect(linked.status).toBe(200);
    expect(await linked.json()).toEqual({ linked: true });
    expect(linkSkillToItem).toHaveBeenCalledWith("usr_1", linkBody);

    const unlinked = await DELETE(
      makeRequest("DELETE", linkBody, { "x-expected-user-id": "usr_1" }),
    );
    expect(unlinked.status).toBe(200);
    expect(await unlinked.json()).toEqual({ linked: false });
    expect(unlinkSkillFromItem).toHaveBeenCalledWith("usr_1", linkBody);
  });

  it("a body with another kind is refused", async () => {
    const res = await POST(makeRequest("POST", { ...linkBody, kind: "education" }));

    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("profile_collection_invalid_value");
    expect(body.error.details).toEqual({ fields: ["kind"] });
    expect(linkSkillToItem).not.toHaveBeenCalled();
  });

  it("a refusal of the service keeps its status", async () => {
    linkSkillToItem.mockRejectedValue(
      new ProfileCollectionError("profile_collection_not_found", "Entry not found"),
    );

    const res = await POST(makeRequest("POST", linkBody));

    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("profile_collection_not_found");
  });
});
