// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetDb,
  mockIsR2Available,
  mockGeneratePresignedPutUrl,
  mockHeadObject,
  mockReadObjectHead,
  mockDeleteObject,
  mockListObjects,
} = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
  mockIsR2Available: vi.fn(),
  mockGeneratePresignedPutUrl: vi.fn(),
  mockHeadObject: vi.fn(),
  mockReadObjectHead: vi.fn(),
  mockDeleteObject: vi.fn(),
  mockListObjects: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: mockIsR2Available,
  generatePresignedPutUrl: mockGeneratePresignedPutUrl,
  headObject: mockHeadObject,
  readObjectHead: mockReadObjectHead,
  deleteObject: mockDeleteObject,
  listObjects: mockListObjects,
}));
vi.mock("@/server/async/enqueue", () => ({
  enqueueSubmissionReceived: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/server/competitions/competition-access", async () => {
  const actual = await vi.importActual<typeof import("@/server/competitions/competition-access")>(
    "@/server/competitions/competition-access",
  );
  return {
    ...actual,
    assertCompetitionNotFrozen: vi.fn().mockResolvedValue(undefined),
  };
});
vi.mock("@/server/notifications/organizer-activity-batch", () => ({
  recordOrganizerActivityQuietly: vi.fn(async () => undefined),
}));

// "%PDF-" — the leading bytes of a valid PDF, so the record path's signature check passes for the
// fixtures below, which all use a .pdf filename.
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

import { assertCompetitionNotFrozen } from "@/server/competitions/competition-access";
import { SubmissionError } from "./submission-core";
import { SUBMISSIONS_MAX_FILE_SIZE_BYTES } from "./submission-constants";
import {
  createOrReplaceSubmission,
  generateSubmissionUploadUrl,
  getSubmission,
  getSubmissionViewForRegistration,
  resolveSubmissionAccess,
  sweepOrphanedObjectsForRegistration,
} from "./submission-service";

// FIFO queue of result-arrays. Each awaited SELECT chain and each `.returning()` shifts one entry.
// `calls` captures the last upsert config and update set for structural assertions.
function createDbMock(results: unknown[][]) {
  const queue = [...results];
  const next = (): unknown[] => (queue.length > 0 ? (queue.shift() as unknown[]) : []);
  const calls: { upsert?: Record<string, unknown>; updateSet?: Record<string, unknown> } = {};

  const makeChain = () => {
    const chain: Record<string, unknown> = {};
    for (const m of [
      "from",
      "innerJoin",
      "leftJoin",
      "where",
      "limit",
      "orderBy",
      "values",
      "for",
    ]) {
      chain[m] = vi.fn(() => chain);
    }
    chain.set = vi.fn((value: Record<string, unknown>) => {
      calls.updateSet = value;
      return chain;
    });
    chain.onConflictDoUpdate = vi.fn((config: Record<string, unknown>) => {
      calls.upsert = config;
      return chain;
    });
    chain.onConflictDoNothing = vi.fn(() => chain);
    chain.returning = vi.fn(() => Promise.resolve(next()));
    chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(next()).then(resolve, reject);
    return chain;
  };

  const db = {
    select: vi.fn(() => makeChain()),
    selectDistinct: vi.fn(() => makeChain()),
    insert: vi.fn(() => makeChain()),
    update: vi.fn(() => makeChain()),
    delete: vi.fn(() => makeChain()),
    execute: vi.fn(() => Promise.resolve([])),
    transaction: vi.fn((body: (tx: unknown) => Promise<unknown>) => body(db)),
  };

  return { db: db as never, calls };
}

const EVENT_START = new Date("2026-06-01T00:00:00.000Z");
const EVENT_END = new Date("2026-06-30T00:00:00.000Z");
const NOW_IN_WINDOW = new Date("2026-06-15T00:00:00.000Z");
const NOW_AFTER_WINDOW = new Date("2026-07-15T00:00:00.000Z");

const individualRegRow = {
  registrationId: "reg_1",
  competitionId: "comp_1",
  registrationType: "individual",
  registrationStatus: "confirmed",
  studentId: "stud_1",
  teamId: null,
  competitionTitle: "Hackathon",
  competitionSlug: "hackathon",
  eventStartAt: EVENT_START,
  eventEndAt: EVENT_END,
  submissionClosesAt: EVENT_END,
  competitionFrozenAt: null,
};

const cancelledRegRow = { ...individualRegRow, registrationStatus: "cancelled" };

const teamRegRow = {
  ...individualRegRow,
  registrationType: "team",
  studentId: "captain_1",
  teamId: "team_1",
};

const submissionRecord = {
  id: "sub_1",
  registrationId: "reg_1",
  submittedById: "stud_1",
  fileKey: "submissions/comp_1/reg_1/abc",
  fileName: "report.pdf",
  fileSizeBytes: 1024,
  fileMimeType: "application/pdf",
  version: 1,
  submittedAt: NOW_IN_WINDOW,
  updatedAt: NOW_IN_WINDOW,
};

const validMetadata = {
  fileKey: "submissions/comp_1/reg_1/abc",
  fileName: "report.pdf",
  fileSizeBytes: 1024,
};

// What the check under the lock reads about an individual entry: the account, then the
// registration.
const writerCheckRows = [[{ status: "active" }], [individualRegRow]];

const expectCode = async (promise: Promise<unknown>, code: string, status?: number) => {
  await expect(promise).rejects.toBeInstanceOf(SubmissionError);
  try {
    await promise;
  } catch (e) {
    expect((e as SubmissionError).code).toBe(code);
    if (status !== undefined) expect((e as SubmissionError).status).toBe(status);
  }
};

describe("resolveSubmissionAccess", () => {
  afterEach(() => vi.clearAllMocks());

  it("individual owner passes", async () => {
    const { db } = createDbMock([[individualRegRow]]);
    const result = await resolveSubmissionAccess("comp_1", "reg_1", "stud_1", db);
    expect(result?.registration.id).toBe("reg_1");
  });

  it("individual stranger fails (null)", async () => {
    const { db } = createDbMock([[individualRegRow]]);
    const result = await resolveSubmissionAccess("comp_1", "reg_1", "stud_2", db);
    expect(result).toBeNull();
  });

  it("team active member passes", async () => {
    const { db } = createDbMock([[teamRegRow], [{ id: "m_1" }]]);
    const result = await resolveSubmissionAccess("comp_1", "reg_1", "member_9", db);
    expect(result?.registration.teamId).toBe("team_1");
  });

  it("team non-member fails (null)", async () => {
    const { db } = createDbMock([[teamRegRow], []]);
    const result = await resolveSubmissionAccess("comp_1", "reg_1", "stranger", db);
    expect(result).toBeNull();
  });

  it("cross-competition IDOR fails (null)", async () => {
    const { db } = createDbMock([[individualRegRow]]);
    // URL competitionId comp_2 does not own reg_1 (which belongs to comp_1)
    const result = await resolveSubmissionAccess("comp_2", "reg_1", "stud_1", db);
    expect(result).toBeNull();
  });

  it("missing registration fails (null)", async () => {
    const { db } = createDbMock([[]]);
    const result = await resolveSubmissionAccess("comp_1", "reg_x", "stud_1", db);
    expect(result).toBeNull();
  });
});

describe("getSubmission", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns the submission when access is granted", async () => {
    const { db } = createDbMock([[individualRegRow], [submissionRecord]]);
    const result = await getSubmission("comp_1", "reg_1", "stud_1", db);
    expect(result?.id).toBe("sub_1");
  });

  it("returns null when access is granted but no submission exists", async () => {
    const { db } = createDbMock([[individualRegRow], []]);
    const result = await getSubmission("comp_1", "reg_1", "stud_1", db);
    expect(result).toBeNull();
  });

  it("throws submission_registration_not_found (404) when inaccessible", async () => {
    const { db } = createDbMock([[individualRegRow]]);
    await expectCode(
      getSubmission("comp_1", "reg_1", "stranger", db),
      "submission_registration_not_found",
      404,
    );
  });

  it("blocks a cancelled registration (409)", async () => {
    const { db } = createDbMock([[cancelledRegRow]]);
    await expectCode(
      getSubmission("comp_1", "reg_1", "stud_1", db),
      "submission_registration_cancelled",
      409,
    );
  });
});

