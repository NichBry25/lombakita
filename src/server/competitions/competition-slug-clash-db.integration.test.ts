// @vitest-environment node
//
// TWO COMPETITIONS TAKING ONE ADDRESS AT THE SAME MOMENT.
//
// One connection writes a competition with the address and holds its transaction open. The service
// runs on a second connection: its free-address check cannot see that row, so its own write waits on
// the database. The open transaction commits only after `pg_blocking_pids` shows the service waiting
// behind it, so every run meets the same clash in the same order. Everything written carries MARKER
// and is deleted again, and what survived is asserted.

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  deriveSlugBaseFromTitle,
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { parseCompetitionCreateInput } from "@/server/competitions/competition-core";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import { seedPerson } from "@/server/testing/team-seed";

const MARKER = "slugclash";
const DAY_MS = 24 * 60 * 60 * 1000;
const BLOCK_TIMEOUT_MS = 5_000;
const BLOCK_POLL_MS = 5;

type Connection = { sql: postgres.Sql; db: ReturnType<typeof drizzle<typeof schema>> };
type Transaction = Parameters<Parameters<Connection["db"]["transaction"]>[0]>[0];
type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

const openConnection = (): Connection => {
  // One backend per connection, never recycled: the wait is read against its pid.
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) };
};

let control: Connection;
let holder: Connection;
let writer: Connection;
let holderPid: number;
let writerPid: number;

const backendPidOf = async (connection: Connection): Promise<number> => {
  const rows = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(rows[0]!.pid);
};

const awaitWriterBlockedByHolder = async (): Promise<void> => {
  const deadline = Date.now() + BLOCK_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const [row] = await control.sql<{ blocked: boolean }[]>`
      select ${holderPid}::int = any(pg_blocking_pids(${writerPid}::int)) as blocked`;
    if (row?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, BLOCK_POLL_MS));
  }
  throw new Error("The service never waited behind the open transaction");
};

const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

// Runs the service against a write that is not committed yet, and commits that write once the
// service waits on it.
const meetingUncommitted = async <T>(
  heldWrite: (tx: Transaction) => Promise<unknown>,
  work: () => Promise<T>,
): Promise<Settled<T>> => {
  let markWritten!: () => void;
  const written = new Promise<void>((resolve) => (markWritten = resolve));
  let allowCommit!: () => void;
  const commitAllowed = new Promise<void>((resolve) => (allowCommit = resolve));
  const holding = holder.db.transaction(async (tx) => {
    await heldWrite(tx);
    markWritten();
    await commitAllowed;
  });
  await Promise.race([written, holding]);

  const outcome = settle(work());
  try {
    await awaitWriterBlockedByHolder();
  } finally {
    allowCommit();
    await holding;
    await outcome;
  }
  return outcome;
};

type Workspace = { institutionId: string; institutionSlug: string; ownerId: string };

const seedWorkspace = async (): Promise<Workspace> => {
  const owner = await seedPerson(control.db, MARKER);
  const institutionSlug = `${MARKER}-inst-${randomUUID().slice(0, 8)}`;
  const [institution] = await control.db
    .insert(schema.institutions)
    .values({
      slug: institutionSlug,
      institutionType: "company",
      displayName: institutionSlug,
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id });
  await control.db.insert(schema.institutionMemberships).values({
    institutionId: institution!.id,
    userId: owner.id,
    membershipRole: "institution_owner",
    status: "active",
  });
  return { institutionId: institution!.id, institutionSlug, ownerId: owner.id };
};

const draftRow = (workspace: Workspace, slug: string) => ({
  institutionId: workspace.institutionId,
  slug,
  title: slug,
});

const seedDraft = async (workspace: Workspace, slug: string): Promise<string> => {
  const [row] = await control.db
    .insert(schema.competitions)
    .values(draftRow(workspace, slug))
    .returning({ id: schema.competitions.id });
  return row!.id;
};

const seedPublished = async (workspace: Workspace, slug: string): Promise<string> => {
  const now = Date.now();
  const [row] = await control.db
    .insert(schema.competitions)
    .values({
      ...draftRow(workspace, slug),
      status: "published",
      publishedAt: new Date(now - DAY_MS),
      mode: "individual",
      minTeamSize: 1,
      maxTeamSize: 1,
      registrationStartAt: new Date(now - DAY_MS),
      registrationEndAt: new Date(now + 30 * DAY_MS),
      eventStartAt: new Date(now + 60 * DAY_MS),
      eventEndAt: new Date(now + 61 * DAY_MS),
      resultAnnouncementAt: new Date(now + 70 * DAY_MS),
      updatedAt: new Date(now),
    })
    .returning({ id: schema.competitions.id });
  await control.db.insert(schema.competitionContacts).values({
    competitionId: row!.id,
    name: "Panitia Uji",
    phone: "6281234567890",
    roleLabel: "Panitia",
  });
  await plantCabangFromCompetition(control.db, row!.id);
  return row!.id;
};

