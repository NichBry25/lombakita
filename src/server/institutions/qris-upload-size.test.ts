// @vitest-environment node

// The size of a QRIS image, from the route to the signed address.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/v1/institutions/[institutionSlug]/payment-instructions/qris-upload-url/route";
import { QRIS_MAX_BYTES } from "@/lib/finance/qris-file";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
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

const ask = (sizeBytes: unknown) =>
  POST(
    new Request(
      "http://localhost/api/v1/institutions/academy/payment-instructions/qris-upload-url",
      {
        method: "POST",
        headers: { "content-type": "application/json", [SESSION_USER_HEADER]: "usr_1" },
        body: JSON.stringify({ fileName: "qris.png", sizeBytes }),
      },
    ),
    { params: Promise.resolve({ institutionSlug: "academy" }) },
  );

describe("the size declared for a QRIS image", () => {
  it.each([
    ["no size", undefined, "payment_instructions_qris_size_invalid"],
    ["0", 0, "payment_instructions_qris_size_invalid"],
    ["a fraction", 1.5, "payment_instructions_qris_size_invalid"],
    ["a text", "1024", "payment_instructions_qris_size_invalid"],
    ["the limit plus one", QRIS_MAX_BYTES + 1, "payment_instructions_qris_too_large"],
  ])("asks for no address for %s", async (_case, sizeBytes, code) => {
    const response = await ask(sizeBytes);
    const body = await response.json();

    expect(generatePresignedPutUrl).not.toHaveBeenCalled();
    expect(response.status).toBe(422);
    expect(body.error.code).toBe(code);
  });

  it("asks for the address for the limit itself", async () => {
    const response = await ask(QRIS_MAX_BYTES);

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
    expect(sentBytes).not.toBe(QRIS_MAX_BYTES);
  });
});
