// @vitest-environment node

// The size of a verification document, from the route to the signed address.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/v1/institutions/[institutionSlug]/verification/submit/route";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { VERIFICATION_FILE_MAX_BYTES } from "@/server/institution-verification/verification-requirements";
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
  requireSessionRole: vi.fn(async () => ({ user: { id: "usr_1", role: "recruiter" } })),
}));
vi.mock("@/server/redis/rate-limit", () => ({
  checkFixedWindowLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
}));

const OWNED_COMPANY = {
  institutionId: "inst_1",
  institutionType: "company",
  verificationStatus: "pending_verification",
  tickPath: null,
  nameProofDueAt: null,
  membershipId: "mem_1",
};

// The reads answer in the order the service makes them: the owner lookup, the institution under the
// lock, then the requests awaiting review.
const submissionDb = () => {
  const reads = selectOnlyDb([[OWNED_COMPANY], [OWNED_COMPANY], []]);
  const insert = () => ({
    values: () => ({
      returning: async () => [{ id: "sub_1" }],
      then: (resolve: (value: unknown) => unknown) => Promise.resolve([]).then(resolve),
    }),
  });
  const db = {
    ...reads,
    insert,
    execute: async () => [],
    transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
  };
  return db;
};

beforeEach(() => {
  vi.clearAllMocks();
  getDb.mockReturnValue(submissionDb());
});

const documentOf = (documentType: string, fileSizeBytes: unknown) => ({
  documentType,
  originalFileName: `${documentType}.pdf`,
  contentType: "application/pdf",
  fileSizeBytes,
});

const ask = (firstSizeBytes: unknown) =>
  POST(
    new Request("http://localhost/api/v1/institutions/academy/verification/submit", {
      method: "POST",
      headers: { "content-type": "application/json", [SESSION_USER_HEADER]: "usr_1" },
      body: JSON.stringify({
        documents: [documentOf("npwp", firstSizeBytes), documentOf("nib", 1024)],
      }),
    }),
    { params: Promise.resolve({ institutionSlug: "academy" }) },
  );

describe("the size declared for a verification document", () => {
  it.each([
    ["no size", undefined, 400, "invalid_payload"],
    ["0", 0, 400, "invalid_payload"],
    ["a fraction", 1.5, 400, "invalid_payload"],
    ["a text", "1024", 400, "invalid_payload"],
    ["the limit plus one", VERIFICATION_FILE_MAX_BYTES + 1, 422, "verification_document_too_large"],
  ])("asks for no address for %s", async (_case, sizeBytes, status, code) => {
    const response = await ask(sizeBytes);
    const body = await response.json();

    expect(generatePresignedPutUrl).not.toHaveBeenCalled();
    expect(response.status).toBe(status);
    expect(body.error.code).toBe(code);
  });

  it("asks for each address for the limit itself", async () => {
    const response = await ask(VERIFICATION_FILE_MAX_BYTES);

    expect(response.status).toBe(201);
    expect(generatePresignedPutUrl).toHaveBeenCalledTimes(2);
  });

  it("signs the size of each document into its address", async () => {
    const response = await ask(2048);
    const { documents } = await response.json();

    for (const { uploadUrl } of documents) {
      expect(readSignedHeaders(uploadUrl)).toContain("content-length");
    }
    expect(vi.mocked(generatePresignedPutUrl).mock.calls.map((call) => call[3])).toEqual([
      2048, 1024,
    ]);
  });
});
