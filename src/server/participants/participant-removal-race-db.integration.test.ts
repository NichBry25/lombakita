// @vitest-environment node
//
// A host removes a participant, or takes a removal back, while that participant's account is being
// deleted. A second connection plays the deletion: it holds the account row, then the write under
// test starts and queues behind it, then the deletion runs its remaining writes. The statements are
// those of the deletion in their order, because the service opens its own transactions and cannot be
// held between two of them.
//
// The rows are committed, because a second connection cannot contend over rows it cannot see, and
// are deleted again.

import { and, asc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEIDENTIFIED_DISPLAY_NAME } from "@/server/accounts/deidentified-identity";
import { selectDocumentRequestIdsDeidentificationWrites } from "@/server/accounts/account-deidentification-service";
import type { Database } from "@/server/db/client";
import { pgErrorCode } from "@/server/db/pg-error-code";
import * as schema from "@/server/db/schema";
import {
  competitionDocumentRequests,
  competitionParticipantRemovals,
  competitionRegistrations,
  competitions,
  financeFeeRules,
  institutionPaymentInstructions,
  teamCaptainOffers,
  users,
} from "@/server/db/schema";
import { lockInstitutionOwnership } from "@/server/institution-members/owner-membership-lock";
import { ParticipantRemovalError } from "@/server/participants/participant-removal-core";
import {
  removeParticipant,
  undoParticipantRemoval,
} from "@/server/participants/participant-removal-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import { offerCaptainRole } from "@/server/teams/team-captain-offer-service";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { copyCompetitionSettingsToCabang } from "@/server/testing/hosted-cabang-seed";
import {
  membershipIdOf,
  seedPerson,
  seedTeam,
  seedTeamCompetition,
  type SeededTeamCompetition,
} from "@/server/testing/team-seed";

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const enqueueNames = Object.keys(actual).filter((name) => name.startsWith("enqueue"));
  const spies = Object.fromEntries(enqueueNames.map((name) => [name, vi.fn(async () => ({}))]));
  return { ...actual, ...spies };
});

const MARKER = "removaldeletion";
const DAY_MS = 24 * 60 * 60 * 1000;
const BARRIER_TIMEOUT_MS = 5_000;
const BARRIER_POLL_MS = 5;
const DEADLOCK_DETECTED = "40P01";

const openConnection = () => {
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) };
};

type Connection = ReturnType<typeof openConnection>;

const purgeMarkedRows = async (control: Connection): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;
  const markedCompetitions = `(select id from competitions where slug like '${slug}')`;
  const markedRegistrations = `(select id from competition_registrations
    where competition_id in ${markedCompetitions})`;
  const markedPayments = `(select id from finance_payments
    where competition_registration_id in ${markedRegistrations})`;
  const markedInstitutions = `(select id from institutions where slug like '${slug}')`;

  for (const statement of [
    `delete from finance_payment_events where payment_id in ${markedPayments}`,
    `delete from finance_payment_instruction_snapshots where payment_id in ${markedPayments}`,
    `delete from finance_fee_accruals where payment_id in ${markedPayments}`,
    `delete from finance_payments where id in ${markedPayments}`,
    `delete from competition_participant_removals where competition_id in ${markedCompetitions}`,
    `delete from competition_registrations where competition_id in ${markedCompetitions}`,
    `delete from team_captain_offers where team_id in
      (select id from teams where competition_id in ${markedCompetitions})`,
    `delete from team_memberships where team_id in
      (select id from teams where competition_id in ${markedCompetitions})`,
    `delete from teams where competition_id in ${markedCompetitions}`,
    `delete from competitions where slug like '${slug}'`,
    `delete from finance_fee_rules where institution_id in ${markedInstitutions}`,
    `delete from institution_payment_instructions where institution_id in ${markedInstitutions}`,
    `delete from institution_memberships where institution_id in ${markedInstitutions}`,
    `delete from institutions where slug like '${slug}'`,
    `delete from users where username like '${username}'`,
  ]) {
    await control.sql.unsafe(statement);
  }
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

