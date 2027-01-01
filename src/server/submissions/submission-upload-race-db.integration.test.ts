// @vitest-environment node
//
// WRITES THAT MEET ON ONE ENTRY, AGAINST A REAL POSTGRES.
//
// One connection cannot wait on itself, so this file COMMITS, on four connections: a control that
// seeds and reads, a holder whose open transaction the others run into, and one connection for each
// writer. Every writer is confirmed waiting by polling `pg_blocking_pids`, never by a timer, before
// the holder lets go. Storage and the queue are replaced. Everything it writes carries MARKER and is
// deleted again, and what survived is asserted.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { Database } from "@/server/db/client";
import { DEIDENTIFIED_TEXT } from "@/server/accounts/deidentified-identity";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const spies = vi.hoisted(() => ({
  enqueueSubmissionReceived: vi.fn(async (_payload: { version: number }) => ({})),
  enqueueRegistrationConfirmed: vi.fn(async () => ({})),
  enqueueRegistrationDocumentsRequested: vi.fn(async () => ({})),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  ...spies,
}));

// The work that follows an answer is collected, so the notices are read once they are recorded.
const afterAnswer = vi.hoisted(() => [] as Promise<unknown>[]);

vi.mock("@/server/async/finish-after-response", () => ({
  finishAfterResponse: (work: Promise<unknown>) => {
    afterAnswer.push(work);
  },
}));

// A deleted key has no object behind it any more.
const storage = vi.hoisted(() => {
  const deletedKeys = new Set<string>();
  return {
    headObject: vi.fn(async (key: string) => (deletedKeys.has(key) ? null : { sizeBytes: 100 })),
    deleteObject: vi.fn(async (key: string) => {
      deletedKeys.add(key);
    }),
    readObjectHead: vi.fn(async (_key: string) => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])),
  };
});

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  ...storage,
  isR2Available: () => true,
  listObjects: async () => [],
}));

import * as schema from "@/server/db/schema";
import { acquireEntrySubmissionLock } from "@/server/submissions/entry-submission-lock";
import { buildSubmissionRegistrationPrefix } from "@/server/submissions/submission-constants";
import {
  parseSubmissionDescriptionEdit,
  parseSubmissionFileMetadata,
  SubmissionError,
  toCandidateSubmission,
} from "@/server/submissions/submission-core";
import {
  createOrReplaceSubmission,
  updateSubmissionDescription,
} from "@/server/submissions/submission-service";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import { seedPerson, seedTeam, type SeededTeamCompetition } from "@/server/testing/team-seed";

const MARKER = "subuploadrace";
const DAY_MS = 24 * 60 * 60 * 1000;
const WAIT_TIMEOUT_MS = 30_000;
const WAIT_POLL_MS = 5;
// Longer than the wait, so that a missing queue ends with the wait's own error.
const TEST_TIMEOUT_MS = 60_000;

type Connection = {
  sql: postgres.Sql;
  db: Database;
};

const openConnection = (): Connection => {
  // One connection per writer, never recycled: the wait graph is read against the pid of the
  // backend each writer's queries land on.
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) as unknown as Database };
};

const backendPidOf = async (connection: Connection): Promise<number> => {
  const rows = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(rows[0]!.pid);
};

// ── Seeding and purging ──────────────────────────────────────────────────────────────────────

type Seeded = {
  competitionId: string;
  teamId: string;
  registrationId: string;
  memberRegistrationId: string;
  captainId: string;
  memberId: string;
  uploadAt: Date;
};

// The body of an upload, read as the route reads it. It goes to the captain's registration unless
// another is named, and without a text it names none.
const sendFile = (
  db: Database,
  seeded: Seeded,
  userId: string,
  options: {
    registrationId?: string;
    text?: { description: string | null; shownDescription: string | null };
    // For a request that is sent twice. A request without one names a new key.
    fileKey?: string;
  } = {},
): ReturnType<typeof createOrReplaceSubmission> => {
  const registrationId = options.registrationId ?? seeded.registrationId;
  const prefix = buildSubmissionRegistrationPrefix(seeded.competitionId, registrationId);
  const metadata = parseSubmissionFileMetadata({
    fileKey: options.fileKey ?? `${prefix}${randomUUID()}`,
    fileName: "karya.pdf",
    fileSizeBytes: 100,
    ...options.text,
  });
  if (metadata instanceof SubmissionError) throw metadata;
  return createOrReplaceSubmission(
    seeded.competitionId,
    registrationId,
    userId,
    metadata,
    db,
    seeded.uploadAt,
  );
};

