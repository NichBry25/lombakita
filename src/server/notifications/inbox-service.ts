import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/notifications/inbox-service");

import { and, count, desc, eq, gt, inArray, isNull, ne, not, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { MEMBER_ROLES } from "@/server/competitions/competition-access";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionParticipantRemovals,
  competitions,
  institutions,
  institutionInvitations,
  institutionMemberships,
  notifications,
  teamCaptainOffers,
  teamInvitations,
  teamMemberships,
  teams,
  userProfiles,
  users,
  type InstitutionMembershipRole,
} from "@/server/db/schema";
import { acceptJoinsRegisteredTeam } from "@/server/teams/registered-team";
import {
  teamCabang,
  teamCabangIsPaidSql,
  teamCabangJoinOn,
  teamRegistrationCloseSql,
} from "@/server/teams/team-cabang";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { registrationTabHrefOf } from "@/app/candidate-dashboard/registrations/[registrationId]/registration-tabs";

// Unified inbox read model.
//
// The inbox combines three sources for one authenticated user: their in-app notification rows, and
// the pending non-expired invitations addressed to them. Invitations are resolved STRICTLY by
// `target_user_id` (never by `invited_email`): a row with a null target is invisible to every inbox
// query until claim-at-signup populates it. The `kind` discriminant lets the render
// layer differentiate notifications from the two invitation types. Items are merged and sorted
// newest-first by `createdAt`.

export type InboxNotificationItem = {
  kind: "notification";
  id: string;
  type: string;
  title: string;
  body: string;
  readAt: Date | null;
  createdAt: Date;
  // The registration page this notice leads to, or null when it has none or the recipient cannot open it.
  linkHref: string | null;
};

export type InboxInstitutionInviteItem = {
  kind: "institution_invite";
  id: string;
  institutionName: string;
  invitedRole: InstitutionMembershipRole;
  expiresAt: Date;
  createdAt: Date;
};

export type InboxTeamInviteItem = {
  kind: "team_invite";
  id: string;
  teamName: string;
  competitionTitle: string;
  expiresAt: Date;
  createdAt: Date;
  joinsRegisteredTeam: boolean;
};

export type InboxCaptainOfferItem = {
  kind: "captain_offer";
  id: string;
  captainName: string;
  teamName: string;
  competitionTitle: string;
  createdAt: Date;
};

export type InboxItem =
  | InboxNotificationItem
  | InboxInstitutionInviteItem
  | InboxTeamInviteItem
  | InboxCaptainOfferItem;

// An offer is shown only while it can still be accepted: open, the team alive, the offered member
// still on it, the maker still its captain and its team's cabang not closed. A read writes
// nothing, so an offer past the close reads as gone and the write paths record it as expired.
const openCaptainOfferCondition = (userId: string, now: Date) =>
  and(
    eq(teamCaptainOffers.toUserId, userId),
    eq(teamCaptainOffers.status, "open"),
    ne(teams.status, "cancelled"),
    eq(teams.captainId, teamCaptainOffers.fromUserId),
    or(
      isNull(teamRegistrationCloseSql()),
      gt(teamRegistrationCloseSql(), sql`${now.toISOString()}::timestamptz`),
    ),
  );

const heldTeam = alias(teams, "held_team");
const heldMembership = alias(teamMemberships, "held_membership");

// The person is an active member of a team in the cabang of the inviting team, which the
// enclosing read joins as teams.
const holdsTeamInInvitingCabangSql = (userId: string) =>
  sql<boolean>`exists (
    select 1
    from ${teamMemberships} as ${heldMembership}
    inner join ${teams} as ${heldTeam} on ${heldTeam.id} = ${heldMembership.teamId}
    where ${heldMembership.userId} = ${userId}
      and ${heldMembership.status} = 'active'
      and ${heldTeam.competitionId} = ${teams.competitionId}
      and ${heldTeam.categoryId} = ${teams.categoryId}
  )`;

// The organizer removed the person from the competition of the inviting team, as
// isRemovedFromCompetition reads it. The enclosing read joins that team as teams.
const isRemovedFromInvitingCompetitionSql = (userId: string) =>
  sql<boolean>`exists (
    select 1
    from ${competitionParticipantRemovals}
    where ${competitionParticipantRemovals.competitionId} = ${teams.competitionId}
      and ${competitionParticipantRemovals.removedUserId} = ${userId}
      and ${competitionParticipantRemovals.undoneAt} is null
  )`;

