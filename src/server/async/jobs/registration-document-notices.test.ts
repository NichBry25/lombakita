// @vitest-environment node
//
// The inbox row of each document notice points at the recipient's own registration in the cabang
// the notice is about, and a failing inbox write never stops the email.

import { afterEach, describe, expect, it, vi } from "vitest";

const {
  mockGetDb,
  mockWriteNotification,
  mockSendRegistrationDocumentRequestedEmail,
  mockSendRegistrationDocumentsRequestedEmail,
  mockSendRegistrationDocumentReviewedEmail,
} = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
  mockWriteNotification: vi.fn(),
  mockSendRegistrationDocumentRequestedEmail: vi.fn(),
  mockSendRegistrationDocumentsRequestedEmail: vi.fn(),
  mockSendRegistrationDocumentReviewedEmail: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
// Only the throwing primitive is mocked, so the real inbox writers run.
vi.mock("@/server/notifications/notification-service", () => ({
  writeNotification: mockWriteNotification,
}));
vi.mock("@/server/notifications/notification-email", () => ({
  sendRegistrationDocumentRequestedEmail: mockSendRegistrationDocumentRequestedEmail,
  sendRegistrationDocumentsRequestedEmail: mockSendRegistrationDocumentsRequestedEmail,
  sendRegistrationDocumentReviewedEmail: mockSendRegistrationDocumentReviewedEmail,
}));

import {
  processRegistrationDocumentRequestedJob,
  type RegistrationDocumentRequestedJob,
} from "./registration-document-requested";
import {
  processRegistrationDocumentsRequestedJob,
  type RegistrationDocumentsRequestedJob,
} from "./registration-documents-requested";
import {
  processRegistrationDocumentReviewedJob,
  type RegistrationDocumentReviewedJob,
} from "./registration-document-reviewed";

// Each select() shifts the next canned result.
function makeDb(queue: unknown[][]) {
  return {
    select: () => {
      const rows = queue.shift() ?? [];
      const chain: Record<string, unknown> = {
        from: () => chain,
        where: () => chain,
        limit: () => Promise.resolve(rows),
      };
      return chain;
    },
  };
}

const RECIPIENT_ROWS = [[{ email: "peserta@seed.lombakita.local", language: "id" }]];

const requestedJob = (): RegistrationDocumentRequestedJob =>
  ({
    id: "job_requested",
    data: {
      requestId: "req_1",
      userId: "u_1",
      competitionTitle: "Lomba Uji",
      institutionName: "Kampus Uji",
      title: "KTP",
      instructions: null,
      dueAtIso: "2026-12-20T10:00:00.000Z",
      epoch: 1,
    },
  }) as unknown as RegistrationDocumentRequestedJob;

const listJob = (): RegistrationDocumentsRequestedJob =>
  ({
    id: "job_list",
    data: {
      registrationId: "reg_1",
      userId: "u_1",
      competitionTitle: "Lomba Uji",
      institutionName: "Kampus Uji",
      titles: ["KTP", "Kartu pelajar"],
      dueAtIso: "2026-12-20T10:00:00.000Z",
    },
  }) as unknown as RegistrationDocumentsRequestedJob;

const reviewedJob = (): RegistrationDocumentReviewedJob =>
  ({
    id: "job_reviewed",
    data: {
      requestId: "req_1",
      userId: "u_1",
      competitionTitle: "Lomba Uji",
      title: "KTP",
      outcome: "rejected",
      reviewNote: "Foto buram",
      dueAtIso: null,
      epoch: 1,
    },
  }) as unknown as RegistrationDocumentReviewedJob;

describe("registration document notices", () => {
  afterEach(() => vi.clearAllMocks());

  it("a document request notice links the recipient's row in the request's cabang", async () => {
    mockGetDb.mockReturnValue(makeDb([...RECIPIENT_ROWS]));
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendRegistrationDocumentRequestedEmail.mockResolvedValue(undefined);

    await processRegistrationDocumentRequestedJob(requestedJob());

    expect(mockWriteNotification).toHaveBeenCalledOnce();
    expect(mockWriteNotification).toHaveBeenCalledWith(
      expect.anything(),
      "u_1",
      "registration_document_requested",
      "Dokumen diminta untuk Lomba Uji",
      expect.stringContaining("Kampus Uji"),
      { kind: "same_cabang_as_document_request", requestId: "req_1" },
    );
    expect(mockSendRegistrationDocumentRequestedEmail).toHaveBeenCalledOnce();
  });

  it("a document list notice links the recipient's row in the cabang of its registration", async () => {
    mockGetDb.mockReturnValue(makeDb([...RECIPIENT_ROWS]));
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendRegistrationDocumentsRequestedEmail.mockResolvedValue(undefined);

    await processRegistrationDocumentsRequestedJob(listJob());

    expect(mockWriteNotification).toHaveBeenCalledOnce();
    expect(mockWriteNotification).toHaveBeenCalledWith(
      expect.anything(),
      "u_1",
      "registration_documents_requested",
      "Dokumen diminta untuk Lomba Uji",
      expect.stringContaining('"KTP", "Kartu pelajar"'),
      { kind: "same_cabang_as_registration", registrationId: "reg_1" },
    );
  });

  it("a document verdict notice links the recipient's row in the request's cabang", async () => {
    mockGetDb.mockReturnValue(makeDb([...RECIPIENT_ROWS]));
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendRegistrationDocumentReviewedEmail.mockResolvedValue(undefined);

    await processRegistrationDocumentReviewedJob(reviewedJob());

    expect(mockWriteNotification).toHaveBeenCalledOnce();
    expect(mockWriteNotification).toHaveBeenCalledWith(
      expect.anything(),
      "u_1",
      "registration_document_reviewed",
      "Dokumen ditolak untuk Lomba Uji",
      expect.stringContaining("Foto buram"),
      { kind: "same_cabang_as_document_request", requestId: "req_1" },
    );
  });

  it("a failed inbox write still sends the email", async () => {
    mockGetDb.mockReturnValue(makeDb([...RECIPIENT_ROWS]));
    mockWriteNotification.mockRejectedValue(new Error("notifications table gone"));
    mockSendRegistrationDocumentRequestedEmail.mockResolvedValue(undefined);

    await expect(processRegistrationDocumentRequestedJob(requestedJob())).resolves.toBeUndefined();

    expect(mockSendRegistrationDocumentRequestedEmail).toHaveBeenCalledOnce();
  });
});