// A registered team of two whose captain's row holds version 1, with a text that the captain wrote
// when one is named.
const seedEntryWithOneFile = async (db: Database, description?: string): Promise<Seeded> => {
  const id = randomUUID().slice(0, 8);
  const organiser = await seedPerson(db, MARKER);
  const captain = await seedPerson(db, MARKER);
  const member = await seedPerson(db, MARKER);
  const eventStartAt = new Date(Date.now() + 60 * DAY_MS);
  const [institution] = await db
    .insert(schema.institutions)
    .values({
      slug: `${MARKER}-inst-${id}`,
      institutionType: "company",
      displayName: `Balapan ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id });
  await db.insert(schema.institutionMemberships).values({
    institutionId: institution!.id,
    userId: organiser.id,
    membershipRole: "institution_owner",
    status: "active",
  });
  const [competition] = await db
    .insert(schema.competitions)
    .values({
      institutionId: institution!.id,
      slug: `${MARKER}-comp-${id}`,
      title: `Lomba Balapan ${id}`,
      description: "Deskripsi lomba untuk pengujian.",
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 4,
      location: "online",
      status: "published",
      publishedAt: new Date(),
      registrationStartAt: new Date(Date.now() - DAY_MS),
      registrationEndAt: new Date(Date.now() + 30 * DAY_MS),
      eventStartAt,
      eventEndAt: new Date(Date.now() + 65 * DAY_MS),
    })
    .returning({ id: schema.competitions.id });
  await db.insert(schema.competitionContacts).values({
    competitionId: competition!.id,
    name: "Panitia Uji",
    phone: "6281234567890",
    roleLabel: "Panitia",
  });
  const categoryId = await plantCabangFromCompetition(db, competition!.id);
  const world: SeededTeamCompetition = {
    institutionId: institution!.id,
    institutionSlug: `${MARKER}-inst-${id}`,
    organiserId: organiser.id,
    competitionId: competition!.id,
    competitionSlug: `${MARKER}-comp-${id}`,
    categoryId,
  };
  const teamId = await seedTeam(db, world, captain, [member]);
  const registered = await submitTeamRegistration(captain.id, competition!.id, teamId, db);
  const captainRow = registered.registrations.find((row) => row.studentId === captain.id);
  const memberRow = registered.registrations.find((row) => row.studentId === member.id);
  if (!captainRow || !memberRow) throw new Error("no registration row for a person of the team");

  const seeded: Seeded = {
    competitionId: competition!.id,
    teamId,
    registrationId: captainRow.id,
    memberRegistrationId: memberRow.id,
    captainId: captain.id,
    memberId: member.id,
    // Inside the submission window, which opens with the event.
    uploadAt: new Date(eventStartAt.getTime() + DAY_MS),
  };
  const text = description === undefined ? undefined : { description, shownDescription: null };
  await sendFile(db, seeded, captain.id, { text });
  return seeded;
};

let control: Connection;
let holder: Connection;
let firstUploader: Connection;
let secondUploader: Connection;

const purgeMarkedRows = async (): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;

  await control.sql`delete from competitions where slug like ${slug}`;
  await control.sql`
    delete from institution_memberships where institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`delete from institutions where slug like ${slug}`;
  await control.sql`delete from users where username like ${username}`;
};

const countMarkedSurvivors = async (): Promise<Record<string, number>> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;
  const rows = await control.sql<{ table_name: string; count: string }[]>`
    select 'competitions' as table_name, count(*) as count from competitions where slug like ${slug}
    union all
    select 'institutions', count(*) from institutions where slug like ${slug}
    union all
    select 'users', count(*) from users where username like ${username}
    union all
    select 'submissions', count(*) from competition_submissions where submitted_by_id in
      (select id from users where username like ${username})`;
  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.count)]));
};

