// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { SubmissionError } from "@/server/submissions/submission-core";

const {
  requireSessionRole,
  getSubmission,
  createOrReplaceSubmission,
  updateSubmissionDescription,
} = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  getSubmission: vi.fn(),
  createOrReplaceSubmission: vi.fn(),
  updateSubmissionDescription: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/submissions/submission-service", () => ({
  getSubmission,
  createOrReplaceSubmission,
  updateSubmissionDescription,
}));

import { GET, PATCH, PUT } from "./route";

const candidateSession = {
  user: { id: "stud_1", role: "candidate", email: "stud@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeContext = () => ({
  params: Promise.resolve({ competitionId: "comp_1", registrationId: "reg_1" }),
});

const SENT_AT = "2026-06-15T00:00:00.000Z";

const submissionRecord = {
  id: "sub_1",
  registrationId: "reg_1",
  submittedById: "stud_2",
  fileName: "report.pdf",
  fileKey: "submissions/reg_1/abc",
  fileSizeBytes: 1024,
  fileMimeType: "application/pdf",
  description: "Catatan",
  descriptionById: "stud_3",
  version: 1,
  submittedAt: new Date(SENT_AT),
  updatedAt: new Date(SENT_AT),
};

// The keys a candidate is told of a submission.
const ANSWER_KEYS = ["description", "fileErased", "fileName", "submittedAt", "version"];

// What a page sends back with an edit.
const seen = { version: 1, submittedAt: SENT_AT, shownDescription: "Catatan" };

const getRequest = () =>
  new Request("http://localhost/api/v1/competitions/comp_1/registrations/reg_1/submission");

const putRequest = (body: unknown, raw?: string) =>
  new Request("http://localhost/api/v1/competitions/comp_1/registrations/reg_1/submission", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: raw ?? JSON.stringify(body),
  });

const patchRequest = (body: unknown, headers: Record<string, string> = {}, raw?: string) =>
  new Request("http://localhost/api/v1/competitions/comp_1/registrations/reg_1/submission", {
    method: "PATCH",
    headers: { "content-type": "application/json", ...headers },
    body: raw ?? JSON.stringify(body),
  });

describe("GET submission", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 200 with the submission", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    getSubmission.mockResolvedValue(submissionRecord);
    const res = await GET(getRequest() as never, makeContext());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(Object.keys(body.submission).sort()).toEqual(ANSWER_KEYS);
  });

  it("returns 200 with null when no submission exists", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    getSubmission.mockResolvedValue(null);
    const res = await GET(getRequest() as never, makeContext());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.submission).toBeNull();
  });

  it("returns 401 when unauthenticated", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("unauthenticated", 401, ""));
    const res = await GET(getRequest() as never, makeContext());
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-candidate", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("forbidden", 403, ""));
    const res = await GET(getRequest() as never, makeContext());
    expect(res.status).toBe(403);
  });

  it("returns 404 when the registration is inaccessible", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    getSubmission.mockRejectedValue(
      new SubmissionError("submission_registration_not_found", "not found"),
    );
    const res = await GET(getRequest() as never, makeContext());
    const body = await res.json();
    expect(res.status).toBe(404);
    expect(body.error.code).toBe("submission_registration_not_found");
  });

  it("returns 409 when the registration is cancelled", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    getSubmission.mockRejectedValue(
      new SubmissionError("submission_registration_cancelled", "cancelled"),
    );
    const res = await GET(getRequest() as never, makeContext());
    expect(res.status).toBe(409);
  });
});

