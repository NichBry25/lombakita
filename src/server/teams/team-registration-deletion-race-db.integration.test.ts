// @vitest-environment node
//
// An account deletion holds the account row while a team registration reads its members, while a
// captain offers the role to that account or from it, while that account accepts the role, or while
// a member accepts the role that account offered. A second connection holds that row as the deletion
// does, so the other write has to wait for it.
//
// The rows are committed, because a second connection cannot contend over rows it cannot see, and
// are deleted again.

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  membershipIdOf,
  seedPerson,
  seedTeam,
  seedTeamCompetition,
} from "@/server/testing/team-seed";
import { acceptCaptainOffer, offerCaptainRole } from "@/server/teams/team-captain-offer-service";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueRegistrationConfirmed: vi.fn(async () => undefined),
}));

const MARKER = "teamdeletionrace";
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
  const markedCompetitions = control.sql`select id from competitions where slug like ${slug}`;

  await control.sql`
    delete from competition_registrations where competition_id in (${markedCompetitions})`;
  await control.sql`
    delete from team_captain_offers where team_id in
      (select id from teams where competition_id in (${markedCompetitions}))`;
  await control.sql`
    delete from team_memberships where team_id in
      (select id from teams where competition_id in (${markedCompetitions}))`;
  await control.sql`delete from teams where competition_id in (${markedCompetitions})`;
  await control.sql`delete from competitions where slug like ${slug}`;
  await control.sql`
    delete from institution_memberships where institution_id in
      (select id from institutions where slug like ${slug})`;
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
  throw new Error("the write never waited for the account row");
};

