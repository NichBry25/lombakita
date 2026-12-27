// @vitest-environment node
//
// A team whose payment deadline passed is put back to forming while it can still register. Each team
// is brought to that state by the real registration and the real expiry sweep. A row is planted
// directly only where a condition is taken away from such a team.
//
// The race commits its rows, because a second connection cannot contend over rows it cannot see, and
// deletes them again.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  financeFeeRules,
  financePayments,
  institutionPaymentInstructions,
  institutions,
  notifications,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { logger } from "@/lib/logger";
import { markInstitutionSuspended } from "@/server/moderation/moderation-service";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import {
  mayExpiredTeamRegisterAgain,
  reopenExpiredTeams,
} from "@/server/finance/expired-team-reopen-service";
import { sweepExpiredPayments } from "@/server/finance/payment-expiry-service";
import {
  rejectManualPaymentProof,
  submitManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";
import {
  processPaymentOutcomeJob,
  type PaymentOutcomeJob,
} from "@/server/async/jobs/payment-outcome";

const enqueueSpies = vi.hoisted(() => ({
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  ...enqueueSpies,
}));

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  readObjectHead: async () => new Uint8Array([0xff, 0xd8, 0xff]),
  headObject: vi.fn(async () => ({
    sizeBytes: 2048,
    contentType: "image/jpeg",
    lastModified: new Date(),
  })),
  deleteObject: vi.fn(async () => undefined),
}));

const deliveryState = vi.hoisted(() => ({ database: null as unknown }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => (deliveryState.database ?? actual.getDb()) as ReturnType<typeof actual.getDb>,
  };
});

vi.mock("@/server/notifications/notification-email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/notifications/notification-email")>()),
  sendPaymentOutcomeEmail: vi.fn(async () => undefined),
}));

// Passes every lock through to the real one, and lets a test make one team's transaction fail.
const lockState = vi.hoisted(() => ({
  beforeLock: null as ((teamId: string) => void) | null,
}));

vi.mock("@/server/teams/team-row-lock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/teams/team-row-lock")>();
  return {
    lockTeamRow: async (...args: Parameters<typeof actual.lockTeamRow>) => {
      lockState.beforeLock?.(args[1]);
      return actual.lockTeamRow(...args);
    },
  };
});

