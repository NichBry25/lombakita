// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { RegistrationDocumentError } from "@/server/registration-documents/registration-document-core";

const { requireSessionRole, deleteRequestDocumentFile, resolveRequestFileUrlForCandidate } =
  vi.hoisted(() => ({
    requireSessionRole: vi.fn(),
    deleteRequestDocumentFile: vi.fn(),
    resolveRequestFileUrlForCandidate: vi.fn(),
  }));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/registration-documents/registration-document-service", () => ({
  deleteRequestDocumentFile,
  resolveRequestFileUrlForCandidate,
}));

import { GET } from "./route";

const candidateSession = {
  user: { id: "stud_1", role: "candidate", email: "stud@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeContext = () => ({
  params: Promise.resolve({ requestId: "req_1", fileId: "file_1" }),
});

const getRequest = (query = "") =>
  new Request(`http://localhost/api/v1/me/document-requests/req_1/files/file_1${query}`);

describe("GET document request file", () => {
  afterEach(() => vi.clearAllMocks());

  it("GET returns the link for the signed-in candidate", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    resolveRequestFileUrlForCandidate.mockResolvedValue({ url: "https://r2.test/x" });

    const response = await GET(getRequest(), makeContext());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: "https://r2.test/x" });
    expect(resolveRequestFileUrlForCandidate).toHaveBeenCalledWith(
      "stud_1",
      "req_1",
      "file_1",
      "inline",
    );
  });

  it("GET passes an attachment request", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    resolveRequestFileUrlForCandidate.mockResolvedValue({ url: "https://r2.test/x" });

    await GET(getRequest("?disposition=attachment"), makeContext());

    expect(resolveRequestFileUrlForCandidate).toHaveBeenCalledWith(
      "stud_1",
      "req_1",
      "file_1",
      "attachment",
    );
  });

  it("GET answers 401 without a session and calls nothing", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("unauthenticated", 401, ""));

    const response = await GET(getRequest(), makeContext());

    expect(response.status).toBe(401);
    expect(resolveRequestFileUrlForCandidate).not.toHaveBeenCalled();
  });

  it("GET keeps the service's not-found refusals", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);

    resolveRequestFileUrlForCandidate.mockRejectedValue(
      new RegistrationDocumentError("document_request_not_found", 404, "Request not found"),
    );
    const requestMissing = await GET(getRequest(), makeContext());
    expect(requestMissing.status).toBe(404);
    expect((await requestMissing.json()).error.code).toBe("document_request_not_found");

    resolveRequestFileUrlForCandidate.mockRejectedValue(
      new RegistrationDocumentError("document_request_file_not_found", 404, "Document not found"),
    );
    const fileMissing = await GET(getRequest(), makeContext());
    expect(fileMissing.status).toBe(404);
    expect((await fileMissing.json()).error.code).toBe("document_request_file_not_found");
  });

  it("GET answers 503 when storage is unavailable", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    resolveRequestFileUrlForCandidate.mockRejectedValue(
      new RegistrationDocumentError(
        "document_request_storage_unavailable",
        503,
        "Document storage is unavailable",
      ),
    );

    const response = await GET(getRequest(), makeContext());

    expect(response.status).toBe(503);
  });
});