const backendPidOf = async (connection: Connection): Promise<number> => {
  const [row] = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(row!.pid);
};

const awaitBlockedBy = async (control: Connection, waiterPid: number, holderPid: number) => {
  const deadline = Date.now() + BARRIER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const rows = await control.sql<{ pid: number }[]>`
      select unnest(pg_blocking_pids(${waiterPid})) as pid`;
    if (rows.some((row) => Number(row.pid) === holderPid)) return;
    await new Promise((resolve) => setTimeout(resolve, BARRIER_POLL_MS));
  }
  throw new Error("the write never waited for the deletion");
};

type Settled = { ok: true } | { ok: false; error: unknown };

const settle = (work: Promise<unknown>): Promise<Settled> =>
  work.then(
    () => ({ ok: true as const }),
    (error: unknown) => ({ ok: false as const, error }),
  );

const answerOf = (settled: Settled): "committed" | "refused" | "failed" => {
  if (settled.ok) return "committed";
  return settled.error instanceof ParticipantRemovalError ? "refused" : "failed";
};

const deadlockedSides = (sides: Record<string, Settled>): string[] =>
  Object.entries(sides)
    .filter(([, side]) => !side.ok && pgErrorCode(side.error) === DEADLOCK_DETECTED)
    .map(([name]) => name);

type Entry = {
  competition: SeededTeamCompetition;
  registrationId: string;
  accountId: string;
};

