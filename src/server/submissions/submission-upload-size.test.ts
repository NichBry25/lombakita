// @vitest-environment node

// The size of a submission file, from the route to the signed address.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/v1/competitions/[competitionId]/registrations/[registrationId]/submission/upload-url/route";
import { generatePresignedPutUrl, listObjects } from "@/server/storage/r2.client";
import { SUBMISSIONS_MAX_FILE_SIZE_BYTES } from "@/server/submissions/submission-constants";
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
  requireSessionRole: vi.fn(async () => ({ user: { id: "stud_1", role: "candidate" } })),
}));
vi.mock("@/server/redis/rate-limit", () => ({
  checkFixedWindowLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
}));
vi.mock("@/server/competitions/competition-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/competitions/competition-access")>()),
  assertCompetitionNotFrozen: vi.fn(async () => undefined),
}));

const OPEN_REGISTRATION = {
  registrationId: "reg_1",
  competitionId: "comp_1",
  registrationType: "individual",
  registrationStatus: "confirmed",
  studentId: "stud_1",
  teamId: null,
  eventStartAt: new Date("2000-01-01T00:00:00.000Z"),
  eventEndAt: new Date("2999-01-01T00:00:00.000Z"),
  submissionClosesAt: new Date("2999-01-01T00:00:00.000Z"),
  competitionFrozenAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  getDb.mockReturnValue(selectOnlyDb([[OPEN_REGISTRATION]]));
});

const ask = (sizeBytes: unknown) =>
  POST(
    new Request(
      "http://localhost/api/v1/competitions/comp_1/registrations/reg_1/submission/upload-url",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileName: "report.pdf", sizeBytes }),
      },
    ),
    { params: Promise.resolve({ competitionId: "comp_1", registrationId: "reg_1" }) },
  );

describe("the size declared for a submission file", () => {
  it.each([
    ["no size", undefined, "submission_invalid_file_key"],
    ["0", 0, "submission_invalid_payload"],
    ["a fraction", 1.5, "submission_invalid_payload"],
    ["a text", "1024", "submission_invalid_payload"],
    ["the limit plus one", SUBMISSIONS_MAX_FILE_SIZE_BYTES + 1, "submission_invalid_payload"],
  ])("asks for no address and sweeps nothing for %s", async (_case, sizeBytes, code) => {
    const response = await ask(sizeBytes);
    const body = await response.json();

    expect(generatePresignedPutUrl).not.toHaveBeenCalled();
    expect(listObjects).not.toHaveBeenCalled();
    expect(body.error.code).toBe(code);
  });

  it("asks for the address and sweeps for the limit itself", async () => {
    const response = await ask(SUBMISSIONS_MAX_FILE_SIZE_BYTES);

    expect(response.status).toBe(200);
    expect(generatePresignedPutUrl).toHaveBeenCalledTimes(1);
    expect(listObjects).toHaveBeenCalledTimes(1);
  });

  it("signs the size into the address", async () => {
    const sentBytes = 1024;
    const response = await ask(sentBytes);
    const { uploadUrl } = await response.json();

    expect(readSignedHeaders(uploadUrl)).toContain("content-length");
    const [, , , signedBytes] = vi.mocked(generatePresignedPutUrl).mock.calls[0]!;
    expect(signedBytes).toBe(sentBytes);
    expect(sentBytes).not.toBe(SUBMISSIONS_MAX_FILE_SIZE_BYTES);
  });
});