// The person runs the competition of the inviting team, as isCompetitionHost reads it. The
// enclosing read joins that competition as competitions.
const runsInvitingCompetitionSql = (userId: string) =>
  sql<boolean>`exists (
    select 1
    from ${institutionMemberships}
    where ${institutionMemberships.institutionId} = ${competitions.institutionId}
      and ${institutionMemberships.userId} = ${userId}
      and ${institutionMemberships.status} = 'active'
      and ${inArray(institutionMemberships.membershipRole, [...MEMBER_ROLES])}
  )`;

// The page must offer the decline as long as the invitation waits, so only an invitation that nobody
// can take is left out: of a cancelled team, of a cancelled lomba, or of a registered team of a
// cabang that charges. The read must join teams and competitions.
const waitingTeamInvitationCondition = (userId: string, now: Date) =>
  and(
    eq(teamInvitations.targetUserId, userId),
    eq(teamInvitations.status, "pending"),
    gt(teamInvitations.expiresAt, now),
    ne(teams.status, "cancelled"),
    isNull(competitions.cancelledAt),
    or(ne(teams.status, "submitted"), not(teamCabangIsPaidSql())),
  );

// The tool lists what the person can accept as things stand, so it also leaves out what can end: a
// team the person holds in the same cabang, a removal by the organizer, and running the lomba. The
// read must join teams and competitions.
const acceptableTeamInvitationCondition = (userId: string, now: Date) =>
  and(
    waitingTeamInvitationCondition(userId, now),
    not(holdsTeamInInvitingCabangSql(userId)),
    not(isRemovedFromInvitingCompetitionSql(userId)),
    not(runsInvitingCompetitionSql(userId)),
  );

// The offered person is still on the team of the offer.
const activeMembershipOfOfferJoinOn = (userId: string) =>
  and(
    eq(teamMemberships.teamId, teamCaptainOffers.teamId),
    eq(teamMemberships.userId, userId),
    eq(teamMemberships.status, "active"),
  );

const DOCUMENT_NOTICE_TYPES: readonly string[] = [
  NOTIFICATION_TYPES.registrationDocumentRequested,
  NOTIFICATION_TYPES.registrationDocumentsRequested,
  NOTIFICATION_TYPES.registrationDocumentReviewed,
];

// The notice's registration, but only when the recipient can open its page now. The rule is that of
// canAccessRegistration and loadRegistrationWithCompetition in submission-service, written in SQL so
// the inbox reads every notice in one query. Tables and columns are written out, as in
// registrationLinkSql of notification-service, so every reference stays qualified.
const openRegistrationIdSql = (userId: string) =>
  sql<string | null>`(
    SELECT "competition_registrations"."id"
    FROM "competition_registrations"
    INNER JOIN "competitions" ON "competitions"."id" = "competition_registrations"."competition_id"
    WHERE "competition_registrations"."id" = "notifications"."registration_id"
      AND "competitions"."deleted_at" IS NULL
      AND (
        ("competition_registrations"."registration_type" = 'individual'
          AND "competition_registrations"."student_id" = ${userId})
        OR ("competition_registrations"."registration_type" <> 'individual'
          AND "competition_registrations"."team_id" IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM "team_memberships"
            WHERE "team_memberships"."team_id" = "competition_registrations"."team_id"
              AND "team_memberships"."user_id" = ${userId}
              AND "team_memberships"."status" = 'active'
          ))
      )
  )`;

const linkHrefOf = (type: string, openRegistrationId: string | null): string | null => {
  if (openRegistrationId === null) {
    return null;
  }

  if (DOCUMENT_NOTICE_TYPES.includes(type)) {
    return registrationTabHrefOf(openRegistrationId, "pembayaran-dokumen");
  }

  return `/candidate-dashboard/registrations/${openRegistrationId}`;
};

