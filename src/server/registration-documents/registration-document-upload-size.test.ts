// @vitest-environment node

// The size of a requested document, from the route to the signed address.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/v1/me/document-requests/[requestId]/files/route";
import { VERIFICATION_DOCUMENT_MAX_BYTES } from "@/lib/recruiter-verification/verification-document";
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
  requireSessionRole: vi.fn(async () => ({ user: { id: "u_a", role: "candidate" } })),
}));
vi.mock("@/server/redis/rate-limit", () => ({
  checkFixedWindowLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
}));
vi.mock("@/server/competitions/competition-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/competitions/competition-access")>()),
  assertCompetitionNotFrozen: vi.fn(async () => undefined),
}));

const OPEN_REQUEST = {
  id: "req_1",
  registrationId: "reg_a",
  competitionId: "comp_1",
  status: "requested",
  dueAt: new Date("2999-01-01T00:00:00.000Z"),
  registrationStatus: "confirmed",
  eventStartAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  getDb.mockReturnValue(selectOnlyDb([[OPEN_REQUEST], []]));
});

const ask = (fileSizeBytes: unknown) =>
  POST(
    new Request("http://localhost/api/v1/me/document-requests/req_1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        originalFileName: "kartu.jpg",
        contentType: "image/jpeg",
        fileSizeBytes,
      }),
    }),
    { params: Promise.resolve({ requestId: "req_1" }) },
  );

describe("the size declared for a requested document", () => {
  it.each([
    ["no size", undefined, "document_request_invalid_value"],
    ["0", 0, "document_request_file_invalid"],
    ["a fraction", 1.5, "document_request_invalid_value"],
    ["a text", "1024", "document_request_invalid_value"],
    ["the limit plus one", VERIFICATION_DOCUMENT_MAX_BYTES + 1, "document_request_file_too_large"],
  ])("asks for no address for %s", async (_case, fileSizeBytes, code) => {
    const response = await ask(fileSizeBytes);
    const body = await response.json();

    expect(generatePresignedPutUrl).not.toHaveBeenCalled();
    expect(body.error.code).toBe(code);
  });

  it("asks for the address for the limit itself", async () => {
    const response = await ask(VERIFICATION_DOCUMENT_MAX_BYTES);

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
    expect(sentBytes).not.toBe(VERIFICATION_DOCUMENT_MAX_BYTES);
  });
});
