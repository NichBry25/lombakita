// @vitest-environment node
//
// THE ROW LOCK OF A CLAIM, UNDER REAL CONTENTION.
//
// `repost-claim-db.integration.test.ts` wraps every test in a transaction it rolls back, and one
// connection cannot wait on itself, so it cannot show that two claims of one repost are ordered by the
// lock on the competition row. This file COMMITS, on four connections: a control that seeds and reads,
// a barrier that holds the row lock of one repost, and two racers that staff two approvals of two
// waiting claims. Each racer is confirmed PARKED behind the barrier by polling `pg_blocking_pids`,
// never by a timer, before the barrier is released, so the two approvals reach the decision together
// on every repeat. Exactly one may move the repost and the other claim must be stored as disputed.
// Everything it writes carries MARKER and is deleted again, and what survived is asserted.
//
// The repost and the accounts are planted directly, because the harness needs committed rows on
// connections this process owns. The claims go through fileRepostClaim.

import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

// This process has no queue, so the enqueue of the search sync is replaced.
vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueCompetitionSearchSync: vi.fn(async () => ({})),
}));

import * as schema from "@/server/db/schema";
import { fileRepostClaim } from "@/server/reposts/repost-claim-service";
import { approveClaimAsStaff } from "@/server/reposts/repost-claim-staff-service";
import { updateManualRepost } from "@/server/reposts/repost-manual-service";

const MARKER = "claimrace";
const REPEATS = 25;
const REFUSAL_REPEATS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const ORGANIZER_DOMAIN = "himti.org";
const BARRIER_TIMEOUT_MS = 5_000;
const BARRIER_POLL_MS = 5;

type Connection = {
  sql: postgres.Sql;
  db: ReturnType<typeof drizzle<typeof schema>>;
};

const openConnection = (): Connection => {
  // One connection per racer, never recycled: the barrier reads the wait graph against the pid of the
  // backend each racer's queries land on.
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) };
};

let control: Connection;
let barrier: Connection;
let racerA: Connection;
let racerB: Connection;
let racerAPid: number;
let racerBPid: number;
let barrierPid: number;

const backendPidOf = async (connection: Connection): Promise<number> => {
  const rows = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(rows[0]!.pid);
};

const transitiveBlockersOf = async (waiterPid: number): Promise<number[]> => {
  const rows = await control.sql<{ pid: number }[]>`
    with recursive chain(pid) as (
      select unnest(pg_blocking_pids(${waiterPid}))
      union
      select unnest(pg_blocking_pids(chain.pid)) from chain
    )
    select pid from chain`;
  return rows.map((row) => Number(row.pid));
};