export const listUserInbox = async (
  userId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<InboxItem[]> => {
  const [notificationRows, institutionInviteRows, teamInviteRows, captainOfferRows] =
    await Promise.all([
      db
        .select({
          id: notifications.id,
          type: notifications.type,
          title: notifications.title,
          body: notifications.body,
          readAt: notifications.readAt,
          createdAt: notifications.createdAt,
          openRegistrationId: openRegistrationIdSql(userId),
        })
        .from(notifications)
        .where(eq(notifications.userId, userId))
        .orderBy(desc(notifications.createdAt)),
      db
        .select({
          id: institutionInvitations.id,
          institutionDisplayName: institutions.displayName,
          invitedRole: institutionInvitations.invitedRole,
          expiresAt: institutionInvitations.expiresAt,
          createdAt: institutionInvitations.createdAt,
        })
        .from(institutionInvitations)
        .innerJoin(institutions, eq(institutions.id, institutionInvitations.institutionId))
        .where(
          and(
            eq(institutionInvitations.targetUserId, userId),
            eq(institutionInvitations.status, "pending"),
            gt(institutionInvitations.expiresAt, now),
          ),
        ),
      db
        .select({
          id: teamInvitations.id,
          teamName: teams.name,
          competitionTitle: competitions.title,
          expiresAt: teamInvitations.expiresAt,
          createdAt: teamInvitations.createdAt,
          teamStatus: teams.status,
          teamCabangIsPaid: teamCabangIsPaidSql(),
        })
        .from(teamInvitations)
        .innerJoin(teams, eq(teams.id, teamInvitations.teamId))
        .innerJoin(competitions, eq(competitions.id, teams.competitionId))
        .where(waitingTeamInvitationCondition(userId, now)),
      db
        .select({
          id: teamCaptainOffers.id,
          captainName: sql<string>`coalesce(${userProfiles.displayName}, ${users.username})`,
          teamName: teams.name,
          competitionTitle: competitions.title,
          createdAt: teamCaptainOffers.createdAt,
        })
        .from(teamCaptainOffers)
        .innerJoin(teams, eq(teams.id, teamCaptainOffers.teamId))
        .leftJoin(teamCabang, teamCabangJoinOn())
        .innerJoin(competitions, eq(competitions.id, teams.competitionId))
        .innerJoin(teamMemberships, activeMembershipOfOfferJoinOn(userId))
        .innerJoin(users, eq(users.id, teamCaptainOffers.fromUserId))
        .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
        .where(openCaptainOfferCondition(userId, now)),
    ]);

  const items: InboxItem[] = [
    ...notificationRows.map(
      (row): InboxNotificationItem => ({
        kind: "notification",
        id: row.id,
        type: row.type,
        title: row.title,
        body: row.body,
        readAt: row.readAt,
        createdAt: row.createdAt,
        linkHref: linkHrefOf(row.type, row.openRegistrationId),
      }),
    ),
    ...institutionInviteRows.map(
      (row): InboxInstitutionInviteItem => ({
        kind: "institution_invite",
        id: row.id,
        institutionName: row.institutionDisplayName,
        invitedRole: row.invitedRole,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
      }),
    ),
    ...teamInviteRows.map(
      (row): InboxTeamInviteItem => ({
        kind: "team_invite",
        id: row.id,
        teamName: row.teamName,
        competitionTitle: row.competitionTitle,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        joinsRegisteredTeam: acceptJoinsRegisteredTeam({
          status: row.teamStatus,
          cabangIsPaid: row.teamCabangIsPaid,
        }),
      }),
    ),
    ...captainOfferRows.map(
      (row): InboxCaptainOfferItem => ({
        kind: "captain_offer",
        id: row.id,
        captainName: row.captainName,
        teamName: row.teamName,
        competitionTitle: row.competitionTitle,
        createdAt: row.createdAt,
      }),
    ),
  ];

  items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  return items;
};

// Unread count = unread notification rows + every pending non-expired invitation addressed to the
// user + every open captain offer made to them (invitations and offers are inherently
// "unread/actionable" until accepted, declined, or expired).
export const countUnreadInboxItems = async (
  userId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<number> => {
  const [unreadNotificationRows, institutionInviteRows, teamInviteRows, captainOfferRows] =
    await Promise.all([
      db
        .select({ value: count() })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), isNull(notifications.readAt))),
      db
        .select({ value: count() })
        .from(institutionInvitations)
        .where(
          and(
            eq(institutionInvitations.targetUserId, userId),
            eq(institutionInvitations.status, "pending"),
            gt(institutionInvitations.expiresAt, now),
          ),
        ),
      db
        .select({ value: count() })
        .from(teamInvitations)
        .innerJoin(teams, eq(teams.id, teamInvitations.teamId))
        .innerJoin(competitions, eq(competitions.id, teams.competitionId))
        .where(waitingTeamInvitationCondition(userId, now)),
      db
        .select({ value: count() })
        .from(teamCaptainOffers)
        .innerJoin(teams, eq(teams.id, teamCaptainOffers.teamId))
        .leftJoin(teamCabang, teamCabangJoinOn())
        .innerJoin(competitions, eq(competitions.id, teams.competitionId))
        .innerJoin(teamMemberships, activeMembershipOfOfferJoinOn(userId))
        .where(openCaptainOfferCondition(userId, now)),
    ]);

  return (
    Number(unreadNotificationRows[0]?.value ?? 0) +
    Number(institutionInviteRows[0]?.value ?? 0) +
    Number(teamInviteRows[0]?.value ?? 0) +
    Number(captainOfferRows[0]?.value ?? 0)
  );
};

