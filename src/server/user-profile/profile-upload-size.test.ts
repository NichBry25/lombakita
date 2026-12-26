// @vitest-environment node

// The size of a profile file, from the route to the signed address.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as avatarUploadUrl } from "@/app/api/v1/users/me/profile/uploads/avatar/upload-url/route";
import { POST as bannerUploadUrl } from "@/app/api/v1/users/me/profile/uploads/banner/upload-url/route";
import { POST as certificationUploadUrl } from "@/app/api/v1/users/me/profile/uploads/certifications/[entryId]/upload-url/route";
import { POST as resumeUploadUrl } from "@/app/api/v1/users/me/profile/uploads/resume/upload-url/route";
import { generatePresignedPutUrl } from "@/server/storage/r2.client";
import { PROFILE_FILE_RULES } from "@/server/user-profile/profile-files-core";
import { readSignedHeaders } from "@/test/r2-signing";
import { selectOnlyDb } from "@/test/select-only-db";

const { getDb } = vi.hoisted(() => ({ getDb: vi.fn() }));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/config/env.server", async () => ({
  serverEnv: (await import("@/test/r2-signing")).FAKE_R2_ENV,
}));
vi.mock("@/server/storage/r2.client", async (importOriginal) =>
  (await import("@/test/r2-signing")).spyOnSigningClient(await importOriginal()),
);
vi.mock("@/server/db/client", () => ({ getDb }));
vi.mock("@/server/auth/session", () => ({
  requireAuthenticatedSession: vi.fn(async () => ({ user: { id: "usr_1", role: "candidate" } })),
}));
vi.mock("@/server/redis/rate-limit", () => ({
  checkFixedWindowLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
}));

beforeEach(() => {
  vi.clearAllMocks();
  getDb.mockReturnValue(selectOnlyDb([[{ id: "cert_1" }]]));
});

const certification = (request: Request) =>
  certificationUploadUrl(request, { params: Promise.resolve({ entryId: "cert_1" }) });

describe.each([
  ["avatar", "image/png", "me.png", avatarUploadUrl],
  ["banner", "image/png", "cover.png", bannerUploadUrl],
  ["resume", "application/pdf", "cv.pdf", resumeUploadUrl],
  ["certification", "application/pdf", "proof.pdf", certification],
] as const)("the size declared for a profile %s", (kind, mimeType, fileName, post) => {
  const { maxBytes } = PROFILE_FILE_RULES[kind];

  const ask = (sizeBytes: unknown) =>
    post(
      new Request("http://localhost/api/v1/users/me/profile/uploads/upload-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileName, mimeType, sizeBytes }),
      }),
    );

  it.each([
    ["no size", undefined, "profile_file_invalid_payload"],
    ["0", 0, "profile_file_invalid_payload"],
    ["a fraction", 1.5, "profile_file_invalid_payload"],
    ["a text", "1024", "profile_file_invalid_payload"],
    ["the limit plus one", maxBytes + 1, "profile_file_too_large"],
  ])("asks for no address for %s", async (_case, sizeBytes, code) => {
    const response = await ask(sizeBytes);
    const body = await response.json();

    expect(generatePresignedPutUrl).not.toHaveBeenCalled();
    expect(body.error.code).toBe(code);
  });

  it("asks for the address for the limit itself", async () => {
    const response = await ask(maxBytes);

    expect(response.status).toBe(200);
    expect(generatePresignedPutUrl).toHaveBeenCalledTimes(1);
  });

  it("signs the size into the address", async () => {
    const sentBytes = 1024;
    const response = await ask(sentBytes);
    const { uploadUrl } = await response.json();

    expect(readSignedHeaders(uploadUrl)).toContain("content-length");
    const [, , , signedBytes] = vi.mocked(generatePresignedPutUrl).mock.calls[0]!;
    expect(signedBytes).toBe(sentBytes);
    expect(sentBytes).not.toBe(maxBytes);
  });
});
