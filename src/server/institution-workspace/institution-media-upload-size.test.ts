// @vitest-environment node

// The size of a logo or banner, from the route to the signed address.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { INSTITUTION_MEDIA_RULES } from "@/lib/media/institution-media-rules";
import { POST as bannerUploadUrl } from "@/app/api/v1/institutions/[institutionSlug]/profile/banner/upload-url/route";
import { POST as logoUploadUrl } from "@/app/api/v1/institutions/[institutionSlug]/profile/logo/upload-url/route";
import { generatePresignedPutUrl } from "@/server/storage/r2.client";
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
  requireAuthenticatedSession: vi.fn(async () => ({ user: { id: "usr_1", role: "recruiter" } })),
}));
vi.mock("@/server/redis/rate-limit", () => ({
  checkFixedWindowLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
}));

const OWNED_INSTITUTION = {
  institutionId: "inst_1",
  institutionSlug: "academy",
  institutionStatus: "active",
  institutionType: "university",
  membershipRole: "institution_owner",
  membershipStatus: "active",
};

beforeEach(() => {
  vi.clearAllMocks();
  getDb.mockReturnValue(selectOnlyDb([[OWNED_INSTITUTION]]));
});

describe.each([
  ["logo", logoUploadUrl],
  ["banner", bannerUploadUrl],
] as const)("the size declared for an institution %s", (kind, post) => {
  const { maxBytes } = INSTITUTION_MEDIA_RULES[kind];

  const ask = (sizeBytes: unknown) =>
    post(
      new Request(`http://localhost/api/v1/institutions/academy/profile/${kind}/upload-url`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mimeType: "image/png", sizeBytes }),
      }),
      { params: Promise.resolve({ institutionSlug: "academy" }) },
    );

  it.each([
    ["no size", undefined],
    ["0", 0],
    ["a fraction", 1.5],
    ["a text", "1024"],
    ["the limit plus one", maxBytes + 1],
  ])("asks for no address for %s", async (_case, sizeBytes) => {
    const response = await ask(sizeBytes);
    const body = await response.json();

    expect(generatePresignedPutUrl).not.toHaveBeenCalled();
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("institution_profile_invalid_value");
  });

  it("asks for the address for the limit itself", async () => {
    const response = await ask(maxBytes);

    expect(response.status).toBe(201);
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