export type OpenTeamRequest = {
  kind: "team_invitation" | "captain_offer";
  teamName: string;
  competitionTitle: string;
  // Null for a captain offer, which goes to a person who is on the team.
  isTeamRegistered: boolean | null;
  // When a team invitation expires, or the registration close of the team of a captain offer.
  lastDate: Date | null;
  createdAt: Date;
};

export type OpenTeamRequests = { requests: OpenTeamRequest[]; total: number };

const OPEN_TEAM_REQUEST_LIMIT = 50;

// Counted before the limit applies, so the read that gives the rows also gives their number.
const matchingRowCountSql = () => sql<number>`count(*) over()::int`;

/**
 * The team invitations and captain offers that wait for this person's answer, newest first. It
 * names no other person, and leaves out the team invitations that cannot be taken as things stand.
 */
export const listOpenTeamRequests = async (
  userId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<OpenTeamRequests> => {
  const [invitationRows, offerRows] = await Promise.all([
    db
      .select({
        teamName: teams.name,
        competitionTitle: competitions.title,
        teamStatus: teams.status,
        teamCabangIsPaid: teamCabangIsPaidSql(),
        lastDate: teamInvitations.expiresAt,
        createdAt: teamInvitations.createdAt,
        matchingRowCount: matchingRowCountSql(),
      })
      .from(teamInvitations)
      .innerJoin(teams, eq(teams.id, teamInvitations.teamId))
      .innerJoin(competitions, eq(competitions.id, teams.competitionId))
      .where(acceptableTeamInvitationCondition(userId, now))
      .orderBy(desc(teamInvitations.createdAt))
      .limit(OPEN_TEAM_REQUEST_LIMIT),
    db
      .select({
        teamName: teams.name,
        competitionTitle: competitions.title,
        lastDate: teamRegistrationCloseSql(),
        createdAt: teamCaptainOffers.createdAt,
        matchingRowCount: matchingRowCountSql(),
      })
      .from(teamCaptainOffers)
      .innerJoin(teams, eq(teams.id, teamCaptainOffers.teamId))
      .leftJoin(teamCabang, teamCabangJoinOn())
      .innerJoin(competitions, eq(competitions.id, teams.competitionId))
      .innerJoin(teamMemberships, activeMembershipOfOfferJoinOn(userId))
      .where(openCaptainOfferCondition(userId, now))
      .orderBy(desc(teamCaptainOffers.createdAt))
      .limit(OPEN_TEAM_REQUEST_LIMIT),
  ]);

  const invitations = invitationRows.map(
    (row): OpenTeamRequest => ({
      kind: "team_invitation",
      teamName: row.teamName,
      competitionTitle: row.competitionTitle,
      isTeamRegistered: acceptJoinsRegisteredTeam({
        status: row.teamStatus,
        cabangIsPaid: row.teamCabangIsPaid,
      }),
      lastDate: row.lastDate,
      createdAt: row.createdAt,
    }),
  );
  const offers = offerRows.map(
    (row): OpenTeamRequest => ({
      kind: "captain_offer",
      teamName: row.teamName,
      competitionTitle: row.competitionTitle,
      isTeamRegistered: null,
      lastDate: row.lastDate,
      createdAt: row.createdAt,
    }),
  );
  const newestFirst = [...invitations, ...offers].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  );
  const invitationTotal = invitationRows[0]?.matchingRowCount ?? 0;
  const offerTotal = offerRows[0]?.matchingRowCount ?? 0;

  return {
    requests: newestFirst.slice(0, OPEN_TEAM_REQUEST_LIMIT),
    total: invitationTotal + offerTotal,
  };
};
