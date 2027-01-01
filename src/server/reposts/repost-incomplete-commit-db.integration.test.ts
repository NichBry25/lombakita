// @vitest-environment node
//
// THE DEFERRED CHECK OF A PUBLISHED REPOST'S CABANG, REACHED THROUGH THE REAL ROUTE.
//
// The deferred constraint trigger of the database fires at COMMIT and refuses to run under
// REPEATABLE READ or SERIALIZABLE. `repost-staff-entry-db.integration.test.ts` rolls every test back,
// so a commit never happens there. This file COMMITS: a control connection seeds a published repost,
// and the save route then runs on a second connection whose sessions default to REPEATABLE READ.
// The commit of that save is refused by the database, and the route must answer repost_incomplete,
// never a 500. The same save on the control connection (READ COMMITTED) commits, so the refusal
// belongs to the isolation level and to nothing else in the request. Everything it writes carries
// MARKER and is deleted again, and what survived is asserted.

import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { asSentByRepostForm } from "@/server/testing/repost-cabang-seed";
import type { Database } from "@/server/db/client";
import type { AppRole } from "@/lib/access/roles";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";

const routeState = vi.hoisted(() => ({
  database: null as unknown,
  actorUserId: null as string | null,
}));

// after() needs the request scope of the framework, so its task runs at once here.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void task(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueCompetitionSearchSync: vi.fn(async () => ({})),
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => (routeState.database as Database | null) ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSessionRole: async (allowedRoles: readonly AppRole[]) => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    const session = {
      user: {
        id: routeState.actorUserId,
        role: "platform_ops",
        verifiedRoles: [],
        mfaStatus: "satisfied",
      },
    } as unknown as AuthenticatedSession;
    return assertSessionRole(session, allowedRoles);
  },
}));

import * as schema from "@/server/db/schema";
import { PATCH as patchRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { loadRepostCategories } from "@/server/reposts/repost-category-store";
import { createStaffRepostDraft, publishStaffRepost } from "@/server/reposts/repost-staff-service";

const MARKER = "repostcommit";
const DAY_MS = 24 * 60 * 60 * 1000;

type Connection = {
  sql: postgres.Sql;
  db: ReturnType<typeof drizzle<typeof schema>>;
};

const openConnection = (options: postgres.Options<Record<string, never>> = {}): Connection => {
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0, ...options });
  return { sql, db: drizzle(sql, { schema }) };
};

let control: Connection;
let repeatableRead: Connection;

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const completeCabang = (title: string) => ({
  title,
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["design"],
  registrationUrl: `https://lomba.example/${MARKER}/${randomUUID().slice(0, 8)}`,
  location: "online",
});

const seedStaff = async (): Promise<string> => {
  const id = randomUUID().slice(0, 8);
  const [row] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_staff_${id}@example.test`,
      username: `${MARKER}_staff_${id}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  return row!.id;
};

// A published repost, committed through the services on the control connection.
const publishCommittedRepost = async (staffId: string): Promise<string> => {
  const id = randomUUID().slice(0, 8);
  const draft = await createStaffRepostDraft(
    staffId,
    {
      title: `${MARKER} lomba ${id}`,
      organizerDisplayName: "Penyelenggara Komit",
      sourcePlatform: "instagram",
      sourceAccount: "@komit",
      sourceTakenOn: "2026-12-01",
      originalPostUrl: `https://instagram.com/p/${MARKER}${id}`,
      categories: [
        {
          title: "Cabang utama",
          registrationEnd: { date: futureDate(20), time: null },
          submissionDeadline: null,
          audience: ["umum"],
          mode: "individual",
          minTeamSize: null,
          maxTeamSize: null,
          feeState: "free",
          feeBasis: null,
          feeWaves: [],
          prizeTotalAmount: null,
          prizeFirstAmount: null,
          topics: ["design"],
          description: null,
          audienceNotStated: false,
          topicsNotStated: false,
          registrationUrl: `https://lomba.example/${MARKER}/${id}`,
          location: "online",
        },
      ],
    },
    control.db as unknown as Database,
  );
  await publishStaffRepost(staffId, draft.id, control.db as unknown as Database);
  return draft.id;
};

const purgeMarkedRows = async (): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;
  await control.sql`
    delete from platform_ops_audit_logs where actor_user_id in
      (select id from users where username like ${username})`;
  await control.sql`delete from competitions where slug like ${slug}`;
  await control.sql`delete from users where username like ${username}`;
};

const countMarkedSurvivors = async (): Promise<Record<string, number>> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;
  const rows = await control.sql<{ table_name: string; count: string }[]>`
    select 'competitions' as table_name, count(*) as count from competitions where slug like ${slug}
    union all
    select 'users', count(*) from users where username like ${username}
    union all
    select 'platform_ops_audit_logs', count(*) from platform_ops_audit_logs a
      join users u on u.id = a.actor_user_id where u.username like ${username}`;
  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.count)]));
};

const purgeOnSignal = () => {
  void purgeMarkedRows().catch(() => undefined);
};

beforeAll(async () => {
  if (skipWithoutDatabase) return;
  control = openConnection();
  repeatableRead = openConnection({
    connection: { default_transaction_isolation: "repeatable read" },
  });
  await purgeMarkedRows();
  process.on("SIGINT", purgeOnSignal);
  process.on("SIGTERM", purgeOnSignal);
});

afterEach(async () => {
  if (skipWithoutDatabase) return;
  routeState.database = null;
  routeState.actorUserId = null;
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
    await Promise.all([control?.sql.end(), repeatableRead?.sql.end()]);
  }
});

const savePublishedCabang = async (competitionId: string, categories: unknown) => {
  const response = await patchRoute(
    new Request("http://localhost/api/platform-ops/reposts", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(asSentByRepostForm({ categories })),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return {
    status: response.status,
    body: (await response.json()) as { error?: { code: string; message: string } },
  };
};

describe.skipIf(skipWithoutDatabase)("the deferred cabang check, through the save route", () => {
  it("answers repost_incomplete, not a 500, when the commit is refused, and keeps the stored cabang", async () => {
    const staffId = await seedStaff();
    const competitionId = await publishCommittedRepost(staffId);
    const before = await loadRepostCategories(control.db as unknown as Database, competitionId);
    routeState.actorUserId = staffId;
    routeState.database = repeatableRead.db;

    const refused = await savePublishedCabang(competitionId, [completeCabang("Cabang Baru")]);

    expect(refused.status).toBe(400);
    expect(refused.body.error?.code).toBe("repost_incomplete");
    expect(refused.body.error?.message).toBe("Data lomba belum lengkap. Periksa setiap bagian.");
    const after = await loadRepostCategories(control.db as unknown as Database, competitionId);
    expect(after).toEqual(before);
  });

  it("commits the same save on READ COMMITTED, so the refusal belongs to the isolation level", async () => {
    const staffId = await seedStaff();
    const competitionId = await publishCommittedRepost(staffId);
    routeState.actorUserId = staffId;
    routeState.database = control.db;

    const saved = await savePublishedCabang(competitionId, [completeCabang("Cabang Baru")]);

    expect(saved.status).toBe(200);
    const after = await loadRepostCategories(control.db as unknown as Database, competitionId);
    expect(after.map((cabang) => cabang.title)).toEqual(["Cabang Baru"]);
  });
});
