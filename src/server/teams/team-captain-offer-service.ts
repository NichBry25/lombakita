import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-captain-offer-service");

import { and, eq, inArray, lte, notInArray, sql } from "drizzle-orm";
import { isRegistrationEndPast } from "@/lib/competitions/competition-timeline";
import { getDb, type Database } from "@/server/db/client";
import { pgErrorCode } from "@/server/db/pg-error-code";
import {
  competitionRegistrations,
  competitions,
  teamCaptainOffers,
  teamMemberships,
  teams,
  userProfiles,
  users,
  type TeamCaptainOfferStatus,
  type TeamStatus,
} from "@/server/db/schema";
import {
  enqueueTeamCaptainChanged,
  enqueueTeamCaptainOfferAnswered,
  enqueueTeamCaptainOfferReceived,
} from "@/server/async/enqueue";
import type { TeamCaptainOfferAnswer } from "@/server/async/contracts";
import { enqueueQuietly } from "@/server/async/enqueue-quietly";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import { assertCompetitionNotFrozen } from "@/server/competitions/competition-access";
import {
  findAnyTeamRegistrationRow,
  hasUnverifiedChargeablePayment,
  lockPaymentGroupAnchorRow,
} from "@/server/finance/paid-registration";
import { changeTeamCaptain } from "@/server/teams/team-captain-change";
import { TeamError } from "@/server/teams/team-core";
import {
  decideCaptainOfferAccept,
  refuseCaptainOffer,
  toCaptainOfferError,
  type CaptainOfferRefusal,
} from "@/server/teams/team-captain-offer-core";
import { lockTeamRow, type LockedTeam } from "@/server/teams/team-row-lock";
import { teamCabang, teamCabangJoinOn, teamRegistrationCloseSql } from "@/server/teams/team-cabang";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

const OPEN_OFFER_UNIQUE_INDEX = "team_captain_offers_team_open_unique_idx";

const hasOpenOfferUniqueViolation = (error: unknown): boolean => {
  if (pgErrorCode(error) !== "23505") return false;
  return String(error instanceof Error ? error.message : error).includes(OPEN_OFFER_UNIQUE_INDEX);
};

const toFrozenTeamError = (code: "competition_frozen", message: string): TeamError =>
  new TeamError(code, message);

type OfferRow = {
  id: string;
  teamId: string;
  fromUserId: string | null;
  toUserId: string | null;
  status: TeamCaptainOfferStatus;
};

const OFFER_COLUMNS = {
  id: teamCaptainOffers.id,
  teamId: teamCaptainOffers.teamId,
  fromUserId: teamCaptainOffers.fromUserId,
  toUserId: teamCaptainOffers.toUserId,
  status: teamCaptainOffers.status,
} as const;

const loadOffer = async (
  db: Database | TransactionClient,
  offerId: string,
): Promise<OfferRow | null> => {
  const [offer] = await db
    .select(OFFER_COLUMNS)
    .from(teamCaptainOffers)
    .where(eq(teamCaptainOffers.id, offerId))
    .limit(1);
  return offer ?? null;
};

const loadTeamIdentity = async (
  db: Database,
  teamId: string,
): Promise<{ competitionId: string; captainId: string } | null> => {
  const [team] = await db
    .select({ competitionId: teams.competitionId, captainId: teams.captainId })
    .from(teams)
    .where(eq(teams.id, teamId))
    .limit(1);
  return team ?? null;
};

const hasRegistrationClosed = async (
  tx: TransactionClient,
  teamId: string,
  now: Date,
): Promise<boolean> => {
  const [team] = await tx
    .select({ registrationEndAt: teamRegistrationCloseSql() })
    .from(teams)
    .innerJoin(competitions, eq(competitions.id, teams.competitionId))
    .leftJoin(teamCabang, teamCabangJoinOn())
    .where(eq(teams.id, teamId))
    .limit(1);
  return isRegistrationEndPast(team?.registrationEndAt, now.getTime());
};

const isActiveMemberOfTeam = async (
  tx: TransactionClient,
  teamId: string,
  userId: string | null,
): Promise<boolean> => {
  if (userId === null) return false;
  const [membership] = await tx
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .where(
      and(
        eq(teamMemberships.teamId, teamId),
        eq(teamMemberships.userId, userId),
        eq(teamMemberships.status, "active"),
      ),
    )
    .limit(1);
  return membership !== undefined;
};