const purgeOnSignal = () => {
  void purgeMarkedRows().catch(() => undefined);
};

// Ends once each writer is blocked by somebody.
const awaitEachWriterBlocked = async (writerPids: number[]) => {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const blocked = await Promise.all(
      writerPids.map(async (pid) => {
        const blockers = await control.sql<{ pid: number }[]>`
          select unnest(pg_blocking_pids(${pid})) as pid`;
        return blockers.length > 0;
      }),
    );
    if (blocked.every(Boolean)) return;
    await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS));
  }

  throw new Error("a writer never waited for the holder");
};

type HeldTransaction = { locked: Promise<void>; release: () => void; done: Promise<unknown> };

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

// Runs the statements in a transaction of the holder, which stays open until it is released. The
// statements for the release run once it is, before the holder commits.
const holdTransaction = (
  statements: (tx: Tx) => Promise<void>,
  statementsAtRelease: (tx: Tx) => Promise<void> = async () => undefined,
): HeldTransaction => {
  let markLocked!: () => void;
  const locked = new Promise<void>((resolve) => (markLocked = resolve));
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const done = holder.db.transaction(async (tx) => {
    await statements(tx);
    markLocked();
    await released;
    await statementsAtRelease(tx);
  });

  return { locked, release, done };
};

// The first statements of an account deletion: the row of the account is held and set inactive.
const deactivateAccount = async (tx: Tx, userId: string): Promise<void> => {
  await tx
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .for("update");
  await tx.update(schema.users).set({ status: "deactivated" }).where(eq(schema.users.id, userId));
};

const refusalCodeOf = (outcome: PromiseSettledResult<unknown>): string =>
  outcome.status === "rejected" ? (outcome.reason as SubmissionError).code : outcome.status;

const holdSubmissionRow = (registrationId: string): HeldTransaction =>
  holdTransaction(async (tx) => {
    await tx
      .select({ id: schema.competitionSubmissions.id })
      .from(schema.competitionSubmissions)
      .where(eq(schema.competitionSubmissions.registrationId, registrationId))
      .for("update");
  });

// Starts the writers against the open holder, lets the holder go once each of them waits, and
// gives back how each one ended.
const runAgainstHolder = async <Result>(
  held: HeldTransaction,
  writers: { connection: Connection; write: () => Promise<Result> }[],
): Promise<PromiseSettledResult<Result>[]> => {
  // Read before any writer waits: a waiting writer holds its only connection.
  const writerPids = await Promise.all(writers.map(({ connection }) => backendPidOf(connection)));
  await held.locked;
  const settled = Promise.allSettled(writers.map(({ write }) => write()));
  try {
    await awaitEachWriterBlocked(writerPids);
  } finally {
    held.release();
    await held.done;
    await settled;
  }
  return settled;
};

const storedTextsOf = async (seeded: Seeded): Promise<Array<string | null>> => {
  const rows = await control.db
    .select({ description: schema.competitionSubmissions.description })
    .from(schema.competitionSubmissions)
    .where(
      inArray(schema.competitionSubmissions.registrationId, [
        seeded.registrationId,
        seeded.memberRegistrationId,
      ]),
    );
  return rows.map((row) => row.description);
};

const newFileKeyOf = (seeded: Seeded): string =>
  `${buildSubmissionRegistrationPrefix(seeded.competitionId, seeded.registrationId)}${randomUUID()}`;

const freezeCompetition = async (competitionId: string): Promise<void> => {
  await control.db
    .update(schema.competitions)
    .set({ frozenAt: new Date(), frozenReason: "Dibekukan untuk pemeriksaan" })
    .where(eq(schema.competitions.id, competitionId));
};

// Ends once the writer is blocked, or has ended without ever being blocked.
const awaitWriterBlockedOrEnded = async (writerPid: number, write: Promise<unknown>) => {
  let ended = false;
  const markEnded = () => {
    ended = true;
  };
  void write.then(markEnded, markEnded);
  const deadline = Date.now() + WAIT_TIMEOUT_MS;

  while (!ended && Date.now() < deadline) {
    const blockers = await control.sql<{ pid: number }[]>`
      select unnest(pg_blocking_pids(${writerPid})) as pid`;
    if (blockers.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS));
  }
};

