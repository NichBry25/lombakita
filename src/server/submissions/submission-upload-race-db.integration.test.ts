// @vitest-environment node
//
// TWO UPLOADS AT ONCE ON ONE REGISTRATION, AGAINST A REAL POSTGRES.
//
// One connection cannot wait on itself, so this file COMMITS, on four connections: a control that
// seeds and reads, a holder that keeps the stored row locked, and one connection for each upload.
// Both uploads are confirmed waiting by polling `pg_blocking_pids`, never by a timer, before the
// holder lets go. Storage and the queue are replaced. Everything it writes carries MARKER and is
// deleted again, and what survived is asserted.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { Database } from "@/server/db/client";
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

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  isR2Available: () => true,
  headObject: async () => ({ sizeBytes: 100 }),
  readObjectHead: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
  deleteObject: async () => undefined,
  listObjects: async () => [],
}));

import * as schema from "@/server/db/schema";
import { buildSubmissionRegistrationPrefix } from "@/server/submissions/submission-constants";
import { createOrReplaceSubmission } from "@/server/submissions/submission-service";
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
  registrationId: string;
  captainId: string;
  memberId: string;
  uploadAt: Date;
};

const sendFile = (
  db: Database,
  seeded: Seeded,
  userId: string,
): ReturnType<typeof createOrReplaceSubmission> => {
  const prefix = buildSubmissionRegistrationPrefix(seeded.competitionId, seeded.registrationId);
  return createOrReplaceSubmission(
    seeded.competitionId,
    seeded.registrationId,
    userId,
    { fileKey: `${prefix}${randomUUID()}`, fileName: "karya.pdf", fileSizeBytes: 100 },
    db,
    seeded.uploadAt,
  );
};

// A registered team of two whose captain's row holds version 1.
const seedEntryWithOneFile = async (db: Database): Promise<Seeded> => {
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
  if (!captainRow) throw new Error("no registration row for the captain");

  const seeded: Seeded = {
    competitionId: competition!.id,
    registrationId: captainRow.id,
    captainId: captain.id,
    memberId: member.id,
    // Inside the submission window, which opens with the event.
    uploadAt: new Date(eventStartAt.getTime() + DAY_MS),
  };
  await sendFile(db, seeded, captain.id);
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

// Ends once each upload waits for a lock that the holder or the other upload holds.
const awaitBothUploadsWaiting = async (holderPid: number, uploadPids: number[]) => {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const waiting = await Promise.all(
      uploadPids.map(async (pid) => {
        const blockers = await control.sql<{ pid: number }[]>`
          select unnest(pg_blocking_pids(${pid})) as pid`;
        return blockers.some((row) => [holderPid, ...uploadPids].includes(Number(row.pid)));
      }),
    );
    if (waiting.every(Boolean)) return;
    await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS));
  }

  throw new Error("the two uploads never both waited for the locked row");
};

type HeldRow = { locked: Promise<void>; release: () => void; done: Promise<unknown> };

const holdSubmissionRow = (registrationId: string): HeldRow => {
  let markLocked!: () => void;
  const locked = new Promise<void>((resolve) => (markLocked = resolve));
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const done = holder.db.transaction(async (tx) => {
    await tx
      .select({ id: schema.competitionSubmissions.id })
      .from(schema.competitionSubmissions)
      .where(eq(schema.competitionSubmissions.registrationId, registrationId))
      .for("update");
    markLocked();
    await released;
  });

  return { locked, release, done };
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

describe.skipIf(skipWithoutDatabase)("uploads that meet on one stored row", () => {
  it(
    "two uploads at once on one registration get two versions and two notices",
    async () => {
      await purgeMarkedRows();

      try {
        const seeded = await seedEntryWithOneFile(control.db);
        await Promise.all(afterAnswer.splice(0));
        spies.enqueueSubmissionReceived.mockClear();

        // Read before any writer waits: a waiting writer holds its only connection.
        const holderPid = await backendPidOf(holder);
        const uploadPids = [await backendPidOf(firstUploader), await backendPidOf(secondUploader)];

        const held = holdSubmissionRow(seeded.registrationId);
        await held.locked;
        const uploads = [
          sendFile(firstUploader.db, seeded, seeded.captainId),
          sendFile(secondUploader.db, seeded, seeded.memberId),
        ];
        const settled = Promise.allSettled(uploads);
        try {
          await awaitBothUploadsWaiting(holderPid, uploadPids);
        } finally {
          held.release();
          await held.done;
          await settled;
        }

        const records = await Promise.all(uploads);
        await Promise.all(afterAnswer.splice(0));
        const [stored] = await control.db
          .select({ version: schema.competitionSubmissions.version })
          .from(schema.competitionSubmissions)
          .where(eq(schema.competitionSubmissions.registrationId, seeded.registrationId));
        const noticeVersions = spies.enqueueSubmissionReceived.mock.calls.map(
          ([payload]) => payload.version,
        );

        expect(records.map((record) => record.version).sort()).toEqual([2, 3]);
        expect(stored!.version).toBe(3);
        expect([...new Set(noticeVersions)].sort()).toEqual([2, 3]);
      } finally {
        await purgeMarkedRows();
      }

      expect(await countMarkedSurvivors()).toEqual({
        competitions: 0,
        institutions: 0,
        users: 0,
        submissions: 0,
      });
    },
    TEST_TIMEOUT_MS,
  );
});