// The payment of a submitted team is anchored on one member's row. Taken after the team row lock.
const isTeamPaymentOpen = async (tx: TransactionClient, team: LockedTeam): Promise<boolean> => {
  if (team.status !== "submitted") return false;
  const anyRowId = await findAnyTeamRegistrationRow(team.id, tx);
  if (anyRowId === null) return false;
  await lockPaymentGroupAnchorRow(anyRowId, tx);
  return hasUnverifiedChargeablePayment(anyRowId, tx);
};

const closeOpenOffer = async (
  tx: TransactionClient,
  offerId: string,
  status: Exclude<TeamCaptainOfferStatus, "open">,
  now: Date,
): Promise<boolean> => {
  const closed = await tx
    .update(teamCaptainOffers)
    .set({ status, decidedAt: now })
    .where(and(eq(teamCaptainOffers.id, offerId), eq(teamCaptainOffers.status, "open")))
    .returning({ id: teamCaptainOffers.id });
  return closed.length === 1;
};

const closeOpenOffersOfTeams = async (
  tx: TransactionClient,
  teamIds: string[],
  status: Exclude<TeamCaptainOfferStatus, "open">,
  now: Date,
): Promise<void> => {
  if (teamIds.length === 0) return;
  await tx
    .update(teamCaptainOffers)
    .set({ status, decidedAt: now })
    .where(and(inArray(teamCaptainOffers.teamId, teamIds), eq(teamCaptainOffers.status, "open")));
};

// The registration close job and every write path that meets an offer open past the close call
// this, because a read shows such an offer as expired and writes nothing.
export const expireOpenCaptainOffersOfTeams = async (
  tx: TransactionClient,
  teamIds: string[],
  now: Date,
): Promise<void> => {
  await closeOpenOffersOfTeams(tx, teamIds, "expired", now);
};

// The registration close job: every open offer of a team whose cabang's registration has closed.
// One statement, so the close it compares with is
// the one stored at the write and a close moved later is not mistaken for a passed one.
export const expireCaptainOffersPastRegistrationClose = async (
  now: Date,
  db: Database = getDb(),
): Promise<number> => {
  const teamsPastClose = db
    .select({ id: teams.id })
    .from(teams)
    .innerJoin(competitions, eq(competitions.id, teams.competitionId))
    .leftJoin(teamCabang, teamCabangJoinOn())
    .where(lte(teamRegistrationCloseSql(), sql`${now.toISOString()}::timestamptz`));

  const expired = await db
    .update(teamCaptainOffers)
    .set({ status: "expired", decidedAt: now })
    .where(
      and(eq(teamCaptainOffers.status, "open"), inArray(teamCaptainOffers.teamId, teamsPastClose)),
    )
    .returning({ id: teamCaptainOffers.id });
  return expired.length;
};

// The host's hand-over inside a removal decides the captain, so an offer by the old captain ends.
export const supersedeOpenCaptainOfferOfTeam = async (
  tx: TransactionClient,
  teamId: string,
  now: Date,
): Promise<void> => {
  await closeOpenOffersOfTeams(tx, [teamId], "superseded", now);
};

// A team that ends takes its open offers with it.
export const lapseOpenCaptainOffersOfTeams = async (
  tx: TransactionClient,
  teamIds: string[],
  now: Date,
): Promise<void> => {
  await closeOpenOffersOfTeams(tx, teamIds, "lapsed", now);
};

// Called by every path that ends this member's active place on the team, inside that path's
// transaction. Returns the lapsed offer ids so the path can tell the captain after it commits.
export const lapseOpenCaptainOffersFor = async (
  tx: TransactionClient,
  teamId: string,
  userId: string,
  now: Date,
): Promise<string[]> => {
  const lapsed = await tx
    .update(teamCaptainOffers)
    .set({ status: "lapsed", decidedAt: now })
    .where(
      and(
        eq(teamCaptainOffers.teamId, teamId),
        eq(teamCaptainOffers.toUserId, userId),
        eq(teamCaptainOffers.status, "open"),
      ),
    )
    .returning({ id: teamCaptainOffers.id });
  return lapsed.map((offer) => offer.id);
};