// Every column of the stored rows of the team.
const storedRowsOf = async (seeded: Seeded) =>
  control.db
    .select()
    .from(schema.competitionSubmissions)
    .where(
      inArray(schema.competitionSubmissions.registrationId, [
        seeded.registrationId,
        seeded.memberRegistrationId,
      ]),
    )
    .orderBy(schema.competitionSubmissions.id);

// The edit of a page that shows the captain's row as it is stored now.
const editOfShownRow = async (seeded: Seeded) => {
  const [row] = await control.db
    .select()
    .from(schema.competitionSubmissions)
    .where(eq(schema.competitionSubmissions.registrationId, seeded.registrationId));
  const { version, submittedAt, description } = toCandidateSubmission(row!);

  return (db: Database, userId: string, text: string) => {
    const edit = parseSubmissionDescriptionEdit({
      description: text,
      version,
      submittedAt,
      shownDescription: description,
    });
    if (edit instanceof SubmissionError) throw edit;
    return updateSubmissionDescription(
      seeded.competitionId,
      seeded.registrationId,
      userId,
      edit,
      db,
      seeded.uploadAt,
    );
  };
};

// The connection of an upload that stops once its first transaction has committed, so that whatever
// it does after the recording waits for the release.
const pausedAfterFirstCommit = (db: Database) => {
  let markCommitted!: () => void;
  const committed = new Promise<void>((resolve) => (markCommitted = resolve));
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let paused = false;

  const pausing = Object.create(db) as Database;
  pausing.transaction = (async (body: (tx: Tx) => Promise<unknown>) => {
    const result = await db.transaction(body);
    if (!paused) {
      paused = true;
      markCommitted();
      await released;
    }
    return result;
  }) as Database["transaction"];

  return { db: pausing, committed, release };
};

const deletedKeysAsked = (): string[] => storage.deleteObject.mock.calls.map(([key]) => key);

// Runs one test on committed rows and asserts that none of them survived it.
const withPurgedRows = async (body: () => Promise<void>): Promise<void> => {
  await purgeMarkedRows();

  try {
    await body();
  } finally {
    await purgeMarkedRows();
  }

  expect(await countMarkedSurvivors()).toEqual({
    competitions: 0,
    institutions: 0,
    users: 0,
    submissions: 0,
  });
};

beforeAll(async () => {
  if (skipWithoutDatabase) return;

  control = openConnection();
  holder = openConnection();
  firstUploader = openConnection();
  secondUploader = openConnection();

  process.on("SIGINT", purgeOnSignal);
  process.on("SIGTERM", purgeOnSignal);
});

afterAll(async () => {
  if (skipWithoutDatabase) return;

  process.off("SIGINT", purgeOnSignal);
  process.off("SIGTERM", purgeOnSignal);

  await Promise.all(
    [control, holder, firstUploader, secondUploader].map((connection) => connection?.sql.end()),
  );
});

