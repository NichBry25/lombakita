// @vitest-environment node
//
// THE QUESTION ABOUT A COLLEAGUE'S EDIT, ASKED WHILE THE COLLEAGUE'S SAVE IS STILL OPEN.
//
// One connection cannot wait on itself, so this file COMMITS, on three connections: a control that
// seeds and reads, the colleague whose transaction is held open after its writes, and the caller
// whose save has to queue behind it. The caller is confirmed PARKED by polling `pg_blocking_pids`,
// never by a timer, before the colleague commits. Everything it writes carries MARKER and is deleted
// again, and what survived is asserted.

import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

// This process has no queue, so the enqueues of a save are replaced.
vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueCompetitionSearchSync: vi.fn(async () => ({})),
  enqueueCompetitionEdited: vi.fn(async () => ({})),
}));

import * as schema from "@/server/db/schema";
import { AccessError } from "@/server/auth/access-core";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { CompetitionError } from "@/server/competitions/competition-core";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { setCompetitionRequiredDocumentsForEditor } from "@/server/competitions/competition-required-documents-service";
import { setCompetitionRoundsForEditor } from "@/server/competitions/competition-rounds-service";
import { updateCompetitionDraft } from "@/server/competitions/competition-service";

const MARKER = "parteditrace";
const DAY_MS = 24 * 60 * 60 * 1000;
const PARK_TIMEOUT_MS = 5_000;
const PARK_POLL_MS = 5;

type Connection = {
  sql: postgres.Sql;
  db: ReturnType<typeof drizzle<typeof schema>>;
};

const openConnection = (): Connection => {
  // One connection per writer, never recycled: the wait graph is read against the pid of the
  // backend each writer's queries land on.
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) };
};

let control: Connection;
let colleagueConnection: Connection;
let myConnection: Connection;
let colleaguePid: number;
let myPid: number;

const backendPidOf = async (connection: Connection): Promise<number> => {
  const rows = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(rows[0]!.pid);
};

const awaitParkedBehindColleague = async (): Promise<void> => {
  const deadline = Date.now() + PARK_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const blockers = await control.sql<{ pid: number }[]>`
      select unnest(pg_blocking_pids(${myPid})) as pid`;
    if (blockers.some((row) => Number(row.pid) === colleaguePid)) return;
    await new Promise((resolve) => setTimeout(resolve, PARK_POLL_MS));
  }

  throw new Error("the save never queued behind the colleague's open transaction");
};

type Settled = { ok: true } | { ok: false; error: unknown };

const settle = (work: Promise<unknown>): Promise<Settled> =>
  work.then(
    () => ({ ok: true as const }),
    (error: unknown) => ({ ok: false as const, error }),
  );

const refusalCodeOf = (settled: Settled): string | null => {
  if (settled.ok) return null;
  return settled.error instanceof CompetitionError || settled.error instanceof AccessError
    ? settled.error.code
    : `unexpected: ${String(settled.error)}`;
};

type HeldSave = {
  // Runs its transaction to the end of its writes and then waits for `commit`.
  db: Database;
  written: Promise<void>;
  commit: () => void;
};