export type TeamCaptainHandOverState = {
  openOffer: { id: string; toUserId: string; toName: string } | null;
  paymentIsOpen: boolean;
};

// What the team page shows the captain. A read writes nothing: an offer past the registration close
// reads as no offer, and the write paths record it as expired.
export const readTeamCaptainHandOverState = async (
  team: { id: string; status: TeamStatus },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<TeamCaptainHandOverState> => {
  const [offer] = await db
    .select({
      id: teamCaptainOffers.id,
      toUserId: teamMemberships.userId,
      toName: sql<string>`coalesce(${userProfiles.displayName}, ${users.username})`,
      registrationEndAt: teamRegistrationCloseSql(),
    })
    .from(teamCaptainOffers)
    .innerJoin(teams, eq(teams.id, teamCaptainOffers.teamId))
    .innerJoin(competitions, eq(competitions.id, teams.competitionId))
    .leftJoin(teamCabang, teamCabangJoinOn())
    .innerJoin(
      teamMemberships,
      and(
        eq(teamMemberships.teamId, teamCaptainOffers.teamId),
        eq(teamMemberships.userId, teamCaptainOffers.toUserId),
        eq(teamMemberships.status, "active"),
      ),
    )
    .innerJoin(users, eq(users.id, teamMemberships.userId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(
      and(
        eq(teamCaptainOffers.teamId, team.id),
        eq(teamCaptainOffers.status, "open"),
        eq(teams.captainId, teamCaptainOffers.fromUserId),
      ),
    )
    .limit(1);

  const isOpen =
    offer !== undefined && !isRegistrationEndPast(offer.registrationEndAt, now.getTime());
  const anyRowId =
    team.status === "submitted" ? await findAnyTeamRegistrationRow(team.id, db) : null;
  const paymentIsOpen = anyRowId !== null && (await hasUnverifiedChargeablePayment(anyRowId, db));

  return {
    openOffer: isOpen ? { id: offer.id, toUserId: offer.toUserId, toName: offer.toName } : null,
    paymentIsOpen,
  };
};

const announceAnswer = async (offerId: string, answer: TeamCaptainOfferAnswer): Promise<void> => {
  await enqueueQuietly("team.captain_offer_answered", () =>
    enqueueTeamCaptainOfferAnswered({ offerId, answer }),
  );
};

// Tells each captain that the offer to a member who left lapsed. Called after the path commits.
export const announceCaptainOffersLapsed = async (offerIds: string[]): Promise<void> => {
  for (const offerId of offerIds) {
    await announceAnswer(offerId, "lapsed");
  }
};

const assertTeamTakesACaptainChange = (status: TeamStatus): void => {
  if (status === "forming" || status === "submitted") return;
  throw toCaptainOfferError("captain_offer_team_closed");
};

// The member a captain offers the role to, named by the membership or by the account.
export type CaptainOfferTarget = { membershipId: string } | { userId: string };

const resolveOfferTargetUserId = async (
  tx: TransactionClient,
  teamId: string,
  target: CaptainOfferTarget,
): Promise<string> => {
  if ("userId" in target) return target.userId;

  const [membership] = await tx
    .select({ userId: teamMemberships.userId })
    .from(teamMemberships)
    .where(
      and(
        eq(teamMemberships.id, target.membershipId),
        eq(teamMemberships.teamId, teamId),
        eq(teamMemberships.status, "active"),
      ),
    )
    .limit(1);
  if (!membership) throw toCaptainOfferError("captain_offer_target_invalid");
  return membership.userId;
};

// The key share lock on the account row makes a deletion wait for this transaction, or makes this
// read wait for the deletion and then see it.
const isDeletedAccount = async (tx: TransactionClient, userId: string): Promise<boolean> => {
  const [account] = await tx
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .for("key share");
  return account?.status === "deactivated";
};

const assertTargetIsActiveOtherMember = async (
  tx: TransactionClient,
  teamId: string,
  captainUserId: string,
  toUserId: string,
): Promise<void> => {
  const isOtherActiveMember =
    toUserId !== captainUserId && (await isActiveMemberOfTeam(tx, teamId, toUserId));
  if (!isOtherActiveMember) throw toCaptainOfferError("captain_offer_target_invalid");
  if (await isDeletedAccount(tx, toUserId)) {
    throw toCaptainOfferError("captain_offer_target_invalid");
  }
};

const assertNoOpenOffer = async (tx: TransactionClient, teamId: string): Promise<void> => {
  const [open] = await tx
    .select({ id: teamCaptainOffers.id })
    .from(teamCaptainOffers)
    .where(and(eq(teamCaptainOffers.teamId, teamId), eq(teamCaptainOffers.status, "open")))
    .limit(1);
  if (open) throw toCaptainOfferError("team_captain_offer_open");
};

type OfferInput = {
  callerUserId: string;
  teamId: string;
  competitionId: string;
  target: CaptainOfferTarget;
  now: Date;
};

const offerInsideTransaction = async (
  tx: TransactionClient,
  input: OfferInput,
): Promise<{ ok: true; offerId: string } | CaptainOfferRefusal> => {
  await acquireCompetitionParticipationLock(tx, input.competitionId);
  await assertCompetitionNotFrozen(tx, input.competitionId, toFrozenTeamError);

  const team = await lockTeamRow(tx, input.teamId);
  if (!team) throw new TeamError("team_not_found", "Team not found");
  if (team.captainId !== input.callerUserId || (await isDeletedAccount(tx, input.callerUserId))) {
    throw new TeamError("team_not_captain", "Only the team captain may perform this action");
  }
  assertTeamTakesACaptainChange(team.status);

  if (await hasRegistrationClosed(tx, team.id, input.now)) {
    await expireOpenCaptainOffersOfTeams(tx, [team.id], input.now);
    return refuseCaptainOffer("captain_offer_registration_closed");
  }

  const toUserId = await resolveOfferTargetUserId(tx, team.id, input.target);
  await assertTargetIsActiveOtherMember(tx, team.id, input.callerUserId, toUserId);
  await assertNoOpenOffer(tx, team.id);
  if (await isTeamPaymentOpen(tx, team)) {
    throw toCaptainOfferError("team_captain_offer_payment_open");
  }

  try {
    const [offer] = await tx
      .insert(teamCaptainOffers)
      .values({ teamId: team.id, fromUserId: input.callerUserId, toUserId })
      .returning({ id: teamCaptainOffers.id });
    return { ok: true, offerId: offer!.id };
  } catch (error) {
    if (hasOpenOfferUniqueViolation(error)) throw toCaptainOfferError("team_captain_offer_open");
    throw error;
  }
};

// The captain offers the role to one active member. The captain stays captain until the member
// accepts. A refusal that wrote a status comes back as a result after the transaction commits.
export const offerCaptainRole = async (
  callerUserId: string,
  teamId: string,
  target: CaptainOfferTarget,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ ok: true; offerId: string } | CaptainOfferRefusal> => {
  const team = await loadTeamIdentity(db, teamId);
  if (!team) throw new TeamError("team_not_found", "Team not found");
  if (team.captainId !== callerUserId) {
    throw new TeamError("team_not_captain", "Only the team captain may perform this action");
  }

  const result = await db.transaction((tx) =>
    offerInsideTransaction(tx, {
      callerUserId,
      teamId,
      competitionId: team.competitionId,
      target,
      now,
    }),
  );

  if (result.ok) {
    await enqueueQuietly("team.captain_offer_received", () =>
      enqueueTeamCaptainOfferReceived({ offerId: result.offerId }),
    );
  }
  return result;
};

type Answerer = "from" | "to";

type OfferUnderLock = { offer: OfferRow; team: LockedTeam };

// Locks in the order participation, team row. The offer is read again after both, so the status
// the decision turns on is the one the team's last writer left.
const lockOfferForAnswer = async (
  tx: TransactionClient,
  offerId: string,
  userId: string,
  answerer: Answerer,
  competitionId: string,
  teamId: string,
): Promise<OfferUnderLock> => {
  await acquireCompetitionParticipationLock(tx, competitionId);
  const team = await lockTeamRow(tx, teamId);
  const offer = await loadOffer(tx, offerId);
  const partyId = answerer === "from" ? offer?.fromUserId : offer?.toUserId;
  if (!team || !offer || partyId !== userId || offer.teamId !== teamId) {
    throw toCaptainOfferError("captain_offer_not_found");
  }
  return { offer, team };
};

const findOfferTeamIdentity = async (
  db: Database,
  offerId: string,
  userId: string,
  answerer: Answerer,
): Promise<{ teamId: string; competitionId: string }> => {
  const offer = await loadOffer(db, offerId);
  const partyId = answerer === "from" ? offer?.fromUserId : offer?.toUserId;
  if (!offer || partyId !== userId) throw toCaptainOfferError("captain_offer_not_found");

  const team = await loadTeamIdentity(db, offer.teamId);
  if (!team) throw toCaptainOfferError("captain_offer_not_found");
  return { teamId: offer.teamId, competitionId: team.competitionId };
};

const closeAnOfferThatIsNoLongerOpen = async (
  tx: TransactionClient,
  offer: OfferRow,
  now: Date,
): Promise<CaptainOfferRefusal | null> => {
  if (offer.status !== "open") throw toCaptainOfferError("captain_offer_not_open");
  if (!(await hasRegistrationClosed(tx, offer.teamId, now))) return null;

  await closeOpenOffer(tx, offer.id, "expired", now);
  return refuseCaptainOffer("captain_offer_registration_closed");
};

// The captain takes an open offer back. Only the captain who made it may.
export const withdrawCaptainOffer = async (
  callerUserId: string,
  teamId: string,
  offerId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ ok: true; status: "withdrawn" } | CaptainOfferRefusal> => {
  // Open while the competition is frozen: a withdrawal leaves the captain as it is, and the freeze holds back only changes to who leads the team.
  const identity = await findOfferTeamIdentity(db, offerId, callerUserId, "from");
  if (identity.teamId !== teamId) throw toCaptainOfferError("captain_offer_not_found");

  return db.transaction(async (tx) => {
    const { offer } = await lockOfferForAnswer(
      tx,
      offerId,
      callerUserId,
      "from",
      identity.competitionId,
      teamId,
    );
    const refusal = await closeAnOfferThatIsNoLongerOpen(tx, offer, now);
    if (refusal) return refusal;

    if (!(await closeOpenOffer(tx, offer.id, "withdrawn", now))) {
      throw toCaptainOfferError("captain_offer_not_open");
    }
    return { ok: true as const, status: "withdrawn" as const };
  });
};

// The offered member turns the role down. The captain is told, and stays captain.
export const declineCaptainOffer = async (
  offerId: string,
  userId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ ok: true; status: "declined" } | CaptainOfferRefusal> => {
  // Open while the competition is frozen: a decline leaves the captain as it is, and the freeze holds back only changes to who leads the team.
  const identity = await findOfferTeamIdentity(db, offerId, userId, "to");

  const result = await db.transaction(async (tx) => {
    const { offer } = await lockOfferForAnswer(
      tx,
      offerId,
      userId,
      "to",
      identity.competitionId,
      identity.teamId,
    );
    const refusal = await closeAnOfferThatIsNoLongerOpen(tx, offer, now);
    if (refusal) return refusal;

    if (!(await closeOpenOffer(tx, offer.id, "declined", now))) {
      throw toCaptainOfferError("captain_offer_not_open");
    }
    return { ok: true as const, status: "declined" as const };
  });

  if (result.ok) await announceAnswer(offerId, "declined");
  return result;
};

const loadActiveMemberUserIds = async (
  tx: TransactionClient,
  teamId: string,
  except: string[],
): Promise<string[]> => {
  const members = await tx
    .select({ userId: teamMemberships.userId })
    .from(teamMemberships)
    .where(
      and(
        eq(teamMemberships.teamId, teamId),
        eq(teamMemberships.status, "active"),
        notInArray(teamMemberships.userId, except),
      ),
    );
  return members.map((member) => member.userId);
};

const toCaptainHandOverConflict = (): TeamError =>
  new TeamError(
    "team_state_conflict",
    "Team state changed during the hand-over. Reload and retry.",
  );

// A team that is not submitted has no registration rows yet, so it has nothing to move.
const findNewCaptainRegistrationId = async (
  tx: TransactionClient,
  team: LockedTeam,
  newCaptainUserId: string,
): Promise<string | null> => {
  if (team.status !== "submitted") return null;

  const [newCaptainRow] = await tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, team.id),
        eq(competitionRegistrations.studentId, newCaptainUserId),
        inArray(competitionRegistrations.status, ["confirmed", "pending_payment"]),
      ),
    )
    .limit(1);
  if (!newCaptainRow) throw toCaptainHandOverConflict();

  return newCaptainRow.id;
};