describe("createOrReplaceSubmission", () => {
  // The record path now confirms the stored object before writing: a HEAD for the real size and a
  // ranged read for the magic bytes. Defaults here describe a valid 1 KB PDF, matching the
  // `report.pdf` fixtures; individual tests override them to exercise rejection.
  beforeEach(() => {
    mockIsR2Available.mockReturnValue(true);
    mockHeadObject.mockResolvedValue({ sizeBytes: 1024, contentType: "application/pdf" });
    mockReadObjectHead.mockResolvedValue(PDF_BYTES);
    mockDeleteObject.mockResolvedValue(undefined);
  });
  afterEach(() => vi.clearAllMocks());

  it("rejects when the submission window is closed", async () => {
    const { db } = createDbMock([[individualRegRow]]);
    await expectCode(
      createOrReplaceSubmission("comp_1", "reg_1", "stud_1", validMetadata, db, NOW_AFTER_WINDOW),
      "submission_window_closed",
      422,
    );
  });

  it("rejects a fileKey not scoped to the registration (422 submission_invalid_file_key)", async () => {
    const { db } = createDbMock([[individualRegRow]]);
    await expectCode(
      createOrReplaceSubmission(
        "comp_1",
        "reg_1",
        "stud_1",
        { ...validMetadata, fileKey: "submissions/comp_1/reg_OTHER/abc" },
        db,
        NOW_IN_WINDOW,
      ),
      "submission_invalid_file_key",
      422,
    );
  });

  it("does not carry the storage prefix in the file key refusal", async () => {
    const { db } = createDbMock([[individualRegRow]]);
    const refusal = createOrReplaceSubmission(
      "comp_1",
      "reg_1",
      "stud_1",
      { ...validMetadata, fileKey: "submissions/comp_1/reg_OTHER/abc" },
      db,
      NOW_IN_WINDOW,
    );

    await expect(refusal).rejects.toMatchObject({ code: "submission_invalid_file_key" });
    const error = (await refusal.catch((caught: unknown) => caught)) as SubmissionError;
    expect(error.details).toBeUndefined();
    expect(error.message).not.toContain("submissions/comp_1/reg_1");
  });

  it("blocks a cancelled registration (409)", async () => {
    const { db } = createDbMock([[cancelledRegRow]]);
    await expectCode(
      createOrReplaceSubmission("comp_1", "reg_1", "stud_1", validMetadata, db, NOW_IN_WINDOW),
      "submission_registration_cancelled",
      409,
    );
  });

  it("creates a submission at version 1 on the happy path", async () => {
    const { db } = createDbMock([
      [individualRegRow],
      ...writerCheckRows,
      [],
      [],
      [{ ...submissionRecord, version: 1 }],
    ]);
    const result = await createOrReplaceSubmission(
      "comp_1",
      "reg_1",
      "stud_1",
      validMetadata,
      db,
      NOW_IN_WINDOW,
    );
    expect(result.version).toBe(1);
  });

  it("replaces inside the window with no finalized check and increments version via SQL", async () => {
    const { db, calls } = createDbMock([
      [individualRegRow],
      ...writerCheckRows,
      [],
      [],
      [{ ...submissionRecord, version: 2 }],
    ]);
    const result = await createOrReplaceSubmission(
      "comp_1",
      "reg_1",
      "stud_1",
      validMetadata,
      db,
      NOW_IN_WINDOW,
    );
    expect(result.version).toBe(2);
    // The entry window is the only time rule: the conflict update carries no row-level guard.
    expect(calls.upsert?.setWhere).toBeUndefined();
    // The version and the date of a replacement are expressed as SQL in the conflict-update set.
    expect((calls.upsert?.set as Record<string, unknown>)?.version).toBeDefined();
    expect((calls.upsert?.set as Record<string, unknown>)?.submittedAt).toBeDefined();
  });

  // ── Content validation ────────────────────────────────────────────────────

  it("persists the size read back from R2, not the size the client claimed", async () => {
    mockHeadObject.mockResolvedValue({ sizeBytes: 4096, contentType: "application/pdf" });
    const { db, calls } = createDbMock([
      [individualRegRow],
      ...writerCheckRows,
      [],
      [],
      [{ ...submissionRecord, version: 1 }],
    ]);

    await createOrReplaceSubmission(
      "comp_1",
      "reg_1",
      "stud_1",
      // The client claims 1 KB; the object is really 4 KB.
      { ...validMetadata, fileSizeBytes: 1024 },
      db,
      NOW_IN_WINDOW,
    );

    expect((calls.upsert?.set as Record<string, unknown>)?.fileSizeBytes).toBe(4096);
  });

  // The record payload carries no MIME field at all (see ValidatedFileMetadata), so the stored
  // type can only come from the filename once the bytes beneath it are confirmed.
  it("persists the type derived from the confirmed file, for a name whose family is byte-checked", async () => {
    mockReadObjectHead.mockResolvedValue(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
    const { db, calls } = createDbMock([
      [individualRegRow],
      ...writerCheckRows,
      [],
      [],
      [{ ...submissionRecord, version: 1 }],
    ]);

    await createOrReplaceSubmission(
      "comp_1",
      "reg_1",
      "stud_1",
      { ...validMetadata, fileName: "deck.pptx" },
      db,
      NOW_IN_WINDOW,
    );

    // Zip bytes confirm the family; the .pptx extension selects the specific type within it.
    expect((calls.upsert?.set as Record<string, unknown>)?.fileMimeType).toBe(
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    );
  });

  it("rejects a file whose bytes disagree with its extension, and deletes it", async () => {
    // "PK\x03\x04" — zip bytes behind a .pdf name.
    mockReadObjectHead.mockResolvedValue(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
    const { db } = createDbMock([[individualRegRow]]);

    await expectCode(
      createOrReplaceSubmission("comp_1", "reg_1", "stud_1", validMetadata, db, NOW_IN_WINDOW),
      "submission_invalid_file_type",
      422,
    );
    expect(mockDeleteObject).toHaveBeenCalledWith(validMetadata.fileKey, 5000);
  });

  it("rejects a file with no recognised signature, and deletes it", async () => {
    mockReadObjectHead.mockResolvedValue(new Uint8Array([0x3c, 0x21, 0x64, 0x6f, 0x63]));
    const { db } = createDbMock([[individualRegRow]]);

    await expectCode(
      createOrReplaceSubmission("comp_1", "reg_1", "stud_1", validMetadata, db, NOW_IN_WINDOW),
      "submission_invalid_file_type",
      422,
    );
    expect(mockDeleteObject).toHaveBeenCalledWith(validMetadata.fileKey, 5000);
  });

  it("rejects an object over the size ceiling even when the client under-reported it", async () => {
    mockHeadObject.mockResolvedValue({
      sizeBytes: SUBMISSIONS_MAX_FILE_SIZE_BYTES + 1,
      contentType: "application/pdf",
    });
    const { db } = createDbMock([[individualRegRow]]);

    await expectCode(
      createOrReplaceSubmission(
        "comp_1",
        "reg_1",
        "stud_1",
        { ...validMetadata, fileSizeBytes: 10 },
        db,
        NOW_IN_WINDOW,
      ),
      "submission_invalid_file_type",
      422,
    );
    expect(mockDeleteObject).toHaveBeenCalledWith(validMetadata.fileKey, 5000);
  });

  it("reports a key with no object behind it rather than writing a row", async () => {
    mockHeadObject.mockResolvedValue(null);
    const { db } = createDbMock([[individualRegRow]]);

    await expectCode(
      createOrReplaceSubmission("comp_1", "reg_1", "stud_1", validMetadata, db, NOW_IN_WINDOW),
      "submission_file_missing",
      422,
    );
    // Nothing was stored, so nothing is deleted.
    expect(mockDeleteObject).not.toHaveBeenCalled();
  });

  it("writes no row when the file is gone by the time of the recording", async () => {
    mockHeadObject
      .mockResolvedValueOnce({ sizeBytes: 1024, contentType: "application/pdf" })
      .mockResolvedValueOnce(null);
    const { db } = createDbMock([[individualRegRow], ...writerCheckRows]);

    await expectCode(
      createOrReplaceSubmission("comp_1", "reg_1", "stud_1", validMetadata, db, NOW_IN_WINDOW),
      "submission_file_missing",
      422,
    );
    expect((db as { insert: unknown }).insert).not.toHaveBeenCalled();
  });

  it("writes no row and deletes nothing when the look of the recording ends by its limit", async () => {
    const aborted = Object.assign(new Error("Request aborted"), { name: "AbortError" });
    mockHeadObject
      .mockResolvedValueOnce({ sizeBytes: 1024, contentType: "application/pdf" })
      .mockRejectedValueOnce(aborted);
    const { db } = createDbMock([[individualRegRow], ...writerCheckRows]);

    await expect(
      createOrReplaceSubmission("comp_1", "reg_1", "stud_1", validMetadata, db, NOW_IN_WINDOW),
    ).rejects.toBe(aborted);

    expect(mockHeadObject).toHaveBeenLastCalledWith(validMetadata.fileKey, 5000);
    expect((db as { insert: unknown }).insert).not.toHaveBeenCalled();
    expect(mockDeleteObject).not.toHaveBeenCalled();
  });

  it("reclaims the object a replacement supersedes", async () => {
    const { db } = createDbMock([
      [individualRegRow],
      ...writerCheckRows,
      [{ ...submissionRecord, fileKey: "submissions/comp_1/reg_1/OLD" }],
      [],
      [{ ...submissionRecord, version: 2 }],
    ]);

    await createOrReplaceSubmission("comp_1", "reg_1", "stud_1", validMetadata, db, NOW_IN_WINDOW);

    expect(mockDeleteObject).toHaveBeenCalledWith("submissions/comp_1/reg_1/OLD", 5000);
  });

  it("does not delete anything when a replacement reuses the same key", async () => {
    const { db } = createDbMock([
      [individualRegRow],
      ...writerCheckRows,
      [{ ...submissionRecord, fileKey: validMetadata.fileKey }],
      [],
      [{ ...submissionRecord, version: 2 }],
    ]);

    await createOrReplaceSubmission("comp_1", "reg_1", "stud_1", validMetadata, db, NOW_IN_WINDOW);

    expect(mockDeleteObject).not.toHaveBeenCalled();
  });
});

describe("createOrReplaceSubmission refusing an upload before the file is confirmed", () => {
  beforeEach(() => {
    mockIsR2Available.mockReturnValue(true);
    mockDeleteObject.mockResolvedValue(undefined);
  });
  afterEach(() => vi.clearAllMocks());

  // The real freeze check, so that the refusal is raised by the code that raises it in production.
  const runRealFreezeCheckOnce = async (): Promise<void> => {
    const actual = await vi.importActual<typeof import("@/server/competitions/competition-access")>(
      "@/server/competitions/competition-access",
    );
    vi.mocked(assertCompetitionNotFrozen).mockImplementationOnce(actual.assertCompetitionNotFrozen);
  };

  const refusals = [
    {
      name: "a closed window",
      code: "submission_window_closed",
      now: NOW_AFTER_WINDOW,
      registrationRow: individualRegRow,
      freezeRows: [],
    },
    {
      name: "a cancelled registration",
      code: "submission_registration_cancelled",
      now: NOW_IN_WINDOW,
      registrationRow: cancelledRegRow,
      freezeRows: [],
    },
    {
      name: "a frozen competition",
      code: "competition_frozen",
      now: NOW_IN_WINDOW,
      registrationRow: individualRegRow,
      freezeRows: [[{ frozenAt: NOW_IN_WINDOW }]],
    },
  ];

  const prepare = async (refusal: (typeof refusals)[number], ownRows: unknown[]) => {
    if (refusal.freezeRows.length > 0) await runRealFreezeCheckOnce();
    const { db } = createDbMock([[refusal.registrationRow], ...refusal.freezeRows, ownRows]);
    const upload = () =>
      createOrReplaceSubmission("comp_1", "reg_1", "stud_1", validMetadata, db, refusal.now);
    return { db, upload };
  };

  it.each(refusals)("deletes the uploaded file once on $name", async (refusal) => {
    const { db, upload } = await prepare(refusal, []);

    await expect(upload()).rejects.toMatchObject({ code: refusal.code });

    expect(mockDeleteObject).toHaveBeenCalledTimes(1);
    expect(mockDeleteObject).toHaveBeenCalledWith(validMetadata.fileKey, 5000);
    expect((db as { insert: unknown }).insert).not.toHaveBeenCalled();
  });

  it.each(refusals)("keeps the file the row already names on $name", async (refusal) => {
    const { upload } = await prepare(refusal, [submissionRecord]);

    await expect(upload()).rejects.toMatchObject({ code: refusal.code });

    expect(mockDeleteObject).not.toHaveBeenCalled();
  });

  it.each(refusals)("deletes nothing on $name without storage", async (refusal) => {
    mockIsR2Available.mockReturnValue(false);
    const { upload } = await prepare(refusal, []);

    await expect(upload()).rejects.toMatchObject({ code: refusal.code });

    expect(mockDeleteObject).not.toHaveBeenCalled();
  });

  it("refuses a key of another registration and deletes nothing", async () => {
    const { db } = createDbMock([[individualRegRow], []]);
    const metadata = { ...validMetadata, fileKey: "submissions/comp_1/reg_OTHER/abc" };

    await expect(
      createOrReplaceSubmission("comp_1", "reg_1", "stud_1", metadata, db, NOW_AFTER_WINDOW),
    ).rejects.toMatchObject({ code: "submission_invalid_file_key" });

    expect(mockDeleteObject).not.toHaveBeenCalled();
  });
});

describe("generateSubmissionUploadUrl", () => {
  beforeEach(() => {
    mockIsR2Available.mockReturnValue(true);
    mockGeneratePresignedPutUrl.mockResolvedValue("https://signed.example/put");
    mockListObjects.mockResolvedValue([]);
  });
  afterEach(() => vi.clearAllMocks());

  it("rejects with 503 submission_upload_unavailable when R2 is not configured", async () => {
    mockIsR2Available.mockReturnValue(false);
    const { db } = createDbMock([[individualRegRow]]);
    await expectCode(
      generateSubmissionUploadUrl(
        "comp_1",
        "reg_1",
        "stud_1",
        { fileName: "report.pdf", sizeBytes: 1024 },
        db,
        NOW_IN_WINDOW,
      ),
      "submission_upload_unavailable",
      503,
    );
    expect(mockGeneratePresignedPutUrl).not.toHaveBeenCalled();
  });

  it("refuses to sign an upload for an extension outside the allowlist", async () => {
    const { db } = createDbMock([[individualRegRow]]);
    await expectCode(
      generateSubmissionUploadUrl(
        "comp_1",
        "reg_1",
        "stud_1",
        { fileName: "payload.html", sizeBytes: 1024 },
        db,
        NOW_IN_WINDOW,
      ),
      "submission_invalid_file_type",
      422,
    );
    expect(mockGeneratePresignedPutUrl).not.toHaveBeenCalled();
  });

  it("binds the type implied by the filename, ignoring the client-declared MIME", async () => {
    const { db } = createDbMock([[individualRegRow]]);
    const grant = await generateSubmissionUploadUrl(
      "comp_1",
      "reg_1",
      "stud_1",
      // The client claims HTML for a file named .pdf; the signed URL must bind the PDF type.
      { fileName: "report.pdf", sizeBytes: 1024 },
      db,
      NOW_IN_WINDOW,
    );

    expect(grant.contentType).toBe("application/pdf");
    expect(mockGeneratePresignedPutUrl).toHaveBeenCalledWith(
      expect.stringContaining("submissions/comp_1/reg_1/"),
      "application/pdf",
      expect.any(Number),
      1024,
    );
  });

  it("returns a presigned grant with a correctly scoped key on the happy path", async () => {
    const { db } = createDbMock([[individualRegRow]]);
    const grant = await generateSubmissionUploadUrl(
      "comp_1",
      "reg_1",
      "stud_1",
      { fileName: "report.pdf", sizeBytes: 1024 },
      db,
      NOW_IN_WINDOW,
    );
    expect(grant.uploadUrl).toBe("https://signed.example/put");
    // Competition first, then registration — the layout a per-competition sweep depends on.
    expect(grant.fileKey).toMatch(/^submissions\/comp_1\/reg_1\//);
    expect(grant.expiresAt).toBeInstanceOf(Date);
    expect(mockGeneratePresignedPutUrl).toHaveBeenCalledWith(
      grant.fileKey,
      "application/pdf",
      900,
      1024,
    );
  });

  it("rejects with submission_window_closed outside the window", async () => {
    const { db } = createDbMock([[individualRegRow]]);
    await expectCode(
      generateSubmissionUploadUrl(
        "comp_1",
        "reg_1",
        "stud_1",
        { fileName: "report.pdf", sizeBytes: 1024 },
        db,
        NOW_AFTER_WINDOW,
      ),
      "submission_window_closed",
      422,
    );
  });
});

describe("sweepOrphanedObjectsForRegistration", () => {
  const OLD = new Date(NOW_IN_WINDOW.getTime() - 60 * 60 * 1000);
  const RECENT = new Date(NOW_IN_WINDOW.getTime() - 5 * 1000);
  const SWEPT_REGISTRATION = { id: "reg_1", teamId: null };
  const deletedKeys = (): unknown[] => mockDeleteObject.mock.calls.map(([key]) => key);

  beforeEach(() => {
    mockIsR2Available.mockReturnValue(true);
    mockDeleteObject.mockResolvedValue(undefined);
  });
  afterEach(() => vi.clearAllMocks());

  it("deletes an aged object the current submission does not reference", async () => {
    mockListObjects.mockResolvedValue([
      { key: "submissions/comp_1/reg_1/ORPHAN", lastModified: OLD },
    ]);
    const { db } = createDbMock([[submissionRecord]]);

    await sweepOrphanedObjectsForRegistration("comp_1", SWEPT_REGISTRATION, db, NOW_IN_WINDOW);

    expect(mockDeleteObject).toHaveBeenCalledWith("submissions/comp_1/reg_1/ORPHAN", 5000);
  });

  it("keeps the object the current submission references", async () => {
    mockListObjects.mockResolvedValue([{ key: submissionRecord.fileKey, lastModified: OLD }]);
    const { db } = createDbMock([[submissionRecord]]);

    await sweepOrphanedObjectsForRegistration("comp_1", SWEPT_REGISTRATION, db, NOW_IN_WINDOW);

    expect(mockDeleteObject).not.toHaveBeenCalled();
  });

  // An upload may be in flight against a key that has no row yet — deleting it mid-PUT would
  // destroy a submission the candidate is in the middle of making.
  it("leaves an object younger than the presign window alone", async () => {
    mockListObjects.mockResolvedValue([
      { key: "submissions/comp_1/reg_1/IN_FLIGHT", lastModified: RECENT },
    ]);
    const { db } = createDbMock([[]]);

    await sweepOrphanedObjectsForRegistration("comp_1", SWEPT_REGISTRATION, db, NOW_IN_WINDOW);

    expect(mockDeleteObject).not.toHaveBeenCalled();
  });

  it("deletes the old unnamed object and keeps the named one and the young one", async () => {
    mockListObjects.mockResolvedValue([
      { key: "submissions/comp_1/reg_1/ORPHAN", lastModified: OLD },
      { key: submissionRecord.fileKey, lastModified: OLD },
      { key: "submissions/comp_1/reg_1/IN_FLIGHT", lastModified: RECENT },
    ]);
    const { db } = createDbMock([[submissionRecord], [submissionRecord]]);

    await sweepOrphanedObjectsForRegistration("comp_1", SWEPT_REGISTRATION, db, NOW_IN_WINDOW);

    expect(deletedKeys()).toEqual(["submissions/comp_1/reg_1/ORPHAN"]);
    expect((db as { transaction: unknown }).transaction).toHaveBeenCalledTimes(1);
  });

  it("keeps an old object that the row comes to name between the listing and the delete", async () => {
    const lateNamed = "submissions/comp_1/reg_1/LATE_NAMED";
    mockListObjects.mockResolvedValue([{ key: lateNamed, lastModified: OLD }]);
    // The first read is the one after the listing, the second the one under the lock.
    const { db } = createDbMock([
      [submissionRecord],
      [{ ...submissionRecord, fileKey: lateNamed }],
    ]);

    await sweepOrphanedObjectsForRegistration("comp_1", SWEPT_REGISTRATION, db, NOW_IN_WINDOW);

    expect(mockDeleteObject).not.toHaveBeenCalled();
  });

  it("sweeps the registration's own prefix, not the whole competition", async () => {
    mockListObjects.mockResolvedValue([]);
    const { db } = createDbMock([[]]);

    await sweepOrphanedObjectsForRegistration("comp_1", SWEPT_REGISTRATION, db, NOW_IN_WINDOW);

    expect(mockListObjects).toHaveBeenCalledWith("submissions/comp_1/reg_1/");
  });

  it("never throws when storage errors — it runs beside an upload", async () => {
    mockListObjects.mockRejectedValue(new Error("r2_down"));
    const { db } = createDbMock([[]]);

    await expect(
      sweepOrphanedObjectsForRegistration("comp_1", SWEPT_REGISTRATION, db, NOW_IN_WINDOW),
    ).resolves.toBeUndefined();
  });

  it("does nothing when R2 is unconfigured", async () => {
    mockIsR2Available.mockReturnValue(false);
    const { db } = createDbMock([[]]);

    await sweepOrphanedObjectsForRegistration("comp_1", SWEPT_REGISTRATION, db, NOW_IN_WINDOW);

    expect(mockListObjects).not.toHaveBeenCalled();
  });
});

// Step 6.3 — 4.6-D3: getSubmissionViewForRegistration no-submission sentinel test.
describe("getSubmissionViewForRegistration", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns view with null submission when registration exists but has no submission row", async () => {
    // Query 0: loadRegistrationWithCompetition → [row]
    // Query 1: getSubmissionRow → [] (no submission)
    const { db } = createDbMock([[individualRegRow], []]);
    const view = await getSubmissionViewForRegistration("reg_1", "stud_1", db, NOW_IN_WINDOW);
    expect(view).not.toBeNull();
    expect(view?.submission).toBeNull();
    expect(view?.competitionId).toBe("comp_1");
  });

  it("carries the close time of the submission window", async () => {
    const { db } = createDbMock([[individualRegRow], []]);
    const view = await getSubmissionViewForRegistration("reg_1", "stud_1", db, NOW_IN_WINDOW);
    expect(view?.submissionClosesAt).toEqual(individualRegRow.submissionClosesAt);
  });

  it("returns null when the registration does not exist (no access)", async () => {
    const { db } = createDbMock([[]]);
    const view = await getSubmissionViewForRegistration("reg_x", "stud_1", db, NOW_IN_WINDOW);
    expect(view).toBeNull();
  });

  it("says the competition is under review when its freeze is set", async () => {
    const frozenRow = {
      ...individualRegRow,
      competitionFrozenAt: new Date("2026-06-10T00:00:00.000Z"),
    };
    const { db } = createDbMock([[frozenRow], []]);
    const view = await getSubmissionViewForRegistration("reg_1", "stud_1", db, NOW_IN_WINDOW);
    expect(view?.competitionUnderReview).toBe(true);
    expect(view?.submission).toBeNull();
  });

  it("says the competition is not under review when no freeze is set", async () => {
    const { db } = createDbMock([[individualRegRow], []]);
    const view = await getSubmissionViewForRegistration("reg_1", "stud_1", db, NOW_IN_WINDOW);
    expect(view?.competitionUnderReview).toBe(false);
  });

  it("returns null when the caller is not the registrant (IDOR guard)", async () => {
    // Individual registration belongs to stud_1 — stud_other is the stranger.
    // loadRegistrationWithCompetition → [row], then canAccessRegistration → false (no DB call for individual).
    // getSubmissionViewForRegistration must return null.
    const { db } = createDbMock([[individualRegRow]]);
    const view = await getSubmissionViewForRegistration("reg_1", "stud_other", db, NOW_IN_WINDOW);
    expect(view).toBeNull();
  });
});