describe("PUT submission", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 200 with the recorded submission", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    createOrReplaceSubmission.mockResolvedValue(submissionRecord);
    const res = await PUT(
      putRequest({ fileKey: "submissions/reg_1/abc", fileName: "report.pdf" }) as never,
      makeContext(),
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(Object.keys(body.submission).sort()).toEqual(ANSWER_KEYS);
    expect(createOrReplaceSubmission).toHaveBeenCalled();
  });

  it("returns 400 on malformed JSON", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const res = await PUT(putRequest(undefined, "{not json") as never, makeContext());
    expect(res.status).toBe(400);
    expect(createOrReplaceSubmission).not.toHaveBeenCalled();
  });

  it("returns 422 submission_invalid_file_key when fileKey is missing", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const res = await PUT(putRequest({ fileName: "report.pdf" }) as never, makeContext());
    const body = await res.json();
    expect(res.status).toBe(422);
    expect(body.error.code).toBe("submission_invalid_file_key");
    expect(createOrReplaceSubmission).not.toHaveBeenCalled();
  });

  it("returns 422 when the submission window is closed", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    createOrReplaceSubmission.mockRejectedValue(
      new SubmissionError("submission_window_closed", "closed"),
    );
    const res = await PUT(
      putRequest({ fileKey: "submissions/reg_1/abc", fileName: "report.pdf" }) as never,
      makeContext(),
    );
    expect(res.status).toBe(422);
  });

  it("returns 401 when unauthenticated", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("unauthenticated", 401, ""));
    const res = await PUT(
      putRequest({ fileKey: "submissions/reg_1/abc", fileName: "report.pdf" }) as never,
      makeContext(),
    );
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-candidate", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("forbidden", 403, ""));
    const res = await PUT(
      putRequest({ fileKey: "submissions/reg_1/abc", fileName: "report.pdf" }) as never,
      makeContext(),
    );
    expect(res.status).toBe(403);
  });

  it("PUT passes the description to the service", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    createOrReplaceSubmission.mockResolvedValue(submissionRecord);
    await PUT(
      putRequest({
        fileKey: "submissions/reg_1/abc",
        fileName: "report.pdf",
        description: "Catatan",
        shownDescription: null,
      }) as never,
      makeContext(),
    );
    const metadata = createOrReplaceSubmission.mock.calls[0]?.[3];
    expect(metadata.textChange).toEqual({ description: "Catatan", shownDescription: null });
  });

  it("an upload without a text names none", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    createOrReplaceSubmission.mockResolvedValue(submissionRecord);
    await PUT(
      putRequest({ fileKey: "submissions/reg_1/abc", fileName: "report.pdf" }) as never,
      makeContext(),
    );
    const metadata = createOrReplaceSubmission.mock.calls[0]?.[3];
    expect(metadata).not.toHaveProperty("textChange");
  });

  it("a text without what the page showed asks for a reload", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const res = await PUT(
      putRequest({
        fileKey: "submissions/reg_1/abc",
        fileName: "report.pdf",
        description: "Catatan",
      }) as never,
      makeContext(),
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("submission_changed_since_seen");
    expect(createOrReplaceSubmission).not.toHaveBeenCalled();
  });
});

describe("PATCH submission", () => {
  afterEach(() => vi.clearAllMocks());

  it("PATCH refuses a mismatched X-Expected-User-Id before the service", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const res = await PATCH(
      patchRequest(
        { description: "Versi baru", ...seen },
        { "x-expected-user-id": "stud_2" },
      ) as never,
      makeContext(),
    );
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.error.code).toBe("session_user_mismatch");
    expect(updateSubmissionDescription).not.toHaveBeenCalled();
  });

  it("PATCH edits the description of the caller's submission", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    updateSubmissionDescription.mockResolvedValue({
      ...submissionRecord,
      description: "Versi baru",
    });
    const res = await PATCH(
      patchRequest(
        { description: "  Versi baru  ", ...seen },
        { "x-expected-user-id": "stud_1" },
      ) as never,
      makeContext(),
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(updateSubmissionDescription).toHaveBeenCalledWith("comp_1", "reg_1", "stud_1", {
      description: "Versi baru",
      seenVersion: 1,
      seenSubmittedAt: new Date(SENT_AT),
      seenDescription: "Catatan",
    });
    expect(Object.keys(body.submission).sort()).toEqual(ANSWER_KEYS);
    expect(body.submission.description).toBe("Versi baru");
  });

  it("PATCH refuses a description over 2,000 characters before the service", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const res = await PATCH(
      patchRequest(
        { description: "x".repeat(2001), ...seen },
        { "x-expected-user-id": "stud_1" },
      ) as never,
      makeContext(),
    );
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("submission_description_too_long");
    expect(updateSubmissionDescription).not.toHaveBeenCalled();
  });

  it("PATCH answers 400 on malformed JSON", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const res = await PATCH(patchRequest(undefined, {}, "{not json") as never, makeContext());
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("submission_invalid_payload");
    expect(updateSubmissionDescription).not.toHaveBeenCalled();
  });

  it("PATCH answers 409 for a submission that changed since it was read", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    updateSubmissionDescription.mockRejectedValue(
      new SubmissionError("submission_changed_since_seen", "changed"),
    );

    const res = await PATCH(patchRequest({ description: "Baru", ...seen }) as never, makeContext());

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("submission_changed_since_seen");
  });

  it("PATCH keeps the service's refusal", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);

    updateSubmissionDescription.mockRejectedValueOnce(
      new SubmissionError("submission_not_found", "No submission has been recorded"),
    );
    const notFound = await PATCH(
      patchRequest({ description: "Baru", ...seen }) as never,
      makeContext(),
    );
    expect(notFound.status).toBe(404);
    expect((await notFound.json()).error.code).toBe("submission_not_found");

    updateSubmissionDescription.mockRejectedValueOnce(
      new SubmissionError("submission_window_closed", "closed"),
    );
    const closed = await PATCH(
      patchRequest({ description: "Baru", ...seen }) as never,
      makeContext(),
    );
    expect(closed.status).toBe(422);
    expect((await closed.json()).error.code).toBe("submission_window_closed");
  });
});
