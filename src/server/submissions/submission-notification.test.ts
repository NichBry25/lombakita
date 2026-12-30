// @vitest-environment node
// Tests that every upload or replace enqueues one submission.received job per recipient, keyed by
// submission, version and recipient, and that an enqueue failure does not reach the caller.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetDb,
  mockIsR2Available,
  mockHeadObject,
  mockReadObjectHead,
  enqueueSubmissionReceived,
  mockAfter,
  mockWarn,
} = vi.hoisted(() => ({
  mockAfter: vi.fn<(task: () => unknown) => void>(),
  mockWarn: vi.fn(),
  mockGetDb: vi.fn(),
  mockIsR2Available: vi.fn(),
  mockHeadObject: vi.fn(),
  mockReadObjectHead: vi.fn(),
  enqueueSubmissionReceived: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: mockIsR2Available,
  generatePresignedPutUrl: vi.fn(),
  headObject: mockHeadObject,
  readObjectHead: mockReadObjectHead,
  deleteObject: vi.fn(),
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
vi.mock("@/lib/logger", () => ({ logger: { warn: mockWarn, info: vi.fn(), error: vi.fn() } }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: mockAfter,
}));
vi.mock("@/server/async/enqueue", () => ({ enqueueSubmissionReceived }));
vi.mock("@/server/notifications/organizer-activity-batch", () => ({
  recordOrganizerActivityQuietly: vi.fn(async () => undefined),
}));

import { createOrReplaceSubmission } from "./submission-service";

const NOW = new Date("2026-06-10T12:00:00.000Z");

// FIFO DB mock: each select() dequeues one result set, insert().returning() resolves insertReturn.
function makeDb(selectQueues: unknown[][], opts: { insertReturn?: unknown[] } = {}) {
  const queue = [...selectQueues];
  const nextRows = (): unknown[] => (queue.length > 0 ? (queue.shift() as unknown[]) : []);

  const makeChain = (returning: () => Promise<unknown[]>) => {
    const c: Record<string, unknown> = {};
    for (const m of [
      "from",
      "innerJoin",
      "leftJoin",
      "where",
      "limit",
      "orderBy",
      "values",
      "onConflictDoUpdate",
      "onConflictDoNothing",
      "set",
      "for",
    ]) {
      c[m] = vi.fn(() => c);
    }
    c.returning = vi.fn(() => returning());
    c.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      returning().then(res, rej);
    return c;
  };

  const select = vi.fn(() => makeChain(async () => nextRows()));
  const insert = vi.fn(() => makeChain(async () => opts.insertReturn ?? []));

  const execute = vi.fn(async () => []);
  const db = { select, insert, execute, transaction };
  async function transaction(body: (tx: unknown) => Promise<unknown>) {
    return body(db);
  }

  return db;
}

const individualRegistrationRow = {
  registrationId: "reg_1",
  competitionId: "comp_1",
  registrationType: "individual" as const,
  registrationStatus: "confirmed" as const,
  studentId: "stud_1",
  teamId: null,
  competitionTitle: "Lomba X",
  competitionSlug: "lomba-x",
  eventStartAt: new Date("2026-06-01"),
  eventEndAt: new Date("2026-06-30"),
  submissionClosesAt: new Date("2026-06-30"),
};

const teamRegistrationRow = {
  ...individualRegistrationRow,
  registrationType: "team" as const,
  teamId: "team_1",
};

// What the check under the lock reads: the account, the registration and, for a team, the
// membership.
const individualWriterCheck = [[{ status: "active" }], [individualRegistrationRow]];
const teamWriterCheck = [[{ status: "active" }], [teamRegistrationRow], [{ id: "membership_1" }]];

const submissionRow = {
  id: "sub_1",
  registrationId: "reg_1",
  submittedById: "stud_1",
  fileKey: "submissions/comp_1/reg_1/file.pdf",
  fileName: "file.pdf",
  fileSizeBytes: 1000,
  fileMimeType: "application/pdf",
  version: 2,
  submittedAt: NOW,
  updatedAt: NOW,
};

const metadata = {
  fileKey: "submissions/comp_1/reg_1/file.pdf",
  fileName: "file.pdf",
  fileSizeBytes: null,
};

const settleFireAndForget = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createOrReplaceSubmission — submission.received enqueue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsR2Available.mockReturnValue(true);
    // The record path confirms the stored object before writing: a valid 1 KB PDF here.
    mockHeadObject.mockResolvedValue({ sizeBytes: 1024, contentType: "application/pdf" });
    mockReadObjectHead.mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]));
    enqueueSubmissionReceived.mockResolvedValue({});
  });
  afterEach(() => vi.clearAllMocks());

  it("enqueues one job for the uploader when an individual entry is recorded", async () => {
    const db = makeDb([[individualRegistrationRow], ...individualWriterCheck, []], {
      insertReturn: [submissionRow],
    });
    mockGetDb.mockReturnValue(db);

    await createOrReplaceSubmission("comp_1", "reg_1", "stud_1", metadata, db as never, NOW);
    await settleFireAndForget();

    expect(enqueueSubmissionReceived).toHaveBeenCalledOnce();
    expect(enqueueSubmissionReceived).toHaveBeenCalledWith({
      submissionId: "sub_1",
      registrationId: "reg_1",
      competitionId: "comp_1",
      uploaderUserId: "stud_1",
      recipientUserId: "stud_1",
      version: 2,
      fileName: "file.pdf",
    });
  });

  it("enqueues one job per active member, the uploader included, when a team entry is recorded", async () => {
    const activeMembers = [{ userId: "stud_1" }, { userId: "mate_2" }, { userId: "mate_3" }];
    const db = makeDb(
      [
        [teamRegistrationRow], // loadRegistrationWithCompetition
        [{ id: "membership_1" }], // canAccessRegistration: the uploader is an active member
        ...teamWriterCheck,
        [], // getOwnSubmissionRow: no earlier entry
        [], // getCurrentSubmission: the team has none
        activeMembers, // the recipients: active members only, the removed member is filtered by SQL
      ],
      { insertReturn: [submissionRow] },
    );
    mockGetDb.mockReturnValue(db);

    await createOrReplaceSubmission("comp_1", "reg_1", "stud_1", metadata, db as never, NOW);
    await settleFireAndForget();

    expect(enqueueSubmissionReceived).toHaveBeenCalledTimes(3);
    const recipients = enqueueSubmissionReceived.mock.calls.map(
      ([input]) => (input as { recipientUserId: string }).recipientUserId,
    );
    expect(recipients).toEqual(["stud_1", "mate_2", "mate_3"]);
    expect(enqueueSubmissionReceived).toHaveBeenCalledWith(
      expect.objectContaining({
        submissionId: "sub_1",
        uploaderUserId: "stud_1",
        recipientUserId: "mate_2",
        version: 2,
      }),
    );
  });

  it("waits for every notice of a team when one fails, and logs each failure", async () => {
    let releaseLastSend!: () => void;
    const lastSend = new Promise<void>((resolve) => (releaseLastSend = resolve));
    enqueueSubmissionReceived
      .mockRejectedValueOnce(new Error("first_failed"))
      .mockRejectedValueOnce(new Error("second_failed"))
      .mockReturnValueOnce(lastSend);
    const activeMembers = [{ userId: "stud_1" }, { userId: "mate_2" }, { userId: "mate_3" }];
    const db = makeDb(
      [[teamRegistrationRow], [{ id: "membership_1" }], ...teamWriterCheck, [], [], activeMembers],
      { insertReturn: [submissionRow] },
    );
    mockGetDb.mockReturnValue(db);

    await createOrReplaceSubmission("comp_1", "reg_1", "stud_1", metadata, db as never, NOW);
    let settled = false;
    const handedOver = Promise.resolve(mockAfter.mock.calls[0]![0]()).then(() => {
      settled = true;
    });
    await settleFireAndForget();
    const settledWhileOneWasPending = settled;
    releaseLastSend();
    await handedOver;

    expect(settledWhileOneWasPending).toBe(false);
    expect(mockWarn.mock.calls).toEqual([
      ["submission.received.enqueue_failed", { registrationId: "reg_1", error: "first_failed" }],
      ["submission.received.enqueue_failed", { registrationId: "reg_1", error: "second_failed" }],
    ]);
  });

  it("returns the recorded submission even when enqueue throws (fire-and-forget)", async () => {
    enqueueSubmissionReceived.mockRejectedValue(new Error("redis_down"));
    const db = makeDb([[individualRegistrationRow], ...individualWriterCheck, []], {
      insertReturn: [submissionRow],
    });
    mockGetDb.mockReturnValue(db);

    const result = await createOrReplaceSubmission(
      "comp_1",
      "reg_1",
      "stud_1",
      metadata,
      db as never,
      NOW,
    );
    await settleFireAndForget();

    expect(result.id).toBe("sub_1");
  });
});