describe.skipIf(skipWithoutDatabase)("writes that meet on one entry", () => {
  it(
    "two uploads at once on one registration get two versions and two notices",
    async () => {
      await withPurgedRows(async () => {
        const seeded = await seedEntryWithOneFile(control.db);
        await Promise.all(afterAnswer.splice(0));
        spies.enqueueSubmissionReceived.mockClear();

        const outcomes = await runAgainstHolder(holdSubmissionRow(seeded.registrationId), [
          {
            connection: firstUploader,
            write: () => sendFile(firstUploader.db, seeded, seeded.captainId),
          },
          {
            connection: secondUploader,
            write: () => sendFile(secondUploader.db, seeded, seeded.memberId),
          },
        ]);

        await Promise.all(afterAnswer.splice(0));
        const [stored] = await control.db
          .select({ version: schema.competitionSubmissions.version })
          .from(schema.competitionSubmissions)
          .where(eq(schema.competitionSubmissions.registrationId, seeded.registrationId));
        const noticeVersions = spies.enqueueSubmissionReceived.mock.calls.map(
          ([payload]) => payload.version,
        );
        const versions = outcomes.map((outcome) =>
          outcome.status === "fulfilled" ? outcome.value.version : outcome.reason,
        );

        expect(versions.sort()).toEqual([2, 3]);
        expect(stored!.version).toBe(3);
        expect([...new Set(noticeVersions)].sort()).toEqual([2, 3]);
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "an upload that meets an edit stores the edited text",
    async () => {
      await withPurgedRows(async () => {
        const seeded = await seedEntryWithOneFile(control.db, "Tautan lama");
        const edit = holdTransaction(async (tx) => {
          await acquireEntrySubmissionLock(tx, {
            id: seeded.registrationId,
            teamId: seeded.teamId,
          });
          await tx
            .update(schema.competitionSubmissions)
            .set({ description: "Tautan baru" })
            .where(eq(schema.competitionSubmissions.registrationId, seeded.registrationId));
        });

        const [outcome] = await runAgainstHolder(edit, [
          {
            connection: firstUploader,
            write: () => sendFile(firstUploader.db, seeded, seeded.captainId),
          },
        ]);

        await Promise.all(afterAnswer.splice(0));
        expect(outcome!.status).toBe("fulfilled");
        expect(await storedTextsOf(seeded)).toEqual(["Tautan baru"]);
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "an upload that meets the deletion of the writer does not store the text",
    async () => {
      await withPurgedRows(async () => {
        const seeded = await seedEntryWithOneFile(control.db, "Tautan terhapus");
        // The statements of the account deletion that an upload can run into.
        const deletion = holdTransaction(async (tx) => {
          await deactivateAccount(tx, seeded.captainId);
          await tx
            .update(schema.competitionSubmissions)
            .set({ description: null, descriptionById: null })
            .where(eq(schema.competitionSubmissions.descriptionById, seeded.captainId));
        });

        const [outcome] = await runAgainstHolder(deletion, [
          {
            connection: firstUploader,
            write: () =>
              sendFile(firstUploader.db, seeded, seeded.memberId, {
                registrationId: seeded.memberRegistrationId,
              }),
          },
        ]);

        await Promise.all(afterAnswer.splice(0));
        expect(outcome!.status).toBe("fulfilled");
        expect(await storedTextsOf(seeded)).toEqual([null, null]);
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "an edit that waits for another edit from the same shown state is refused",
    async () => {
      await withPurgedRows(async () => {
        const seeded = await seedEntryWithOneFile(control.db, "Tautan lama");
        await Promise.all(afterAnswer.splice(0));
        const editOnto = await editOfShownRow(seeded);

        const outcomes = await runAgainstHolder(holdSubmissionRow(seeded.registrationId), [
          {
            connection: firstUploader,
            write: () => editOnto(firstUploader.db, seeded.captainId, "Tautan kapten"),
          },
          {
            connection: secondUploader,
            write: () => editOnto(secondUploader.db, seeded.memberId, "Tautan anggota"),
          },
        ]);

        const saved = outcomes.flatMap((outcome) =>
          outcome.status === "fulfilled" ? [outcome.value.description] : [],
        );
        const refused = outcomes.flatMap((outcome) =>
          outcome.status === "rejected" ? [(outcome.reason as SubmissionError).code] : [],
        );
        expect({ saved: saved.length, refused }).toEqual({
          saved: 1,
          refused: ["submission_changed_since_seen"],
        });
        expect(await storedTextsOf(seeded)).toEqual(saved);
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "an upload of a person whose account is deleted meanwhile stores nothing",
    async () => {
      await withPurgedRows(async () => {
        const seeded = await seedEntryWithOneFile(control.db);
        await Promise.all(afterAnswer.splice(0));
        const before = await storedRowsOf(seeded);
        storage.deleteObject.mockClear();
        const deletion = holdTransaction((tx) => deactivateAccount(tx, seeded.memberId));

        const [outcome] = await runAgainstHolder(deletion, [
          {
            connection: firstUploader,
            write: () =>
              sendFile(firstUploader.db, seeded, seeded.memberId, {
                registrationId: seeded.memberRegistrationId,
                text: { description: "Tautan baru", shownDescription: null },
              }),
          },
        ]);

        await Promise.all(afterAnswer.splice(0));
        expect(refusalCodeOf(outcome!)).toBe("submission_registration_not_found");
        expect(await storedRowsOf(seeded)).toEqual(before);
        const [refusedKey] = storage.headObject.mock.lastCall!;
        expect(storage.deleteObject.mock.calls).toEqual([[refusedKey, 5000]]);
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "an upload whose file a refused request deletes before the recording writes no row",
    async () => {
      await withPurgedRows(async () => {
        const seeded = await seedEntryWithOneFile(control.db);
        await Promise.all(afterAnswer.splice(0));
        const before = await storedRowsOf(seeded);
        const fileKey = newFileKeyOf(seeded);
        storage.deleteObject.mockClear();

        // Holds the first request once it has confirmed its file and before it records it.
        let markConfirmed!: () => void;
        const confirmed = new Promise<void>((resolve) => (markConfirmed = resolve));
        let release!: () => void;
        const released = new Promise<void>((resolve) => (release = resolve));
        storage.readObjectHead.mockImplementationOnce(async () => {
          markConfirmed();
          await released;
          return new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
        });
        const first = sendFile(firstUploader.db, seeded, seeded.captainId, { fileKey });
        const firstSettled = Promise.allSettled([first]);

        try {
          await confirmed;
          await freezeCompetition(seeded.competitionId);
          const second = sendFile(secondUploader.db, seeded, seeded.captainId, { fileKey });
          await expect(second).rejects.toMatchObject({ code: "competition_frozen" });
          expect(storage.deleteObject.mock.calls).toEqual([[fileKey, 5000]]);
        } finally {
          release();
          await firstSettled;
        }

        const [firstOutcome] = await firstSettled;
        expect(refusalCodeOf(firstOutcome!)).toBe("submission_file_missing");
        expect(await storedRowsOf(seeded)).toEqual(before);
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "an upload whose file is deleted while it waits for the lock of the entry writes no row",
    async () => {
      await withPurgedRows(async () => {
        const seeded = await seedEntryWithOneFile(control.db);
        await Promise.all(afterAnswer.splice(0));
        const before = await storedRowsOf(seeded);
        const fileKey = newFileKeyOf(seeded);
        const refusedDelete = holdTransaction(
          (tx) =>
            acquireEntrySubmissionLock(tx, { id: seeded.registrationId, teamId: seeded.teamId }),
          () => storage.deleteObject(fileKey),
        );

        const [outcome] = await runAgainstHolder(refusedDelete, [
          {
            connection: firstUploader,
            write: () => sendFile(firstUploader.db, seeded, seeded.captainId, { fileKey }),
          },
        ]);

        expect(refusalCodeOf(outcome!)).toBe("submission_file_missing");
        expect(await storedRowsOf(seeded)).toEqual(before);
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "a request refused after the file of its key was recorded deletes nothing",
    async () => {
      await withPurgedRows(async () => {
        const seeded = await seedEntryWithOneFile(control.db);
        const fileKey = newFileKeyOf(seeded);
        await sendFile(control.db, seeded, seeded.captainId, { fileKey });
        await Promise.all(afterAnswer.splice(0));
        const recorded = await storedRowsOf(seeded);
        await freezeCompetition(seeded.competitionId);
        storage.deleteObject.mockClear();

        const second = sendFile(control.db, seeded, seeded.captainId, { fileKey });

        await expect(second).rejects.toMatchObject({ code: "competition_frozen" });
        expect(storage.deleteObject).not.toHaveBeenCalled();
        expect(await storedRowsOf(seeded)).toEqual(recorded);
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "a refusal that arrives while the file of its key is being recorded deletes nothing",
    async () => {
      await withPurgedRows(async () => {
        const seeded = await seedEntryWithOneFile(control.db);
        await Promise.all(afterAnswer.splice(0));
        const fileKey = newFileKeyOf(seeded);
        const firstPid = await backendPidOf(firstUploader);
        const secondPid = await backendPidOf(secondUploader);
        storage.deleteObject.mockClear();
        const rowLock = holdSubmissionRow(seeded.registrationId);
        await rowLock.locked;

        // The first request holds the lock of the entry and waits for the row.
        const first = sendFile(firstUploader.db, seeded, seeded.captainId, { fileKey });
        const firstSettled = Promise.allSettled([first]);
        let secondSettled: Promise<PromiseSettledResult<unknown>[]> | undefined;
        try {
          await awaitEachWriterBlocked([firstPid]);
          await freezeCompetition(seeded.competitionId);
          const second = sendFile(secondUploader.db, seeded, seeded.captainId, { fileKey });
          secondSettled = Promise.allSettled([second]);
          await awaitWriterBlockedOrEnded(secondPid, second);
        } finally {
          rowLock.release();
          await rowLock.done;
          await firstSettled;
          await secondSettled;
        }

        await Promise.all(afterAnswer.splice(0));
        const [firstOutcome] = await firstSettled;
        const [secondOutcome] = await secondSettled!;
        expect(firstOutcome!.status).toBe("fulfilled");
        expect(refusalCodeOf(secondOutcome!)).toBe("competition_frozen");
        expect(storage.deleteObject.mock.calls.flat()).not.toContain(fileKey);
        const rows = await storedRowsOf(seeded);
        expect(rows.map((row) => row.fileKey)).toEqual([fileKey]);
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "a replaced file that a repeated request records again before its delete stays in storage",
    async () => {
      await withPurgedRows(async () => {
        const seeded = await seedEntryWithOneFile(control.db);
        const keyOne = newFileKeyOf(seeded);
        await sendFile(control.db, seeded, seeded.captainId, { fileKey: keyOne });
        await Promise.all(afterAnswer.splice(0));

        const replacement = pausedAfterFirstCommit(firstUploader.db);
        const replacing = sendFile(replacement.db, seeded, seeded.captainId);
        const replacingSettled = Promise.allSettled([replacing]);
        try {
          await replacement.committed;
          await sendFile(secondUploader.db, seeded, seeded.captainId, { fileKey: keyOne });
        } finally {
          replacement.release();
          await replacingSettled;
        }

        await Promise.all(afterAnswer.splice(0));
        const [replacingOutcome] = await replacingSettled;
        expect(replacingOutcome!.status).toBe("fulfilled");
        const rows = await storedRowsOf(seeded);
        expect(rows.map((row) => row.fileKey)).toEqual([keyOne]);
        expect(await storage.headObject(keyOne)).not.toBeNull();
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "the object a replacement supersedes is deleted once",
    async () => {
      await withPurgedRows(async () => {
        const seeded = await seedEntryWithOneFile(control.db);
        const [before] = await storedRowsOf(seeded);
        storage.deleteObject.mockClear();

        await sendFile(control.db, seeded, seeded.captainId);
        await Promise.all(afterAnswer.splice(0));

        expect(deletedKeysAsked()).toEqual([before!.fileKey]);
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "an edit of a person whose account is deleted meanwhile stores nothing",
    async () => {
      await withPurgedRows(async () => {
        // The captain sent the file and the member wrote its text.
        const seeded = await seedEntryWithOneFile(control.db);
        const writeAsTeammate = await editOfShownRow(seeded);
        await writeAsTeammate(control.db, seeded.memberId, "Tautan rekan");
        await Promise.all(afterAnswer.splice(0));
        const editOnto = await editOfShownRow(seeded);
        const deletion = holdTransaction(
          (tx) => deactivateAccount(tx, seeded.captainId),
          // The account deletion empties the file of the rows this account sent.
          async (tx) => {
            await tx
              .update(schema.competitionSubmissions)
              .set({ fileKey: DEIDENTIFIED_TEXT, fileName: DEIDENTIFIED_TEXT })
              .where(eq(schema.competitionSubmissions.submittedById, seeded.captainId));
          },
        );

        const [outcome] = await runAgainstHolder(deletion, [
          {
            connection: firstUploader,
            write: () => editOnto(firstUploader.db, seeded.captainId, "Tautan kapten"),
          },
        ]);

        expect(refusalCodeOf(outcome!)).toBe("submission_registration_not_found");
        expect(await storedTextsOf(seeded)).toEqual(["Tautan rekan"]);
      });
    },
    TEST_TIMEOUT_MS,
  );
});