const swapCaptain = async (
  tx: TransactionClient,
  team: LockedTeam,
  fromUserId: string,
  toUserId: string,
): Promise<void> => {
  const newCaptainRegistrationId = await findNewCaptainRegistrationId(tx, team, toUserId);
  const outcome = await changeTeamCaptain(tx, {
    teamId: team.id,
    fromUserId,
    toUserId,
    newCaptainRegistrationId,
  });
  if (outcome === "conflict") throw toCaptainHandOverConflict();
};

type AcceptOutcome = { ok: true; status: "accepted"; teamId: string; announceTo: string[] };

const acceptInsideTransaction = async (
  tx: TransactionClient,
  offerId: string,
  userId: string,
  identity: { teamId: string; competitionId: string },
  now: Date,
): Promise<AcceptOutcome | CaptainOfferRefusal> => {
  await acquireCompetitionParticipationLock(tx, identity.competitionId);
  await assertCompetitionNotFrozen(tx, identity.competitionId, toFrozenTeamError);

  const { offer, team } = await lockOfferForAnswer(
    tx,
    offerId,
    userId,
    "to",
    identity.competitionId,
    identity.teamId,
  );
  // Both accounts are read before the offer row is written, so a deletion that holds one of them
  // never waits on that row.
  if (await isDeletedAccount(tx, userId)) throw toCaptainOfferError("captain_offer_not_open");
  if (offer.fromUserId !== null && (await isDeletedAccount(tx, offer.fromUserId))) {
    throw toCaptainOfferError("captain_offer_not_open");
  }
  assertTeamTakesACaptainChange(team.status);

  const decision = decideCaptainOfferAccept({
    offerStatus: offer.status,
    registrationHasClosed: await hasRegistrationClosed(tx, identity.teamId, now),
    offeredMemberIsActive: await isActiveMemberOfTeam(tx, team.id, offer.toUserId),
    makerIsStillCaptain: offer.fromUserId !== null && team.captainId === offer.fromUserId,
    teamPaymentIsOpen: await isTeamPaymentOpen(tx, team),
  });

  if (!decision.allowed) {
    if (decision.statusToWrite === null) throw toCaptainOfferError(decision.code);
    await closeOpenOffer(tx, offer.id, decision.statusToWrite, now);
    return refuseCaptainOffer(decision.code);
  }

  if (!(await closeOpenOffer(tx, offer.id, "accepted", now))) {
    throw toCaptainOfferError("captain_offer_not_open");
  }
  const oldCaptainUserId = offer.fromUserId!;
  await swapCaptain(tx, team, oldCaptainUserId, userId);

  const announceTo = await loadActiveMemberUserIds(tx, team.id, [userId, oldCaptainUserId]);
  return { ok: true, status: "accepted", teamId: team.id, announceTo };
};

// The offered member takes the role. The offer, both roles, teams.captain_id and the team's open
// once-per-team documents move in one transaction. A refusal that wrote a status comes back as a
// result after the transaction commits.
export const acceptCaptainOffer = async (
  offerId: string,
  userId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ ok: true; status: "accepted"; teamId: string } | CaptainOfferRefusal> => {
  const identity = await findOfferTeamIdentity(db, offerId, userId, "to");
  const result = await db.transaction((tx) =>
    acceptInsideTransaction(tx, offerId, userId, identity, now),
  );
  if (!result.ok) return result;

  await announceAnswer(offerId, "accepted");
  for (const recipientUserId of result.announceTo) {
    await enqueueQuietly("team.captain_changed", () =>
      enqueueTeamCaptainChanged({
        changeId: offerId,
        teamId: result.teamId,
        recipientUserId,
        newCaptainUserId: userId,
      }),
    );
  }
  return { ok: true, status: "accepted", teamId: result.teamId };
};
