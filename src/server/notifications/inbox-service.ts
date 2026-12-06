import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/notifications/inbox-service");

import { and, count, desc, eq, gt, isNull, ne, or, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitions,
  institutions,
  institutionInvitations,
  notifications,
  teamCaptainOffers,
  teamInvitations,
  teamMemberships,
  teams,
  userProfiles,
  users,
  type InstitutionMembershipRole,
} from "@/server/db/schema";
import { teamCabang, teamCabangJoinOn, teamRegistrationCloseSql } from "@/server/teams/team-cabang";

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
        })
        .from(teamInvitations)
        .innerJoin(teams, eq(teams.id, teamInvitations.teamId))
        .innerJoin(competitions, eq(competitions.id, teams.competitionId))
        .where(
          and(
            eq(teamInvitations.targetUserId, userId),
            eq(teamInvitations.status, "pending"),
            gt(teamInvitations.expiresAt, now),
          ),
        ),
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
        .innerJoin(
          teamMemberships,
          and(
            eq(teamMemberships.teamId, teamCaptainOffers.teamId),
            eq(teamMemberships.userId, userId),
            eq(teamMemberships.status, "active"),
          ),
        )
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
        .where(
          and(
            eq(teamInvitations.targetUserId, userId),
            eq(teamInvitations.status, "pending"),
            gt(teamInvitations.expiresAt, now),
          ),
        ),
      db
        .select({ value: count() })
        .from(teamCaptainOffers)
        .innerJoin(teams, eq(teams.id, teamCaptainOffers.teamId))
        .leftJoin(teamCabang, teamCabangJoinOn())
        .innerJoin(competitions, eq(competitions.id, teams.competitionId))
        .innerJoin(
          teamMemberships,
          and(
            eq(teamMemberships.teamId, teamCaptainOffers.teamId),
            eq(teamMemberships.userId, userId),
            eq(teamMemberships.status, "active"),
          ),
        )
        .where(openCaptainOfferCondition(userId, now)),
    ]);

  return (
    Number(unreadNotificationRows[0]?.value ?? 0) +
    Number(institutionInviteRows[0]?.value ?? 0) +
    Number(teamInviteRows[0]?.value ?? 0) +
    Number(captainOfferRows[0]?.value ?? 0)
  );
};