const chargeAndTakeIndividuals = async (
  database: Database,
  competition: SeededTeamCompetition,
): Promise<void> => {
  await database.insert(institutionPaymentInstructions).values({
    institutionId: competition.institutionId,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  await database.insert(financeFeeRules).values({
    institutionId: competition.institutionId,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date(Date.now() - DAY_MS),
  });
  await database
    .update(competitions)
    .set({ mode: "individual", feeAmount: 150_000, feeCurrency: "IDR", paymentWindowDays: 3 })
    .where(eq(competitions.id, competition.competitionId));
  await copyCompetitionSettingsToCabang(database, competition.competitionId);
};

const seedSoloPayer = async (database: Database): Promise<Entry> => {
  const competition = await seedTeamCompetition(database, MARKER, {
    minTeamSize: 2,
    maxTeamSize: 4,
  });
  await chargeAndTakeIndividuals(database, competition);
  const person = await seedPerson(database, MARKER);
  const registration = await createIndividualRegistration(
    person.id,
    competition.competitionId,
    database,
  );
  return { competition, registrationId: registration.id, accountId: person.id };
};

type OfferedTeam = {
  competition: SeededTeamCompetition;
  teamId: string;
  captainRegistrationId: string;
  memberId: string;
  memberRegistrationId: string;
};

// A registered team of three whose second member holds an open offer of the captain role, which both
// the removal and the deletion close.
const seedOfferedTeam = async (database: Database): Promise<OfferedTeam> => {
  const competition = await seedTeamCompetition(database, MARKER, {
    minTeamSize: 2,
    maxTeamSize: 4,
  });
  const captain = await seedPerson(database, MARKER);
  const member = await seedPerson(database, MARKER);
  const staying = await seedPerson(database, MARKER);
  const teamId = await seedTeam(database, competition, captain, [member, staying]);
  const submitted = await submitTeamRegistration(
    captain.id,
    competition.competitionId,
    teamId,
    database,
  );
  const membershipId = await membershipIdOf(database, teamId, member.id);
  const offered = await offerCaptainRole(captain.id, teamId, { membershipId }, database);
  if (!offered.ok) throw new Error(`the offer was refused with ${offered.code}`);
  const registrationIdOf = (userId: string): string =>
    submitted.registrations.find((row) => row.studentId === userId)!.id;
  return {
    competition,
    teamId,
    captainRegistrationId: registrationIdOf(captain.id),
    memberId: member.id,
    memberRegistrationId: registrationIdOf(member.id),
  };
};

const seedOfferedTeamMember = async (database: Database): Promise<Entry> => {
  const team = await seedOfferedTeam(database);
  return {
    competition: team.competition,
    registrationId: team.memberRegistrationId,
    accountId: team.memberId,
  };
};

const removalRequestOf = ({ competition, registrationId }: Entry) => ({
  actorUserId: competition.organiserId,
  institutionId: competition.institutionId,
  competitionId: competition.competitionId,
  registrationId,
  reason: "Melanggar ketentuan lomba.",
  confirmWholeTeam: false,
  newCaptainUserId: null,
  now: new Date(),
});

const undoRequestOf = ({ competition, registrationId }: Entry) => ({
  actorUserId: competition.organiserId,
  institutionId: competition.institutionId,
  competitionId: competition.competitionId,
  registrationId,
  now: new Date(),
});

type DeletionTransaction = Parameters<Parameters<Connection["db"]["transaction"]>[0]>[0];

// The deletion up to the flip of the account: it now holds the account row and has written no
// registration.
const holdAccountAsDeletionDoes = async (
  tx: DeletionTransaction,
  accountId: string,
): Promise<void> => {
  await lockInstitutionOwnership(tx, []);
  await tx.select({ id: users.id }).from(users).where(eq(users.id, accountId)).for("update");
  const registrations = await tx
    .select({
      registrationId: competitionRegistrations.id,
      competitionId: competitionRegistrations.competitionId,
      teamId: competitionRegistrations.teamId,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.studentId, accountId));
  const requestIds = await selectDocumentRequestIdsDeidentificationWrites(
    tx,
    accountId,
    registrations,
  );
  if (requestIds.length > 0) {
    await tx
      .select({ id: competitionDocumentRequests.id })
      .from(competitionDocumentRequests)
      .where(inArray(competitionDocumentRequests.id, requestIds))
      .orderBy(asc(competitionDocumentRequests.id))
      .for("update");
  }
  await tx
    .update(users)
    .set({ name: DEIDENTIFIED_DISPLAY_NAME, status: "deactivated" })
    .where(and(eq(users.id, accountId), ne(users.status, "deactivated")));
};

// The rest of the deletion's writes that reach rows a removal or its undo writes too.
const finishDeletion = async (tx: DeletionTransaction, accountId: string): Promise<void> => {
  await tx
    .update(teamCaptainOffers)
    .set({ status: "lapsed", decidedAt: new Date() })
    .where(
      and(
        eq(teamCaptainOffers.status, "open"),
        or(eq(teamCaptainOffers.fromUserId, accountId), eq(teamCaptainOffers.toUserId, accountId)),
      ),
    );
  await tx
    .update(competitionRegistrations)
    .set({ internalNotes: null, updatedAt: new Date() })
    .where(
      and(
        eq(competitionRegistrations.studentId, accountId),
        isNull(competitionRegistrations.teamId),
      ),
    );
  await tx
    .update(competitionParticipantRemovals)
    .set({ removedUserName: DEIDENTIFIED_DISPLAY_NAME })
    .where(eq(competitionParticipantRemovals.removedUserId, accountId));
};

describe.skipIf(skipWithoutDatabase)("a removal during the deletion of the same account", () => {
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

  // Starts `write` while the deletion holds the account row, lets the deletion finish once the write
  // waits for it or has ended, and answers how both ended and what they left.
  const raceAgainstDeletion = async (
    entry: Entry,
    write: (database: Database) => Promise<unknown>,
  ) => {
    const holderPid = await backendPidOf(holder);
    const racerPid = await backendPidOf(racer);
    let written: Promise<Settled> | undefined;

    const deletion = await settle(
      holder.db.transaction(async (tx) => {
        await holdAccountAsDeletionDoes(tx, entry.accountId);
        written = settle(write(racer.db as unknown as Database));
        await Promise.race([awaitBlockedBy(control, racerPid, holderPid), written]);
        await finishDeletion(tx, entry.accountId);
      }),
    );
    const other = await written!;

    const [registration] = await control.sql<{ status: string }[]>`
      select status from competition_registrations where id = ${entry.registrationId}`;
    const [open] = await control.sql<{ count: string }[]>`
      select count(*) as count from competition_participant_removals
      where registration_id = ${entry.registrationId} and undone_at is null`;
    const [account] = await control.sql<{ status: string }[]>`
      select status from users where id = ${entry.accountId}`;

    return {
      deadlocked: deadlockedSides({ deletion, other }),
      deletion: answerOf(deletion),
      end: {
        write: answerOf(other),
        registration: registration!.status,
        openRemovals: Number(open!.count),
        account: account!.status,
      },
    };
  };

  const REMOVED_AFTER_THE_DELETION = {
    write: "committed",
    registration: "cancelled",
    openRemovals: 1,
    account: "deactivated",
  };

  const REMOVAL_REFUSED = {
    write: "refused",
    registration: "confirmed",
    openRemovals: 0,
    account: "deactivated",
  };

  it.each([
    ["a solo participant with a payment", seedSoloPayer],
    ["a team member", seedOfferedTeamMember],
  ])(
    "a removal and the deletion of the same account both finish, for %s",
    async (_name, seedEntry) => {
      const entry = await seedEntry(control.db as unknown as Database);

      const race = await raceAgainstDeletion(entry, (database) =>
        removeParticipant(removalRequestOf(entry), database),
      );

      expect(race.deadlocked).toEqual([]);
      expect(race.deletion).toBe("committed");
      expect([REMOVED_AFTER_THE_DELETION, REMOVAL_REFUSED]).toContainEqual(race.end);
    },
    60_000,
  );

  const teamStateOf = async (teamId: string) => {
    const registrations = await control.sql<{ status: string }[]>`
      select status from competition_registrations where team_id = ${teamId}`;
    const [open] = await control.sql<{ count: string }[]>`
      select count(*) as count from competition_participant_removals
      where team_id = ${teamId} and undone_at is null`;
    const [team] = await control.sql<{ status: string }[]>`
      select status from teams where id = ${teamId}`;
    return {
      registrations: registrations.map((registration) => registration.status),
      openRemovals: Number(open!.count),
      team: team!.status,
    };
  };

  const WHOLE_TEAM_REMOVED_AFTER_THE_DELETION = {
    write: "committed",
    registrations: ["cancelled", "cancelled", "cancelled"],
    openRemovals: 3,
    team: "cancelled",
    account: "deactivated",
  };

  const WHOLE_TEAM_REMOVAL_REFUSED = {
    write: "refused",
    registrations: ["confirmed", "confirmed", "confirmed"],
    openRemovals: 0,
    team: "submitted",
    account: "deactivated",
  };

  it("a whole-team removal and the deletion of a teammate's account both finish", async () => {
    const team = await seedOfferedTeam(control.db as unknown as Database);
    const captainEntry = {
      competition: team.competition,
      registrationId: team.captainRegistrationId,
      accountId: team.memberId,
    };
    const request = { ...removalRequestOf(captainEntry), confirmWholeTeam: true };

    const race = await raceAgainstDeletion(captainEntry, (database) =>
      removeParticipant(request, database),
    );
    const teamState = await teamStateOf(team.teamId);
    const end = { write: race.end.write, account: race.end.account, ...teamState };

    expect(race.deadlocked).toEqual([]);
    expect(race.deletion).toBe("committed");
    expect([WHOLE_TEAM_REMOVED_AFTER_THE_DELETION, WHOLE_TEAM_REMOVAL_REFUSED]).toContainEqual(end);
  }, 60_000);

  it("an undo waits for the deletion and then refuses to restore the deleted account", async () => {
    const database = control.db as unknown as Database;
    const entry = await seedSoloPayer(database);
    await removeParticipant(removalRequestOf(entry), database);

    const race = await raceAgainstDeletion(entry, (racing) =>
      undoParticipantRemoval(undoRequestOf(entry), racing),
    );

    expect(race.deadlocked).toEqual([]);
    expect(race.deletion).toBe("committed");
    expect(race.end).toEqual({
      write: "refused",
      registration: "cancelled",
      openRemovals: 1,
      account: "deactivated",
    });
  }, 60_000);
});