const awaitBlockedBy = async (waiterPid: number, holderPid: number, what: string) => {
  const deadline = Date.now() + BARRIER_TIMEOUT_MS;
  let lastSeen: number[] = [];

  while (Date.now() < deadline) {
    lastSeen = await transitiveBlockersOf(waiterPid);
    if (lastSeen.includes(holderPid)) return;
    await new Promise((resolve) => setTimeout(resolve, BARRIER_POLL_MS));
  }

  throw new Error(
    `${what} never queued behind the row lock this test holds. The transitive blockers of ` +
      `${waiterPid} were last [${lastSeen.join(", ")}] and never included the holder ${holderPid}.`,
  );
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

// Runs one statement on the barrier connection, keeps its transaction open so the row lock it took is
// held, and always commits it at the end. The racers are awaited in the same `finally`, so none wakes
// up during teardown.
const withBarrierStatementsHeld = async <T>(
  lockingStatements: readonly (readonly [string, string[]])[],
  body: () => Promise<T>,
): Promise<T> => {
  let markAcquired!: () => void;
  const acquired = new Promise<void>((resolve) => (markAcquired = resolve));
  let allowRelease!: () => void;
  const released = new Promise<void>((resolve) => (allowRelease = resolve));

  const holding = barrier.sql.begin(async (tx) => {
    for (const [lockingStatement, parameters] of lockingStatements) {
      await tx.unsafe(lockingStatement, parameters);
    }
    markAcquired();
    await released;
  });

  await Promise.race([
    acquired,
    holding.then((): never => {
      throw new Error("the barrier transaction ended before it took the row lock");
    }),
  ]);

  try {
    return await body();
  } finally {
    allowRelease();
    await holding.catch(() => undefined);
  }
};

const withBarrierStatementHeld = <T>(
  lockingStatement: string,
  parameters: string[],
  body: () => Promise<T>,
): Promise<T> => withBarrierStatementsHeld([[lockingStatement, parameters]], body);

// The claim's own transaction: it holds the row lock of the repost and has inserted its claim, and
// commits only when the body returns.
const withPendingClaimUncommitted = <T>(
  competitionId: string,
  claimantUserId: string,
  targetInstitutionId: string,
  body: () => Promise<T>,
): Promise<T> =>
  withBarrierStatementsHeld(
    [
      ["select id from competitions where id = $1 for update", [competitionId]],
      [
        "insert into repost_claims (competition_id, claimant_user_id, method, claim_action, target_institution_id) values ($1, $2, 'staff_check', 'move', $3)",
        [competitionId, claimantUserId, targetInstitutionId],
      ],
    ],
    body,
  );

const withCompetitionRowHeld = <T>(competitionId: string, body: () => Promise<T>): Promise<T> =>
  withBarrierStatementHeld(
    "select id from competitions where id = $1 for update",
    [competitionId],
    body,
  );

// The claim is refused on the barrier connection and that decision is left uncommitted.
const withClaimRefusalUncommitted = <T>(
  claimId: string,
  staffUserId: string,
  body: () => Promise<T>,
): Promise<T> =>
  withBarrierStatementHeld(
    "update repost_claims set status = 'refused', decided_at = now(), decided_by_user_id = $2 where id = $1",
    [claimId, staffUserId],
    body,
  );

// ── Seeding and purging ──────────────────────────────────────────────────────────────────────

const houseWorkspaceId = async (): Promise<string> => {
  const rows = await control.sql<{ id: string }[]>`
    select id from institutions where is_house_workspace`;
  return rows[0]!.id;
};

const seedUser = async (
  label: string,
  role: "candidate" | "platform_ops" = "candidate",
): Promise<string> => {
  const id = randomUUID().slice(0, 8);
  const now = new Date();
  const [row] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_${label}_${id}@example.test`,
      username: `${MARKER}_${label}_${id}`,
      role,
      emailVerified: now,
      candidateVerifiedAt: now,
    })
    .returning({ id: schema.users.id });
  return row!.id;
};

type Claimant = { userId: string; workspaceId: string };

// An account that runs a workspace of its own and holds a confirmed organisation email on the domain
// of the repost's website.
const seedClaimant = async (label: string): Promise<Claimant> => {
  const userId = await seedUser(label);
  await control.db.insert(schema.hostOrganizationEmails).values({
    userId,
    email: `${MARKER}_${randomUUID().slice(0, 8)}@${ORGANIZER_DOMAIN}`,
    domain: ORGANIZER_DOMAIN,
    confirmedAt: new Date(),
  });
  const [workspace] = await control.db
    .insert(schema.institutions)
    .values({
      displayName: `Ruang ${label}`,
      slug: `${MARKER}-ws-${randomUUID().slice(0, 8)}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  await control.db.insert(schema.institutionMemberships).values({
    institutionId: workspace!.id,
    userId,
    membershipRole: "institution_owner",
  });
  return { userId, workspaceId: workspace!.id };
};

const plantPublishedStaffRepost = async (
  houseId: string,
  posterId: string,
  channel: "staff_repost" | "manual_repost" = "staff_repost",
): Promise<string> => {
  const id = randomUUID().slice(0, 8);
  // The cabang must close at the moment the repost closes.
  const closeAt = new Date(Date.now() + 14 * DAY_MS);
  const [row] = await control.db
    .insert(schema.competitions)
    .values({
      institutionId: houseId,
      createdByUserId: posterId,
      channel,
      status: "draft",
      location: "online",
      slug: `${MARKER}-${id}`,
      title: `Lomba Balapan Klaim ${id}`,
      organizerDisplayName: "Himpunan Uji",
      organizerWebsiteUrl: `https://${ORGANIZER_DOMAIN}`,
      sourcePlatform: "instagram",
      sourceAccount: "@himpunanuji",
      sourceTakenOn: "2026-12-01",
      originalPostUrl: `https://instagram.com/p/${MARKER}${id}`,
      originalPostUrlKey: `instagram.com/p/${MARKER}${id}`,
      registrationUrl: `https://lomba.example/${MARKER}/${id}`,
      registrationUrlKey: `lomba.example/${MARKER}/${id}`,
      registrationEndAt: closeAt,
      registrationEndHasTime: true,
    })
    .returning({ id: schema.competitions.id });
  const competitionId = row!.id;
  const [category] = await control.db
    .insert(schema.competitionCategories)
    .values({
      competitionId,
      position: 0,
      title: "Cabang utama",
      mode: "individual",
      registrationEndAt: closeAt,
      registrationEndHasTime: true,
      audience: ["umum"],
      feeState: "free",
    })
    .returning({ id: schema.competitionCategories.id });
  await control.db
    .insert(schema.competitionCategoryTopics)
    .values({ categoryId: category!.id, topic: "design", position: 0 });
  // A published repost must already own a complete cabang, so it is published last.
  await control.db
    .update(schema.competitions)
    .set({ status: "published", publishedAt: new Date() })
    .where(eq(schema.competitions.id, competitionId));
  return competitionId;
};

// The repost, the claims and the redirect of the repeat that just ran go with the competition, and the
// workspaces and accounts of the repeat go with it, so the next repeat starts clean.
const purgeMarkedRows = async (): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;

  await control.sql`
    delete from platform_ops_audit_logs where actor_user_id in
      (select id from users where username like ${username})`;
  await control.sql`delete from competitions where slug like ${slug}`;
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
    select 'repost_claims', count(*) from repost_claims c
      join users u on u.id = c.claimant_user_id where u.username like ${username}
    union all
    select 'platform_ops_audit_logs', count(*) from platform_ops_audit_logs a
      join users u on u.id = a.actor_user_id where u.username like ${username}
    union all
    select 'competition_address_redirects', count(*) from competition_address_redirects
      where old_competition_slug like ${slug}`;
  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.count)]));
};

const purgeOnSignal = () => {
  void purgeMarkedRows().catch(() => undefined);
};

beforeAll(async () => {
  if (skipWithoutDatabase) return;

  control = openConnection();
  barrier = openConnection();
  racerA = openConnection();
  racerB = openConnection();

  // Read before any racer runs: a racer parked on a lock holds its only connection.
  racerAPid = await backendPidOf(racerA);
  racerBPid = await backendPidOf(racerB);
  barrierPid = await backendPidOf(barrier);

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
      barrier?.sql.end(),
      racerA?.sql.end(),
      racerB?.sql.end(),
    ]);
  }
});

const moveInput = (claimant: Claimant) => ({
  method: "organization_email",
  claimAction: "move",
  targetInstitutionId: claimant.workspaceId,
});

const describeOutcome = (settled: Settled<{ outcome: string }>): string =>
  settled.ok ? settled.value.outcome : `refused: ${String(settled.error)}`;

describe.skipIf(skipWithoutDatabase)("one approved claim per repost, under real contention", () => {
  it(`moves the repost for one of two claims staff approve at once and disputes the other, ${REPEATS} times`, async () => {
    const houseId = await houseWorkspaceId();

    for (let repeat = 0; repeat < REPEATS; repeat += 1) {
      const posterId = await seedUser("poster");
      const firstStaffId = await seedUser("staf", "platform_ops");
      const secondStaffId = await seedUser("staf", "platform_ops");
      const first = await seedClaimant("pertama");
      const second = await seedClaimant("kedua");
      const competitionId = await plantPublishedStaffRepost(houseId, posterId);
      const fileWaitingClaim = (claimant: Claimant) =>
        fileRepostClaim(
          { userId: claimant.userId },
          competitionId,
          moveInput(claimant),
          control.db as never,
        );
      const firstClaim = await fileWaitingClaim(first);
      const secondClaim = await fileWaitingClaim(second);

      const settled = await withCompetitionRowHeld(competitionId, async () => {
        const firstApproval = settle(
          approveClaimAsStaff(firstStaffId, firstClaim.claimId, null, racerA.db as never),
        );
        const secondApproval = settle(
          approveClaimAsStaff(secondStaffId, secondClaim.claimId, null, racerB.db as never),
        );
        await awaitBlockedBy(racerAPid, barrierPid, "the first approval");
        await awaitBlockedBy(racerBPid, barrierPid, "the second approval");
        return [firstApproval, secondApproval];
      }).then((racers) => Promise.all(racers));

      expect(settled.map(describeOutcome).sort()).toEqual(["disputed", "moved"]);

      const approved = await control.sql<{ claimant_user_id: string }[]>`
        select claimant_user_id from repost_claims
        where competition_id = ${competitionId} and status = 'approved'`;
      expect(approved).toHaveLength(1);
      const winner = approved[0]!.claimant_user_id === first.userId ? first : second;

      const [row] = await control.sql<
        { institution_id: string; claimed_by_user_id: string | null }[]
      >`
        select institution_id, claimed_by_user_id from competitions where id = ${competitionId}`;
      expect(row!.institution_id).toBe(winner.workspaceId);

      const disputed = await control.sql<{ id: string }[]>`
        select id from repost_claims where competition_id = ${competitionId} and status = 'disputed'`;
      expect(disputed).toHaveLength(1);

      await purgeMarkedRows();
    }
  }, 180_000);

  it(`leaves a claim refused meanwhile refused and the repost unmoved when staff approve it, ${REFUSAL_REPEATS} times`, async () => {
    const houseId = await houseWorkspaceId();

    for (let repeat = 0; repeat < REFUSAL_REPEATS; repeat += 1) {
      const posterId = await seedUser("poster");
      const staffId = await seedUser("staf", "platform_ops");
      const claimant = await seedClaimant("penuntut");
      const competitionId = await plantPublishedStaffRepost(houseId, posterId);
      const filed = await fileRepostClaim(
        { userId: claimant.userId },
        competitionId,
        { ...moveInput(claimant), method: "staff_check" },
        control.db as never,
      );
      expect(filed.outcome).toBe("pending");

      const [approval] = await withClaimRefusalUncommitted(filed.claimId, staffId, async () => {
        const approving = settle(
          approveClaimAsStaff(staffId, filed.claimId, null, racerA.db as never),
        );
        await awaitBlockedBy(racerAPid, barrierPid, "the approval");
        return [approving];
      }).then((racers) => Promise.all(racers));

      expect(approval?.ok).toBe(false);
      expect(approval?.ok === false ? (approval.error as { code?: string }).code : null).toBe(
        "repost_claim_not_open",
      );

      const [claim] = await control.sql<{ status: string; decided_by_user_id: string | null }[]>`
        select status, decided_by_user_id from repost_claims where id = ${filed.claimId}`;
      expect(claim).toEqual({ status: "refused", decided_by_user_id: staffId });

      const [row] = await control.sql<
        { institution_id: string; claimed_by_user_id: string | null }[]
      >`
        select institution_id, claimed_by_user_id from competitions where id = ${competitionId}`;
      expect(row).toEqual({ institution_id: houseId, claimed_by_user_id: null });

      await purgeMarkedRows();
    }
  }, 180_000);

  it(`a claim filed while staff approve another claim is stored as disputed, ${REFUSAL_REPEATS} times`, async () => {
    const houseId = await houseWorkspaceId();

    for (let repeat = 0; repeat < REFUSAL_REPEATS; repeat += 1) {
      const posterId = await seedUser("poster");
      const staffId = await seedUser("staf", "platform_ops");
      const first = await seedClaimant("pertama");
      const second = await seedClaimant("kedua");
      const competitionId = await plantPublishedStaffRepost(houseId, posterId);
      const firstClaim = await fileRepostClaim(
        { userId: first.userId },
        competitionId,
        moveInput(first),
        control.db as never,
      );

      // This lock holds back a row lock and lets the key check of a claim insert pass, so only the
      // row lock of the filing can make the filing wait.
      const racers: Promise<Settled<{ outcome: string }>>[] = [];
      await withBarrierStatementHeld(
        "select id from competitions where id = $1 for no key update",
        [competitionId],
        async () => {
          const approval = settle(
            approveClaimAsStaff(staffId, firstClaim.claimId, null, racerA.db as never),
          );
          racers.push(approval);
          await awaitBlockedBy(racerAPid, barrierPid, "the approval");
          const filing = settle(
            fileRepostClaim(
              { userId: second.userId },
              competitionId,
              moveInput(second),
              racerB.db as never,
            ),
          );
          racers.push(filing);
          await awaitBlockedBy(racerBPid, barrierPid, "the filing");
        },
      ).finally(() => Promise.all(racers));
      const settled = await Promise.all(racers);

      expect(settled.map(describeOutcome)).toEqual(["moved", "disputed"]);
      const stored = await control.sql<{ status: string }[]>`
        select status from repost_claims
        where competition_id = ${competitionId} and claimant_user_id = ${second.userId}`;
      expect(stored).toEqual([{ status: "disputed" }]);

      await purgeMarkedRows();
    }
  }, 180_000);

  it(`a claim filed while a five field save waits leaves the save refused, ${REFUSAL_REPEATS} times`, async () => {
    const houseId = await houseWorkspaceId();
    const changedWebsite = "https://situs.example/baru";

    for (let repeat = 0; repeat < REFUSAL_REPEATS; repeat += 1) {
      const posterId = await seedUser("poster");
      const claimant = await seedClaimant("penuntut");
      const competitionId = await plantPublishedStaffRepost(houseId, posterId, "manual_repost");

      const [saving] = await withPendingClaimUncommitted(
        competitionId,
        claimant.userId,
        claimant.workspaceId,
        async () => {
          const saveAttempt = settle(
            updateManualRepost(
              { userId: posterId, role: "candidate" },
              competitionId,
              { organizerWebsiteUrl: changedWebsite },
              racerA.db as never,
            ),
          );
          await awaitBlockedBy(racerAPid, barrierPid, "the five field save");
          return [saveAttempt];
        },
      ).then((racers) => Promise.all(racers));

      expect(saving?.ok).toBe(false);
      expect(saving?.ok === false ? (saving.error as { code?: string }).code : null).toBe(
        "repost_field_locked",
      );
      const [row] = await control.sql<{ organizer_website_url: string | null }[]>`
        select organizer_website_url from competitions where id = ${competitionId}`;
      expect(row?.organizer_website_url).toBe(`https://${ORGANIZER_DOMAIN}`);

      await purgeMarkedRows();
    }
  }, 180_000);
});