const holdSaveOpen = (connection: Connection): HeldSave => {
  let markWritten!: () => void;
  const written = new Promise<void>((resolve) => (markWritten = resolve));
  let commit!: () => void;
  const released = new Promise<void>((resolve) => (commit = resolve));
  const inner = connection.db as unknown as Database;

  const db = new Proxy(inner, {
    get(target, property) {
      if (property === "transaction") {
        return (body: Parameters<Database["transaction"]>[0]) =>
          target.transaction(async (tx) => {
            const result = await body(tx);
            markWritten();
            await released;
            return result;
          });
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  return { db, written, commit };
};

// Starts the caller's save while the colleague's is written and not yet committed, and answers both.
// `whileWaiting` commits on its own connection after the caller's save has queued.
const raceBehindOpenSave = async (
  colleagueSave: (db: Database) => Promise<unknown>,
  mySave: (db: Database) => Promise<unknown>,
  whileWaiting: () => Promise<unknown> = async () => undefined,
): Promise<{ theirs: Settled; mine: Settled }> => {
  const held = holdSaveOpen(colleagueConnection);
  const theirs = settle(colleagueSave(held.db));
  let mine: Promise<Settled> | null = null;

  try {
    await Promise.race([
      held.written,
      theirs.then((outcome): never => {
        throw new Error(`the colleague's save ended early: ${refusalCodeOf(outcome)}`);
      }),
    ]);
    mine = settle(mySave(myConnection.db as unknown as Database));
    await awaitParkedBehindColleague();
    await whileWaiting();
  } finally {
    held.commit();
  }

  return { theirs: await theirs, mine: await mine };
};

// ── Seeding and purging ──────────────────────────────────────────────────────────────────────

type Seeded = { competitionId: string; me: string; colleague: string };

const seedMember = async (
  institutionId: string,
  role: "institution_owner" | "institution_staff",
) => {
  const id = randomUUID().slice(0, 8);
  const [user] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_${id}@example.test`,
      username: `${MARKER}_${id}`,
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: schema.users.id });
  await control.db
    .insert(schema.institutionMemberships)
    .values({ institutionId, userId: user!.id, membershipRole: role, status: "active" });
  return user!.id;
};

const seedCompetition = async (status: "draft" | "published"): Promise<Seeded> => {
  const id = randomUUID().slice(0, 8);
  const [institution] = await control.db
    .insert(schema.institutions)
    .values({
      slug: `${MARKER}-${id}`,
      institutionType: "company",
      displayName: `Balapan ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id });
  const me = await seedMember(institution!.id, "institution_owner");
  const colleague = await seedMember(institution!.id, "institution_staff");
  const [competition] = await control.db
    .insert(schema.competitions)
    .values({
      institutionId: institution!.id,
      createdByUserId: me,
      slug: `${MARKER}-${id}`,
      title: `Lomba Balapan ${id}`,
      description: "Deskripsi lomba untuk pengujian.",
      mode: "individual",
      location: "online",
      status,
      publishedAt: status === "published" ? new Date() : null,
      registrationStartAt: new Date(Date.now() - DAY_MS),
      registrationEndAt: new Date(Date.now() + 30 * DAY_MS),
      eventStartAt: new Date(Date.now() + 40 * DAY_MS),
      eventEndAt: new Date(Date.now() + 41 * DAY_MS),
    })
    .returning({ id: schema.competitions.id });
  await control.db.insert(schema.competitionContacts).values({
    competitionId: competition!.id,
    name: "Panitia Uji",
    phone: "6281234567890",
    roleLabel: "Panitia",
    sortOrder: 0,
  });
  return { competitionId: competition!.id, me, colleague };
};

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
    select 'users', count(*) from users where username like ${username}`;
  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.count)]));
};

const purgeOnSignal = () => {
  void purgeMarkedRows().catch(() => undefined);
};

beforeAll(async () => {
  if (skipWithoutDatabase) return;

  control = openConnection();
  colleagueConnection = openConnection();
  myConnection = openConnection();

  // Read before any writer runs: a writer parked on a lock holds its only connection.
  colleaguePid = await backendPidOf(colleagueConnection);
  myPid = await backendPidOf(myConnection);

  await control.sql.unsafe("set lock_timeout = '10s'");
  await purgeMarkedRows();

  process.on("SIGINT", purgeOnSignal);
  process.on("SIGTERM", purgeOnSignal);
});

afterEach(async () => {
  if (skipWithoutDatabase) return;
  await purgeMarkedRows();
});

afterAll(async () => {
  if (skipWithoutDatabase) return;

  process.off("SIGINT", purgeOnSignal);
  process.off("SIGTERM", purgeOnSignal);

  try {
    await purgeMarkedRows();
    const survivors = await countMarkedSurvivors();
    const leaked = Object.entries(survivors).filter(([, count]) => count > 0);
    expect(
      leaked,
      `this harness commits real rows and left some behind: ${JSON.stringify(survivors)}`,
    ).toEqual([]);
  } finally {
    await Promise.all([
      control?.sql.end(),
      colleagueConnection?.sql.end(),
      myConnection?.sql.end(),
    ]);
  }
});

describe.skipIf(skipWithoutDatabase)("a colleague's save that is still open", () => {
  it("is asked about on the main fields of a draft", async () => {
    const seeded = await seedCompetition("draft");

    const { theirs, mine } = await raceBehindOpenSave(
      (db) =>
        updateCompetitionDraft(seeded.colleague, seeded.competitionId, { title: "Isi B" }, db),
      (db) =>
        updateCompetitionDraft(
          seeded.me,
          seeded.competitionId,
          { title: "Isi C", seenEditedAt: null },
          db,
        ),
    );

    const [stored] = await control.sql<{ title: string }[]>`
      select title from competitions where id = ${seeded.competitionId}`;
    expect({
      theirs: refusalCodeOf(theirs),
      mine: refusalCodeOf(mine),
      stored: stored!.title,
    }).toEqual({ theirs: null, mine: "competition_changed_by_other", stored: "Isi B" });
  });

  it("is asked about on the stages of a published competition", async () => {
    const seeded = await seedCompetition("published");

    const { theirs, mine } = await raceBehindOpenSave(
      (db) =>
        setCompetitionRoundsForEditor(
          seeded.colleague,
          seeded.competitionId,
          { rounds: [{ title: "Isi B" }] },
          db,
        ),
      (db) =>
        setCompetitionRoundsForEditor(
          seeded.me,
          seeded.competitionId,
          { rounds: [{ title: "Isi C" }], seenEditedAt: null },
          db,
        ),
    );

    const stored = await control.sql<{ title: string }[]>`
      select title from competition_rounds where competition_id = ${seeded.competitionId}`;
    expect({
      theirs: refusalCodeOf(theirs),
      mine: refusalCodeOf(mine),
      stored: stored.map((row) => row.title),
    }).toEqual({ theirs: null, mine: "competition_changed_by_other", stored: ["Isi B"] });
  });
});

// ── What the caller may do, checked again after the wait ─────────────────────────────────────

type PartRace = {
  part: string;
  save: (
    actorUserId: string,
    competitionId: string,
    value: string,
    seen: { seenEditedAt?: null },
    db: Database,
  ) => Promise<unknown>;
  stored: (competitionId: string) => Promise<(string | null)[]>;
};

const mainFields: PartRace = {
  part: "main fields",
  save: (actorUserId, competitionId, value, seen, db) =>
    updateCompetitionDraft(actorUserId, competitionId, { description: value, ...seen }, db),
  stored: async (competitionId) => {
    const rows = await control.sql<{ description: string | null }[]>`
      select description from competitions where id = ${competitionId}`;
    return rows.map((row) => row.description);
  },
};

const eligibility: PartRace = {
  part: "eligibility",
  save: (actorUserId, competitionId, value, seen, db) =>
    setCompetitionEligibilityForEditor(
      actorUserId,
      competitionId,
      { eligibilityNote: value, ...seen },
      db,
    ),
  stored: async (competitionId) => {
    const rows = await control.sql<{ eligibility_note: string | null }[]>`
      select eligibility_note from competitions where id = ${competitionId}`;
    return rows.map((row) => row.eligibility_note);
  },
};

const stages: PartRace = {
  part: "stages",
  save: (actorUserId, competitionId, value, seen, db) =>
    setCompetitionRoundsForEditor(
      actorUserId,
      competitionId,
      { rounds: [{ title: value }], ...seen },
      db,
    ),
  stored: async (competitionId) => {
    const rows = await control.sql<{ title: string }[]>`
      select title from competition_rounds where competition_id = ${competitionId}`;
    return rows.map((row) => row.title);
  },
};

const requiredDocuments: PartRace = {
  part: "required documents",
  save: (actorUserId, competitionId, value, seen, db) =>
    setCompetitionRequiredDocumentsForEditor(
      actorUserId,
      competitionId,
      { documents: [{ id: null, title: value, note: null, scope: "each_member" }], ...seen },
      db,
    ),
  stored: async (competitionId) => {
    const rows = await control.sql<{ title: string }[]>`
      select title from competition_required_documents where competition_id = ${competitionId}`;
    return rows.map((row) => row.title);
  },
};

const contacts: PartRace = {
  part: "contacts",
  save: (actorUserId, competitionId, value, seen, db) =>
    replaceCompetitionContactsForEditor(
      actorUserId,
      competitionId,
      { contacts: [{ name: value, phone: "081234567890", roleLabel: "Panitia" }], ...seen },
      db,
    ),
  stored: async (competitionId) => {
    const rows = await control.sql<{ name: string }[]>`
      select name from competition_contacts where competition_id = ${competitionId}`;
    return rows.map((row) => row.name);
  },
};

// The write of a staff freeze, whose row lock the caller's save waits for.
const freeze = (competitionId: string) => (db: Database) =>
  db.transaction(async (tx) => {
    await tx
      .update(schema.competitions)
      .set({ frozenAt: new Date(), frozenReason: "Dibekukan oleh tes", updatedAt: new Date() })
      .where(eq(schema.competitions.id, competitionId));
  });

// The write of a staff trust removal, with the opt-in the tier trigger asks for.
const removeTrustOf = (userId: string) =>
  control.db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('lombakita.trust_removal', txid_current()::text, true)`);
    await tx
      .update(schema.users)
      .set({ recruiterVerificationTier: "minimal", hostTrustRemovedAt: new Date() })
      .where(eq(schema.users.id, userId));
  });