describe.skipIf(skipWithoutDatabase)("a team write during an account deletion", () => {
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

  it("waits for the deletion and then registers the team without that person", async () => {
    const database = control.db as unknown as Database;
    const competition = await seedTeamCompetition(database, MARKER, {
      minTeamSize: 2,
      maxTeamSize: 4,
    });
    const captain = await seedPerson(database, MARKER);
    const staying = await seedPerson(database, MARKER);
    const leaving = await seedPerson(database, MARKER);
    const teamId = await seedTeam(database, competition, captain, [staying, leaving]);
    const holderPid = await backendPidOf(holder);
    const racerPid = await backendPidOf(racer);
    let registration: Promise<unknown> | undefined;

    await holder.sql.begin(async (tx) => {
      await tx.unsafe("select id from users where id = $1 for update", [leaving.id]);
      await tx.unsafe("update users set status = 'deactivated' where id = $1", [leaving.id]);
      registration = submitTeamRegistration(
        captain.id,
        competition.competitionId,
        teamId,
        racer.db as unknown as Database,
      ).catch((error: unknown) => error);
      await awaitBlockedBy(control, racerPid, holderPid);
    });

    expect(await registration).toMatchObject({ teamId, status: "submitted" });
    const confirmed = await control.sql<{ student_id: string }[]>`
      select student_id from competition_registrations
      where team_id = ${teamId} and status = 'confirmed'`;
    const confirmedUserIds = confirmed.map((row) => row.student_id).sort();
    expect(confirmedUserIds).toEqual([captain.id, staying.id].sort());
    const active = await control.sql<{ user_id: string }[]>`
      select user_id from team_memberships where team_id = ${teamId} and status = 'active'`;
    const activeUserIds = active.map((row) => row.user_id).sort();
    expect(activeUserIds).toEqual([captain.id, staying.id].sort());
  }, 60_000);

  it("waits for the deletion and then refuses the offer of the captain role to that person", async () => {
    const database = control.db as unknown as Database;
    const competition = await seedTeamCompetition(database, MARKER, {
      minTeamSize: 2,
      maxTeamSize: 4,
    });
    const captain = await seedPerson(database, MARKER);
    const leaving = await seedPerson(database, MARKER);
    const teamId = await seedTeam(database, competition, captain, [leaving]);
    const membershipId = await membershipIdOf(database, teamId, leaving.id);
    const holderPid = await backendPidOf(holder);
    const racerPid = await backendPidOf(racer);
    let offer: Promise<unknown> | undefined;

    await holder.sql.begin(async (tx) => {
      await tx.unsafe("select id from users where id = $1 for update", [leaving.id]);
      await tx.unsafe("update users set status = 'deactivated' where id = $1", [leaving.id]);
      offer = offerCaptainRole(
        captain.id,
        teamId,
        { membershipId },
        racer.db as unknown as Database,
      ).catch((error: unknown) => error);
      await awaitBlockedBy(control, racerPid, holderPid);
    });

    expect(await offer).toMatchObject({ code: "captain_offer_target_invalid" });
    const offers = await control.sql`select id from team_captain_offers where team_id = ${teamId}`;
    expect(offers).toHaveLength(0);
  }, 60_000);

  it("waits for the deletion and then leaves no offer of the deleted captain open", async () => {
    const database = control.db as unknown as Database;
    const competition = await seedTeamCompetition(database, MARKER, {
      minTeamSize: 2,
      maxTeamSize: 4,
    });
    const captain = await seedPerson(database, MARKER);
    const member = await seedPerson(database, MARKER);
    const teamId = await seedTeam(database, competition, captain, [member]);
    const membershipId = await membershipIdOf(database, teamId, member.id);
    const holderPid = await backendPidOf(holder);
    const racerPid = await backendPidOf(racer);
    let offer: Promise<unknown> | undefined;

    await holder.sql.begin(async (tx) => {
      await tx.unsafe("select id from users where id = $1 for update", [captain.id]);
      await tx.unsafe("update users set status = 'deactivated' where id = $1", [captain.id]);
      offer = offerCaptainRole(
        captain.id,
        teamId,
        { membershipId },
        racer.db as unknown as Database,
      ).catch((error: unknown) => error);
      await awaitBlockedBy(control, racerPid, holderPid);
    });

    const answer = await offer;
    const open = await control.sql`
      select id from team_captain_offers where team_id = ${teamId} and status = 'open'`;
    expect(open).toHaveLength(0);
    expect(answer).toMatchObject({ code: "team_not_captain" });
  }, 60_000);

  it("waits for the deletion before it writes the offer a deleted account accepts", async () => {
    const database = control.db as unknown as Database;
    const competition = await seedTeamCompetition(database, MARKER, {
      minTeamSize: 2,
      maxTeamSize: 4,
    });
    const captain = await seedPerson(database, MARKER);
    const leaving = await seedPerson(database, MARKER);
    const teamId = await seedTeam(database, competition, captain, [leaving]);
    const membershipId = await membershipIdOf(database, teamId, leaving.id);
    const offered = await offerCaptainRole(captain.id, teamId, { membershipId }, database);
    if (!offered.ok) throw new Error(`the offer was refused with ${offered.code}`);
    const holderPid = await backendPidOf(holder);
    const racerPid = await backendPidOf(racer);
    let accept: Promise<unknown> | undefined;

    await holder.sql.begin(async (tx) => {
      await tx.unsafe("select id from users where id = $1 for update", [leaving.id]);
      await tx.unsafe("update users set status = 'deactivated' where id = $1", [leaving.id]);
      accept = acceptCaptainOffer(
        offered.offerId,
        leaving.id,
        racer.db as unknown as Database,
      ).catch((error: unknown) => error);
      await awaitBlockedBy(control, racerPid, holderPid);
      // A row the accept has already written is locked by it, and this read then fails at once.
      const unwritten = await control.sql`
        select id from team_captain_offers where id = ${offered.offerId} for update nowait`;
      expect(unwritten).toHaveLength(1);
    });

    expect(await accept).toMatchObject({ code: "captain_offer_not_open" });
    const [offer] = await control.sql<{ status: string }[]>`
      select status from team_captain_offers where id = ${offered.offerId}`;
    expect(offer?.status).toBe("open");
    const [team] = await control.sql<{ captain_id: string }[]>`
      select captain_id from teams where id = ${teamId}`;
    expect(team?.captain_id).toBe(captain.id);
  }, 60_000);

  it("waits for the deletion before it writes the offer of a deleted captain", async () => {
    const database = control.db as unknown as Database;
    const competition = await seedTeamCompetition(database, MARKER, {
      minTeamSize: 2,
      maxTeamSize: 4,
    });
    const captain = await seedPerson(database, MARKER);
    const member = await seedPerson(database, MARKER);
    const teamId = await seedTeam(database, competition, captain, [member]);
    const membershipId = await membershipIdOf(database, teamId, member.id);
    const offered = await offerCaptainRole(captain.id, teamId, { membershipId }, database);
    if (!offered.ok) throw new Error(`the offer was refused with ${offered.code}`);
    const holderPid = await backendPidOf(holder);
    const racerPid = await backendPidOf(racer);
    let accept: Promise<unknown> | undefined;

    await holder.sql.begin(async (tx) => {
      await tx.unsafe("select id from users where id = $1 for update", [captain.id]);
      await tx.unsafe("update users set status = 'deactivated' where id = $1", [captain.id]);
      accept = acceptCaptainOffer(
        offered.offerId,
        member.id,
        racer.db as unknown as Database,
      ).catch((error: unknown) => error);
      // An accept that does not wait for the captain's account ends here instead.
      await Promise.race([awaitBlockedBy(control, racerPid, holderPid), accept]);
      // A row the accept has written is locked by it or no longer reads open.
      const [unwritten] = await control.sql<{ status: string }[]>`
        select status from team_captain_offers where id = ${offered.offerId} for update nowait`;
      expect(unwritten?.status).toBe("open");
    });

    expect(await accept).toMatchObject({ code: "captain_offer_not_open" });
    const [offer] = await control.sql<{ status: string }[]>`
      select status from team_captain_offers where id = ${offered.offerId}`;
    expect(offer?.status).toBe("open");
    const [team] = await control.sql<{ captain_id: string }[]>`
      select captain_id from teams where id = ${teamId}`;
    expect(team?.captain_id).toBe(captain.id);
  }, 60_000);
});
