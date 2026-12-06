// @vitest-environment node
//
// An entry is kept forever, run against a real Postgres through the real record path.
//
// Entries are written by createOrReplaceSubmission inside the entry window, the retention job then
// runs long after the event ended, and the row and its file key are read back. The second test
// runs the same record path for a team and reads which members were told, because the
// removed-member filter is a claim about the database, not about a mock.
//
// Every test runs inside a transaction that is ALWAYS rolled back, and the job reads and writes
// through that same transaction, so the dev database is left byte-identical.
//
// Skipped when no DATABASE_URL is reachable. NOT skippable in CI: `REQUIRE_DB_TESTS=1` makes a
// missing database a hard failure (see server/testing/database-url.ts).

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { eq, TransactionRollbackError } from "drizzle-orm";
import postgres from "postgres";

const {
  holder,
  mockIsR2Available,
  mockHeadObject,
  mockReadObjectHead,
  mockDeleteObject,
  mockListObjects,
  mockEnqueueSubmissionReceived,
} = vi.hoisted(() => ({
  holder: { db: null as unknown },
  mockIsR2Available: vi.fn(),
  mockHeadObject: vi.fn(),
  mockReadObjectHead: vi.fn(),
  mockDeleteObject: vi.fn(),
  mockListObjects: vi.fn(),
  mockEnqueueSubmissionReceived: vi.fn(),
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("@/server/db/client", () => ({ getDb: () => holder.db }));
vi.mock("@/server/storage/r2.client", async () => {
  const actual = await vi.importActual<typeof import("@/server/storage/r2.client")>(
    "@/server/storage/r2.client",
  );
  return {
    ...actual,
    isR2Available: mockIsR2Available,
    headObject: mockHeadObject,
    readObjectHead: mockReadObjectHead,
    deleteObject: mockDeleteObject,
    listObjects: mockListObjects,
  };
});
vi.mock("@/server/async/enqueue", () => ({
  enqueueSubmissionReceived: mockEnqueueSubmissionReceived,
}));

import {
  competitionRegistrations,
  competitions,
  competitionSubmissions,
  institutions,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import {
  processRetentionPurgeJob,
  type RetentionPurgeJob,
} from "@/server/async/jobs/retention-purge";
import { createOrReplaceSubmission } from "@/server/submissions/submission-service";

const DAY_MS = 24 * 60 * 60 * 1000;
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<PostgresJsDatabase["transaction"]>[0]>[0];

const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      holder.db = tx;
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}_${seq++}`;

const seedUser = async (tx: Tx, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `${label}_${id}@example.test`,
      username: `${label}_${id}`,
      // users_one_verified_role_chk requires at least one verified role.
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return user!.id;
};

// An event that started 130 days ago and ended 100 days ago, so the entry window is long closed.
const seedEndedCompetition = async (tx: Tx) => {
  const id = uniqueSuffix();
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `entry-inst-${id}`,
      displayName: `Entry Fixture ${id}`,
      institutionType: "personal",
    })
    .returning({ id: institutions.id });

  const eventStartAt = new Date(Date.now() - 130 * DAY_MS);
  const eventEndAt = new Date(Date.now() - 100 * DAY_MS);
  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `entry-comp-${id}`,
      title: `Entry fixture ${id}`,
      eventStartAt,
      eventEndAt,
    })
    .returning({ id: competitions.id });
  const cabangId = await plantCabangFromCompetition(tx, competition!.id);

  return {
    competitionId: competition!.id,
    cabangId,
    uploadedAt: new Date(Date.now() - 110 * DAY_MS),
  };
};

const recordEntry = (
  tx: Tx,
  input: {
    competitionId: string;
    registrationId: string;
    userId: string;
    uploadedAt: Date;
  },
) => {
  const fileKey = `submissions/${input.competitionId}/${input.registrationId}/${uniqueSuffix()}`;
  const saved = createOrReplaceSubmission(
    input.competitionId,
    input.registrationId,
    input.userId,
    { fileKey, fileName: "entry.pdf", fileSizeBytes: null },
    tx as never,
    input.uploadedAt,
  );
  return { fileKey, saved };
};

const retentionJob = { data: { scheduledFor: "0 3 * * *" } } as RetentionPurgeJob;

describe.skipIf(skipWithoutDatabase)("an entry is kept forever (real database)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsR2Available.mockReturnValue(true);
    mockHeadObject.mockResolvedValue({ sizeBytes: 1024, contentType: "application/pdf" });
    mockReadObjectHead.mockResolvedValue(PDF_BYTES);
    mockDeleteObject.mockResolvedValue(undefined);
    mockListObjects.mockResolvedValue([]);
    mockEnqueueSubmissionReceived.mockResolvedValue({});
  });

  it("keeps the entry row and its file key after the retention job runs 100 days past the event end", async () => {
    await inRollback(async (tx) => {
      const { competitionId, cabangId, uploadedAt } = await seedEndedCompetition(tx);
      const userId = await seedUser(tx, "entry");
      const [registration] = await tx
        .insert(competitionRegistrations)
        .values({
          competitionId,
          categoryId: cabangId,
          studentId: userId,
          registrationType: "individual",
        })
        .returning({ id: competitionRegistrations.id });
      const { fileKey, saved } = recordEntry(tx, {
        competitionId,
        registrationId: registration!.id,
        userId,
        uploadedAt,
      });
      await saved;

      await processRetentionPurgeJob(retentionJob);

      const rows = await tx
        .select({ fileKey: competitionSubmissions.fileKey })
        .from(competitionSubmissions)
        .where(eq(competitionSubmissions.registrationId, registration!.id));
      expect(rows).toEqual([{ fileKey }]);
      expect(mockDeleteObject).not.toHaveBeenCalledWith(fileKey);
    });
  }, 120_000);

  it("tells the three active members of a team and not the removed one", async () => {
    await inRollback(async (tx) => {
      const { competitionId, cabangId, uploadedAt } = await seedEndedCompetition(tx);
      const captainId = await seedUser(tx, "captain");
      const memberId = await seedUser(tx, "member");
      const thirdId = await seedUser(tx, "third");
      const removedId = await seedUser(tx, "removed");
      const [team] = await tx
        .insert(teams)
        .values({ competitionId, categoryId: cabangId, name: `Team ${uniqueSuffix()}`, captainId })
        .returning({ id: teams.id });
      await tx.insert(teamMemberships).values([
        { teamId: team!.id, userId: captainId, role: "captain", status: "active" },
        { teamId: team!.id, userId: memberId, role: "member", status: "active" },
        { teamId: team!.id, userId: thirdId, role: "member", status: "active" },
        { teamId: team!.id, userId: removedId, role: "member", status: "removed" },
      ]);
      const [registration] = await tx
        .insert(competitionRegistrations)
        .values({
          competitionId,
          categoryId: cabangId,
          studentId: captainId,
          registrationType: "team",
          teamId: team!.id,
        })
        .returning({ id: competitionRegistrations.id });

      const { saved } = recordEntry(tx, {
        competitionId,
        registrationId: registration!.id,
        userId: memberId,
        uploadedAt,
      });
      const submission = await saved;

      await vi.waitFor(() => expect(mockEnqueueSubmissionReceived).toHaveBeenCalledTimes(3));
      const recipients = mockEnqueueSubmissionReceived.mock.calls
        .map(([input]) => (input as { recipientUserId: string }).recipientUserId)
        .sort();
      expect(recipients).toEqual([captainId, memberId, thirdId].sort());
      expect(mockEnqueueSubmissionReceived).toHaveBeenCalledWith(
        expect.objectContaining({
          submissionId: submission.id,
          uploaderUserId: memberId,
          version: 1,
        }),
      );
    });
  }, 120_000);
});