const revokeMembershipOf = (userId: string) =>
  control.db
    .update(schema.institutionMemberships)
    .set({ status: "revoked" })
    .where(eq(schema.institutionMemberships.userId, userId));

describe.skipIf(skipWithoutDatabase)("a change that commits while the save waits", () => {
  it("refuses a caller whose membership was removed, without naming the colleague", async () => {
    const seeded = await seedCompetition("published");
    // The owner stays, so the colleague here is the owner and the caller is the staff member.
    const [owner, caller] = [seeded.me, seeded.colleague];

    const { theirs, mine } = await raceBehindOpenSave(
      (db) => stages.save(owner, seeded.competitionId, "Isi B", {}, db),
      (db) => stages.save(caller, seeded.competitionId, "Isi C", { seenEditedAt: null }, db),
      () => revokeMembershipOf(caller),
    );

    expect({
      theirs: refusalCodeOf(theirs),
      mine: refusalCodeOf(mine),
      stored: await stages.stored(seeded.competitionId),
    }).toEqual({ theirs: null, mine: "forbidden", stored: ["Isi B"] });
  });

  it.each([eligibility, stages, requiredDocuments, contacts])(
    "refuses a competition frozen meanwhile on the $part",
    async (partRace) => {
      const seeded = await seedCompetition("published");
      await partRace.save(seeded.colleague, seeded.competitionId, "Isi B", {}, control.db as never);

      const { theirs, mine } = await raceBehindOpenSave(freeze(seeded.competitionId), (db) =>
        partRace.save(seeded.me, seeded.competitionId, "Isi C", { seenEditedAt: null }, db),
      );

      expect({
        theirs: refusalCodeOf(theirs),
        mine: refusalCodeOf(mine),
        stored: await partRace.stored(seeded.competitionId),
      }).toEqual({ theirs: null, mine: "competition_frozen", stored: ["Isi B"] });
    },
  );

  it.each([mainFields, eligibility, stages])(
    "refuses a host whose trust was removed meanwhile on the $part",
    async (partRace) => {
      const seeded = await seedCompetition("published");

      const { theirs, mine } = await raceBehindOpenSave(
        (db) => partRace.save(seeded.colleague, seeded.competitionId, "Isi B", {}, db),
        (db) => partRace.save(seeded.me, seeded.competitionId, "Isi C", { seenEditedAt: null }, db),
        () => removeTrustOf(seeded.me),
      );

      expect({
        theirs: refusalCodeOf(theirs),
        mine: refusalCodeOf(mine),
        stored: await partRace.stored(seeded.competitionId),
      }).toEqual({
        theirs: null,
        mine: "competition_public_edit_blocked_trust_removed",
        stored: ["Isi B"],
      });
    },
  );
});
