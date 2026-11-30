// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { ProfileCollectionError } from "@/server/user-profile/profile-collections-core";

const { requireAuthenticatedSession, importCvSections, checkFixedWindowLimit } = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  importCvSections: vi.fn(),
  checkFixedWindowLimit: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/user-profile/cv-import-service", () => ({
  importCvSections,
  readResumeProposal: vi.fn(),
  CvImportError: class CvImportError extends Error {
    public readonly code = "profile_import_invalid_payload";
  },
}));
vi.mock("@/server/redis/rate-limit", () => ({ checkFixedWindowLimit }));

import { POST } from "./route";

const session = {
  user: { id: "usr_1", role: "candidate", email: "kandidat@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeRequest = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/v1/users/me/profile/resume-import", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

beforeEach(() => {
  requireAuthenticatedSession.mockResolvedValue(session);
  importCvSections.mockResolvedValue(undefined);
});

afterEach(() => vi.clearAllMocks());

describe("POST users/me/profile/resume-import", () => {
  it("imports the sections of the session user and answers ok", async () => {
    const sections = { skills: [{ name: "Python" }] };

    const res = await POST(makeRequest(sections));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(importCvSections).toHaveBeenCalledWith("usr_1", sections);
  });

  it("refuses a mismatched session and does not call the service", async () => {
    const res = await POST(
      makeRequest({ skills: [{ name: "Python" }] }, { "x-expected-user-id": "usr_2" }),
    );

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("session_user_mismatch");
    expect(importCvSections).not.toHaveBeenCalled();
  });

  it("returns 401 when unauthenticated", async () => {
    requireAuthenticatedSession.mockRejectedValue(new AccessError("unauthenticated", 401, ""));

    const res = await POST(makeRequest({ skills: [{ name: "Python" }] }));

    expect(res.status).toBe(401);
    expect(importCvSections).not.toHaveBeenCalled();
  });

  it("answers 400 profile_import_invalid_payload for a body that is not JSON", async () => {
    const res = await POST(makeRequest("not json"));

    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("profile_import_invalid_payload");
    expect(importCvSections).not.toHaveBeenCalled();
  });

  it("answers the parser's code with 422 when an item is refused", async () => {
    importCvSections.mockRejectedValue(
      new ProfileCollectionError(
        "profile_collection_invalid_value",
        "endDate must be on or after startDate",
        {
          fields: ["endDate"],
        },
      ),
    );

    const res = await POST(makeRequest({ experiences: [{}] }));

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("profile_collection_invalid_value");
    expect(body.error.details).toEqual({ fields: ["endDate"] });
  });

  it("does not draw the upload budget", async () => {
    await POST(makeRequest({ skills: [{ name: "Python" }] }));

    expect(checkFixedWindowLimit).not.toHaveBeenCalled();
  });
});
