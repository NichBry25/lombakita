// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { ProfileFileError } from "@/server/user-profile/profile-files-core";

const {
  requireAuthenticatedSession,
  readResumeProposal,
  importCvSections,
  generateResumeUploadUrl,
  checkFixedWindowLimit,
} = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  readResumeProposal: vi.fn(),
  importCvSections: vi.fn(),
  generateResumeUploadUrl: vi.fn(),
  checkFixedWindowLimit: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/user-profile/cv-import-service", () => ({
  readResumeProposal,
  importCvSections,
  CvImportError: class CvImportError extends Error {
    public readonly code = "profile_import_invalid_payload";
  },
}));
vi.mock("@/server/user-profile/profile-files-service", () => ({ generateResumeUploadUrl }));
vi.mock("@/server/redis/rate-limit", () => ({ checkFixedWindowLimit }));

import { POST } from "./route";
import { POST as POST_UPLOAD_URL } from "../upload-url/route";

const session = {
  user: { id: "usr_1", role: "candidate", email: "kandidat@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeRequest = (init: RequestInit = {}) =>
  new Request("http://localhost/api/v1/users/me/profile/uploads/resume/reading", {
    method: "POST",
    ...init,
  });

beforeEach(() => {
  requireAuthenticatedSession.mockResolvedValue(session);
  readResumeProposal.mockResolvedValue({ skills: [{ name: "Python" }] });
  checkFixedWindowLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
});

afterEach(() => vi.clearAllMocks());

describe("POST users/me/profile/uploads/resume/reading", () => {
  it("reads only the session user's resume and writes nothing", async () => {
    const res = await POST(
      makeRequest({
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileKey: "resumes/usr_2/someone-elses-file" }),
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ proposal: { skills: [{ name: "Python" }] } });
    expect(readResumeProposal).toHaveBeenCalledTimes(1);
    expect(readResumeProposal).toHaveBeenCalledWith("usr_1");
    expect(importCvSections).not.toHaveBeenCalled();
  });

  it("answers an empty proposal when nothing was found", async () => {
    readResumeProposal.mockResolvedValue({});

    const res = await POST(makeRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ proposal: {} });
  });

  it("answers 404 profile_resume_not_found when no resume is stored", async () => {
    readResumeProposal.mockRejectedValue(
      new ProfileFileError("profile_resume_not_found", "No resume has been uploaded"),
    );

    const res = await POST(makeRequest());

    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("profile_resume_not_found");
  });

  it("answers 422 profile_resume_signature_mismatch when the stored bytes are not the declared type", async () => {
    readResumeProposal.mockRejectedValue(
      new ProfileFileError(
        "profile_resume_signature_mismatch",
        "Berkas CV tidak sesuai dengan jenisnya.",
      ),
    );

    const res = await POST(makeRequest());

    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("profile_resume_signature_mismatch");
  });

  it("refuses a mismatched session without reading the resume", async () => {
    const res = await POST(makeRequest({ headers: { "x-expected-user-id": "usr_2" } }));

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("session_user_mismatch");
    expect(readResumeProposal).not.toHaveBeenCalled();
  });

  it("returns 401 when unauthenticated", async () => {
    requireAuthenticatedSession.mockRejectedValue(new AccessError("unauthenticated", 401, ""));

    const res = await POST(makeRequest());

    expect(res.status).toBe(401);
    expect(readResumeProposal).not.toHaveBeenCalled();
  });

  it("draws the shared upload budget and reads nothing for a request it refuses", async () => {
    checkFixedWindowLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 42 });

    const res = await POST(makeRequest());

    expect(res.status).toBe(429);
    expect(checkFixedWindowLimit).toHaveBeenCalledWith(
      expect.objectContaining({ key: "rl:upload-url:usr_1" }),
    );
    expect(readResumeProposal).not.toHaveBeenCalled();
  });
});

describe("POST users/me/profile/uploads/resume/upload-url — which files are accepted", () => {
  const uploadUrlRequest = (fileName: string, mimeType: string) =>
    new Request("http://localhost/api/v1/users/me/profile/uploads/resume/upload-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileName, mimeType, sizeBytes: 1024 }),
    });

  it("refuses a .doc with profile_resume_doc_unsupported", async () => {
    const res = await POST_UPLOAD_URL(uploadUrlRequest("cv.doc", "application/msword"));

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("profile_resume_doc_unsupported");
    expect(body.error.message).toBe("Simpan ulang sebagai .docx atau PDF.");
    expect(generateResumeUploadUrl).not.toHaveBeenCalled();
  });

  it("refuses a file named .doc whatever type the browser declares", async () => {
    const res = await POST_UPLOAD_URL(uploadUrlRequest("cv.DOC", "application/octet-stream"));

    expect((await res.json()).error.code).toBe("profile_resume_doc_unsupported");
    expect(generateResumeUploadUrl).not.toHaveBeenCalled();
  });

  it("mints a grant for a .docx", async () => {
    generateResumeUploadUrl.mockResolvedValue({
      uploadUrl: "https://signed.example/put",
      fileKey: "resumes/usr_1/uuid",
      expiresAt: new Date(),
    });
    const docxType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

    const res = await POST_UPLOAD_URL(uploadUrlRequest("cv.docx", docxType));

    expect(res.status).toBe(200);
    expect(generateResumeUploadUrl).toHaveBeenCalledWith("usr_1", {
      fileName: "cv.docx",
      mimeType: docxType,
      sizeBytes: 1024,
    });
  });
});

describe("the reading route limits", () => {
  it("the reading route allows 60 seconds", async () => {
    const routeModule = await import("./route");

    expect(routeModule.maxDuration).toBe(60);
  });
});