beforeEach(() => {
  lockState.beforeLock = null;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

// Every row carries this marker in a slug or a username, so the race's purge finds what it wrote.
const MARKER = "teamreopen";

const T0 = new Date("2026-09-01T03:00:00.000Z");
const WITHDRAWN_AT = new Date("2026-09-01T04:00:00.000Z");
const SWEEP_AT = new Date("2026-09-04T04:00:00.000Z");
const LATER_THAN_SWEEP = new Date("2026-09-04T04:30:00.000Z");
const REOPEN_AT = new Date("2026-09-04T05:00:00.000Z");
const CLOSES_AT = new Date("2026-10-01T00:00:00.000Z");
const AFTER_CLOSE = new Date("2026-10-02T00:00:00.000Z");

let seedCount = 0;
const nextSuffix = (): string => `${Date.now().toString(36)}${seedCount++}`;

const seedUser = async (database: Database, label: string): Promise<string> => {
  const username = `${MARKER}_${label}_${nextSuffix()}`;
  const [row] = await database
    .insert(users)
    .values({ email: `${username}@example.test`, username, candidateVerifiedAt: T0 })
    .returning({ id: users.id });
  return row!.id;
};

const seedPaidCompetition = async (database: Database, mode: "team" | "both") => {
  const suffix = nextSuffix();
  const organiserUserId = await seedUser(database, "org");

  const [institution] = await database
    .insert(institutions)
    .values({
      slug: `${MARKER}-inst-${suffix}`,
      institutionType: "company",
      displayName: `Reopen ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  await database.insert(institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  await database.insert(financeFeeRules).values({
    institutionId: institution!.id,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date("2026-08-01T00:00:00.000Z"),
  });

  const [competition] = await database
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `${MARKER}-comp-${suffix}`,
      title: `Reopen ${suffix}`,
      status: "published",
      mode,
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationStartAt: new Date("2026-08-25T00:00:00.000Z"),
      registrationEndAt: CLOSES_AT,
      eventStartAt: new Date("2026-11-01T00:00:00.000Z"),
      feeAmount: 150_000,
      feeCurrency: "IDR",
      paymentWindowDays: 3,
    })
    .returning({ id: competitions.id });
  const cabangId = await plantCabangFromCompetition(database as never, competition!.id);

  return {
    organiserUserId,
    institutionId: institution!.id,
    competitionId: competition!.id,
    cabangId,
  };
};

const seedRegisteredTeam = async (database: Database) => {
  const competition = await seedPaidCompetition(database, "team");
  const captainUserId = await seedUser(database, "cap");
  const memberUserId = await seedUser(database, "mem");

  const [team] = await database
    .insert(teams)
    .values({
      competitionId: competition.competitionId,
      categoryId: competition.cabangId,
      captainId: captainUserId,
      name: `Tim ${nextSuffix()}`,
      status: "forming",
    })
    .returning({ id: teams.id });
  await database.insert(teamMemberships).values([
    { teamId: team!.id, userId: captainUserId, role: "captain", status: "active" },
    { teamId: team!.id, userId: memberUserId, role: "member", status: "active" },
  ]);

  const registered = await submitTeamRegistration(
    captainUserId,
    competition.competitionId,
    team!.id,
    database,
    T0,
  );
  const captainRow = registered.registrations.find((row) => row.studentId === captainUserId);
  const [payment] = await database
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, captainRow!.id));

  return {
    ...competition,
    teamId: team!.id,
    captainUserId,
    memberUserId,
    captainRowId: captainRow!.id,
    paymentId: payment!.id,
  };
};

type SeededTeam = Awaited<ReturnType<typeof seedRegisteredTeam>>;

const seedLapsedTeam = async (database: Database): Promise<SeededTeam> => {
  const seed = await seedRegisteredTeam(database);
  await sweepExpiredPayments(SWEEP_AT, database);
  return seed;
};

const teamStatusOf = async (database: Database, teamId: string) => {
  const [row] = await database
    .select({ status: teams.status })
    .from(teams)
    .where(eq(teams.id, teamId));
  return row!.status;
};

const changeCompetition = (
  database: Database,
  seed: SeededTeam,
  change: Partial<typeof competitions.$inferInsert>,
) => database.update(competitions).set(change).where(eq(competitions.id, seed.competitionId));

const changeCabang = (
  database: Database,
  seed: SeededTeam,
  change: Partial<typeof competitionCategories.$inferInsert>,
) =>
  database
    .update(competitionCategories)
    .set(change)
    .where(eq(competitionCategories.id, seed.cabangId));

const changeCaptainRow = (
  database: Database,
  seed: SeededTeam,
  change: Partial<typeof competitionRegistrations.$inferInsert>,
) =>
  database
    .update(competitionRegistrations)
    .set(change)
    .where(eq(competitionRegistrations.id, seed.captainRowId));

const CONDITION_TAKEN_AWAY: [string, (tx: Database, seed: SeededTeam) => Promise<unknown>][] = [
  [
    "a registration row is still confirmed",
    (tx, seed) =>
      changeCaptainRow(tx, seed, {
        status: "confirmed",
        cancelledAt: null,
        cancellationReason: null,
      }),
  ],
  [
    "a later cancellation was not an expiry",
    (tx, seed) =>
      changeCaptainRow(tx, seed, {
        cancelledAt: LATER_THAN_SWEEP,
        cancellationReason: "Diundur sendiri",
      }),
  ],
  [
    "the latest row carries the expiry's reason and no expiry happened at its time",
    (tx, seed) => changeCaptainRow(tx, seed, { cancelledAt: LATER_THAN_SWEEP }),
  ],
  [
    "the competition is not published",
    (tx, seed) => changeCompetition(tx, seed, { status: "draft" }),
  ],
  [
    "the competition is cancelled",
    (tx, seed) =>
      changeCompetition(tx, seed, { cancelledAt: SWEEP_AT, cancellationReason: "fraud" }),
  ],
  [
    "the competition is deleted",
    (tx, seed) => changeCompetition(tx, seed, { deletedAt: SWEEP_AT }),
  ],
  [
    "the competition is frozen",
    (tx, seed) => changeCompetition(tx, seed, { frozenAt: SWEEP_AT, frozenReason: "diperiksa" }),
  ],
  [
    "the competition waits for the date check",
    (tx, seed) => changeCompetition(tx, seed, { dateCheckRequiredAt: SWEEP_AT }),
  ],
  [
    "the cabang is cancelled",
    (tx, seed) =>
      changeCabang(tx, seed, {
        minimumParticipantEntries: 1,
        cancelledAt: AFTER_CLOSE,
        cancellationReason: "insufficient_participants",
      }),
  ],
  [
    "the close of the cabang has passed",
    (tx, seed) => changeCabang(tx, seed, { registrationEndAt: LATER_THAN_SWEEP }),
  ],
];

describe.skipIf(skipWithoutDatabase)("reopening a team whose payment lapsed", () => {
  it("opens a lapsed team, and leaves it alone on the next run", async () => {
    await inRollback(async (tx) => {
      const seed = await seedLapsedTeam(tx);
      expect(await teamStatusOf(tx, seed.teamId)).toBe("submitted");

      await reopenExpiredTeams(REOPEN_AT, tx);
      const statusAfterFirst = await teamStatusOf(tx, seed.teamId);
      const openedBySecond = await reopenExpiredTeams(REOPEN_AT, tx);

      expect(statusAfterFirst).toBe("forming");
      expect(openedBySecond).toBe(0);
      expect(await teamStatusOf(tx, seed.teamId)).toBe("forming");
    });
  });

  it("lets the captain register the opened team again, with a new payment", async () => {
    await inRollback(async (tx) => {
      const seed = await seedLapsedTeam(tx);
      await reopenExpiredTeams(REOPEN_AT, tx);

      const again = await submitTeamRegistration(
        seed.captainUserId,
        seed.competitionId,
        seed.teamId,
        tx,
        REOPEN_AT,
      );

      const captainRow = again.registrations.find((row) => row.studentId === seed.captainUserId);
      const payments = await tx
        .select({ id: financePayments.id })
        .from(financePayments)
        .where(eq(financePayments.competitionRegistrationId, captainRow!.id));
      expect(payments).toHaveLength(1);
      expect(payments[0]!.id).not.toBe(seed.paymentId);
      expect(await teamStatusOf(tx, seed.teamId)).toBe("submitted");
    });
  });

  it.each(CONDITION_TAKEN_AWAY)("leaves a team as it is when %s", async (_case, takeAway) => {
    await inRollback(async (tx) => {
      const seed = await seedLapsedTeam(tx);
      await takeAway(tx, seed);

      await reopenExpiredTeams(REOPEN_AT, tx);

      expect(await teamStatusOf(tx, seed.teamId)).toBe("submitted");
    });
  });

  it("leaves a team that is no longer submitted as it is", async () => {
    await inRollback(async (tx) => {
      const seed = await seedLapsedTeam(tx);
      await tx.update(teams).set({ status: "cancelled" }).where(eq(teams.id, seed.teamId));

      await reopenExpiredTeams(REOPEN_AT, tx);

      expect(await teamStatusOf(tx, seed.teamId)).toBe("cancelled");
    });
  });

  it("leaves a team that sent a payment proof as it is", async () => {
    await inRollback(async (tx) => {
      const seed = await seedRegisteredTeam(tx);
      const proof = await submitManualPaymentProof(
        {
          paymentId: seed.paymentId,
          submittedByUserId: seed.captainUserId,
          r2Key: `payment-proofs/${seed.competitionId}/${seed.paymentId}/${randomUUID()}`,
          originalFileName: "bukti.jpg",
        },
        tx,
      );
      await rejectManualPaymentProof(
        seed.institutionId,
        seed.organiserUserId,
        proof.id,
        "nominal tidak sesuai",
        true,
        tx,
        WITHDRAWN_AT,
      );
      await sweepExpiredPayments(SWEEP_AT, tx);

      await reopenExpiredTeams(REOPEN_AT, tx);

      expect(await teamStatusOf(tx, seed.teamId)).toBe("submitted");
    });
  });

  it("opens the team once the host moves a passed close", async () => {
    await inRollback(async (tx) => {
      const seed = await seedLapsedTeam(tx);
      await reopenExpiredTeams(AFTER_CLOSE, tx);
      const statusWhileClosed = await teamStatusOf(tx, seed.teamId);

      await changeCabang(tx, seed, { registrationEndAt: new Date("2026-10-20T00:00:00.000Z") });
      await reopenExpiredTeams(AFTER_CLOSE, tx);

      expect(statusWhileClosed).toBe("submitted");
      expect(await teamStatusOf(tx, seed.teamId)).toBe("forming");
    });
  });

  it("takes no lock for a team whose close has passed", async () => {
    await inRollback(async (tx) => {
      const seed = await seedLapsedTeam(tx);
      const locked: string[] = [];
      lockState.beforeLock = (teamId) => {
        locked.push(teamId);
      };

      await reopenExpiredTeams(AFTER_CLOSE, tx);

      expect(locked).not.toContain(seed.teamId);
    });
  });

  it("writes one log line that names each team it opened", async () => {
    const info = vi.spyOn(logger, "info");
    try {
      await inRollback(async (tx) => {
        const seed = await seedLapsedTeam(tx);
        info.mockClear();

        await reopenExpiredTeams(REOPEN_AT, tx);
        await reopenExpiredTeams(REOPEN_AT, tx);

        const openedLines = info.mock.calls.filter(
          ([message, meta]) =>
            message === "team.reopen.team_opened" && meta?.teamId === seed.teamId,
        );
        expect(openedLines).toEqual([
          ["team.reopen.team_opened", { teamId: seed.teamId, competitionId: seed.competitionId }],
        ]);
      });
    } finally {
      info.mockRestore();
    }
  });

  it("opens a team whose captain deleted the account", async () => {
    await inRollback(async (tx) => {
      const seed = await seedLapsedTeam(tx);
      // Planted directly: a stand-in for the captain's account deletion.
      await tx.update(users).set({ status: "deactivated" }).where(eq(users.id, seed.captainUserId));

      await reopenExpiredTeams(REOPEN_AT, tx);

      expect(await teamStatusOf(tx, seed.teamId)).toBe("forming");
    });
  });

  it("opens the other teams when the transaction of one team fails", async () => {
    await inRollback(async (tx) => {
      const seeded = [await seedLapsedTeam(tx), await seedLapsedTeam(tx), await seedLapsedTeam(tx)];
      const ownTeamIds = seeded.map((seed) => seed.teamId);
      const locked: string[] = [];
      lockState.beforeLock = (teamId) => {
        if (!ownTeamIds.includes(teamId)) return;
        locked.push(teamId);
        if (locked.length === 2) throw new Error("this team fails");
      };

      await reopenExpiredTeams(REOPEN_AT, tx);

      const statuses = [];
      for (const teamId of locked) statuses.push(await teamStatusOf(tx, teamId));
      expect(statuses).toEqual(["forming", "submitted", "forming"]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)(
  "saying in the expiry notice that a team can try again",
  () => {
    it("says so before the pass has run and after it", async () => {
      await inRollback(async (tx) => {
        const seed = await seedLapsedTeam(tx);

        const before = await mayExpiredTeamRegisterAgain(seed.captainRowId, REOPEN_AT, tx);
        await reopenExpiredTeams(REOPEN_AT, tx);
        const after = await mayExpiredTeamRegisterAgain(seed.captainRowId, REOPEN_AT, tx);

        expect({ before, after }).toEqual({ before: true, after: true });
      });
    });

    it("does not say so once the close has passed", async () => {
      await inRollback(async (tx) => {
        const seed = await seedLapsedTeam(tx);

        expect(await mayExpiredTeamRegisterAgain(seed.captainRowId, AFTER_CLOSE, tx)).toBe(false);
      });
    });

    it("does not say so when the captain's account is deactivated", async () => {
      await inRollback(async (tx) => {
        const seed = await seedLapsedTeam(tx);
        await tx
          .update(users)
          .set({ status: "deactivated" })
          .where(eq(users.id, seed.captainUserId));

        expect(await mayExpiredTeamRegisterAgain(seed.captainRowId, REOPEN_AT, tx)).toBe(false);
      });
    });

    it("does not say so for one person's registration", async () => {
      await inRollback(async (tx) => {
        const competition = await seedPaidCompetition(tx, "both");
        const studentId = await seedUser(tx, "solo");
        const registration = await createIndividualRegistration(
          studentId,
          competition.competitionId,
          tx,
          T0,
        );
        await sweepExpiredPayments(SWEEP_AT, tx);

        expect(await mayExpiredTeamRegisterAgain(registration.id, REOPEN_AT, tx)).toBe(false);
      });
    });

    // Delivers the notice of the real expiry and returns what a member reads in the inbox.
    const deliverExpiryNotice = async (tx: Database, seed: SeededTeam): Promise<string> => {
      const [payload] = enqueueSpies.enqueuePaymentOutcome.mock.calls
        .map(([enqueued]) => enqueued)
        .filter((enqueued) => enqueued.paymentId === seed.paymentId);

      deliveryState.database = tx;
      try {
        await processPaymentOutcomeJob({
          id: "job-outcome",
          data: payload,
        } as unknown as PaymentOutcomeJob);
      } finally {
        deliveryState.database = null;
      }

      const [notice] = await tx
        .select({ body: notifications.body })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, seed.memberUserId),
            eq(notifications.type, "payment_outcome"),
          ),
        );
      return notice!.body;
    };

    it("writes the sentence into the notice of the real expiry", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: REOPEN_AT });
      try {
        await inRollback(async (tx) => {
          const seed = await seedLapsedTeam(tx);

          const body = await deliverExpiryNotice(tx, seed);

          expect(body).toContain("Tim dapat mendaftar lagi selama pendaftaran masih dibuka.");
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("promises no new registration while the institution is suspended", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: REOPEN_AT });
      try {
        await inRollback(async (tx) => {
          const seed = await seedLapsedTeam(tx);
          await markInstitutionSuspended(tx as never, seed.institutionId, "diperiksa", SWEEP_AT);

          const body = await deliverExpiryNotice(tx, seed);
          await reopenExpiredTeams(REOPEN_AT, tx);

          expect(body).not.toContain("Tim dapat mendaftar lagi");
          expect(await teamStatusOf(tx, seed.teamId)).toBe("forming");
        });
      } finally {
        vi.useRealTimers();
      }
    });
  },
);

const BARRIER_TIMEOUT_MS = 5_000;
const BARRIER_POLL_MS = 5;

const openConnection = () => {
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) };
};

type Connection = ReturnType<typeof openConnection>;

const purgeMarkedRows = async (control: Connection): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;
  const markedPayments = control.sql`
    select p.id from finance_payments p
    join competition_registrations r on r.id = p.competition_registration_id
    join competitions c on c.id = r.competition_id
    where c.slug like ${slug}`;
  const markedCompetitions = control.sql`select id from competitions where slug like ${slug}`;
  const markedInstitutions = control.sql`select id from institutions where slug like ${slug}`;

  await control.sql`delete from finance_payment_events where payment_id in (${markedPayments})`;
  await control.sql`
    delete from finance_payment_instruction_snapshots where payment_id in (${markedPayments})`;
  await control.sql`
    delete from finance_payments where competition_registration_id in
      (select id from competition_registrations where competition_id in (${markedCompetitions}))`;
  await control.sql`
    delete from competition_registrations where competition_id in (${markedCompetitions})`;
  await control.sql`
    delete from team_memberships where team_id in
      (select id from teams where competition_id in (${markedCompetitions}))`;
  await control.sql`delete from teams where competition_id in (${markedCompetitions})`;
  await control.sql`delete from competitions where slug like ${slug}`;
  await control.sql`delete from finance_fee_rules where institution_id in (${markedInstitutions})`;
  await control.sql`
    delete from institution_payment_instructions where institution_id in (${markedInstitutions})`;
  await control.sql`delete from institutions where slug like ${slug}`;
  await control.sql`delete from users where username like ${username}`;
};

const countMarkedSurvivors = async (control: Connection): Promise<number> => {
  const [row] = await control.sql<{ count: string }[]>`
    select (
      (select count(*) from competitions where slug like ${`${MARKER}-%`}) +
      (select count(*) from institutions where slug like ${`${MARKER}-%`}) +
      (select count(*) from users where username like ${`${MARKER}_%`})
    ) as count`;
  return Number(row!.count);
};

const awaitBlockedBy = async (control: Connection, waiterPid: number, holderPid: number) => {
  const deadline = Date.now() + BARRIER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const rows = await control.sql<{ pid: number }[]>`
      select unnest(pg_blocking_pids(${waiterPid})) as pid`;
    if (rows.some((row) => Number(row.pid) === holderPid)) return;
    await new Promise((resolve) => setTimeout(resolve, BARRIER_POLL_MS));
  }
  throw new Error("the pass never queued behind the competition participation lock");
};

const backendPidOf = async (connection: Connection): Promise<number> => {
  const [row] = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(row!.pid);
};

describe.skipIf(skipWithoutDatabase)("a change that commits while the pass waits", () => {
  let control: Connection;
  let holder: Connection;
  let racer: Connection;

  const purgeOnSignal = () => {
    void purgeMarkedRows(control).catch(() => undefined);
  };

  beforeAll(async () => {
    control = openConnection();
    holder = openConnection();
    racer = openConnection();
    await purgeMarkedRows(control);
    process.on("SIGINT", purgeOnSignal);
    process.on("SIGTERM", purgeOnSignal);
  });

  afterAll(async () => {
    process.off("SIGINT", purgeOnSignal);
    process.off("SIGTERM", purgeOnSignal);
    try {
      await purgeMarkedRows(control);
      expect(await countMarkedSurvivors(control), "committed rows were left behind").toBe(0);
    } finally {
      for (const connection of [racer, holder, control]) await connection.sql.end({ timeout: 5 });
    }
  });

  it.each([
    ["freeze", "frozen_at = now(), frozen_reason = 'diperiksa'"],
    ["cancellation", "cancelled_at = now(), cancellation_reason = 'fraud'"],
  ])(
    "does not open a team whose competition took a %s",
    async (_case, assignments) => {
      const seed = await seedLapsedTeam(control.db as unknown as Database);
      const holderPid = await backendPidOf(holder);
      const racerPid = await backendPidOf(racer);
      let pass: Promise<number> | undefined;

      // The key is written out here, so a changed namespace in the service shows as a pass that
      // never queues.
      await holder.sql.begin(async (tx) => {
        await tx.unsafe("select pg_advisory_xact_lock(hashtext($1))", [
          `competition_participation:${seed.competitionId}`,
        ]);
        pass = reopenExpiredTeams(REOPEN_AT, racer.db as unknown as Database);
        pass.catch(() => undefined);
        await awaitBlockedBy(control, racerPid, holderPid);
        await tx.unsafe(`update competitions set ${assignments} where id = $1`, [
          seed.competitionId,
        ]);
      });
      await pass;

      expect(await teamStatusOf(control.db as unknown as Database, seed.teamId)).toBe("submitted");
    },
    60_000,
  );
});