const createInputOf = (workspace: Workspace, title: string, slug?: string) =>
  parseCompetitionCreateInput({
    institutionSlug: workspace.institutionSlug,
    title,
    description: "Uraian lomba",
    topics: ["hackathon"],
    ...(slug === undefined ? {} : { slug }),
  });

const slugTaken = {
  ok: false,
  error: expect.objectContaining({ code: "competition_slug_taken", httpStatus: 409 }),
};

const freshSlug = (): string => `${MARKER}-${randomUUID().slice(0, 8)}`;

const purgeMarkedRows = async (): Promise<void> => {
  const institution = `${MARKER}-inst-%`;
  await control.sql`delete from competitions where institution_id in
    (select id from institutions where slug like ${institution})`;
  await control.sql`delete from institution_memberships where institution_id in
    (select id from institutions where slug like ${institution})`;
  await control.sql`delete from institutions where slug like ${institution}`;
  await control.sql`delete from users where username like ${`${MARKER}_%`}`;
};

const countMarkedRows = async (): Promise<number> => {
  const [row] = await control.sql<{ count: number }[]>`
    select (
      (select count(*) from institutions where slug like ${`${MARKER}-inst-%`}) +
      (select count(*) from users where username like ${`${MARKER}_%`})
    )::int as count`;
  return row!.count;
};

const purgeOnSignal = () => {
  void purgeMarkedRows().catch(() => undefined);
};

describe.skipIf(skipWithoutDatabase)("an address taken while a competition is written", () => {
  beforeAll(async () => {
    control = openConnection();
    holder = openConnection();
    writer = openConnection();
    holderPid = await backendPidOf(holder);
    writerPid = await backendPidOf(writer);
    await purgeMarkedRows();

    process.on("SIGINT", purgeOnSignal);
    process.on("SIGTERM", purgeOnSignal);
  });

  afterEach(async () => {
    await purgeMarkedRows();
  });

  afterAll(async () => {
    process.off("SIGINT", purgeOnSignal);
    process.off("SIGTERM", purgeOnSignal);

    try {
      expect(await countMarkedRows()).toBe(0);
    } finally {
      await Promise.all([control, holder, writer].map((connection) => connection.sql.end()));
    }
  });

  it("gives a competition without an own address the next free one", async () => {
    const workspace = await seedWorkspace();
    const title = `Lomba serentak ${randomUUID().slice(0, 8)}`;
    const address = deriveSlugBaseFromTitle(title);

    const outcome = await meetingUncommitted(
      (tx) => tx.insert(schema.competitions).values(draftRow(workspace, address)),
      () => createCompetitionDraft(workspace.ownerId, createInputOf(workspace, title), writer.db),
    );

    expect(outcome).toEqual({
      ok: true,
      value: expect.objectContaining({ slug: `${address}-2` }),
    });
  });

  it("answers competition_slug_taken to a competition created with an own address", async () => {
    const workspace = await seedWorkspace();
    const address = freshSlug();

    const outcome = await meetingUncommitted(
      (tx) => tx.insert(schema.competitions).values(draftRow(workspace, address)),
      () =>
        createCompetitionDraft(
          workspace.ownerId,
          createInputOf(workspace, "Lomba dengan alamat", address),
          writer.db,
        ),
    );

    expect(outcome).toEqual(slugTaken);
  });

  it("answers competition_slug_taken to the edit of a draft", async () => {
    const workspace = await seedWorkspace();
    const competitionId = await seedDraft(workspace, freshSlug());
    const address = freshSlug();

    const outcome = await meetingUncommitted(
      (tx) => tx.insert(schema.competitions).values(draftRow(workspace, address)),
      () => updateCompetitionDraft(workspace.ownerId, competitionId, { slug: address }, writer.db),
    );

    expect(outcome).toEqual(slugTaken);
  });

  // A published competition refuses a change of its address, so its edit meets the unique index only
  // when it writes back an address that the row has lost without a new edit stamp.
  it("answers competition_slug_taken to the edit of a published competition", async () => {
    const workspace = await seedWorkspace();
    const address = freshSlug();
    const competitionId = await seedPublished(workspace, address);

    const outcome = await meetingUncommitted(
      async (tx) => {
        await tx
          .update(schema.competitions)
          .set({ slug: freshSlug() })
          .where(eq(schema.competitions.id, competitionId));
        await tx.insert(schema.competitions).values(draftRow(workspace, address));
      },
      () => updateCompetitionDraft(workspace.ownerId, competitionId, { slug: address }, writer.db),
    );

    expect(outcome).toEqual(slugTaken);
  });
});
