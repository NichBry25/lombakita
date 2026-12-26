import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-view");

// What one viewer may see of a team. Each field is named here, so that a column the server reads for
// its own work never reaches a browser.

import type { TeamMembershipRole, TeamStatus } from "@/server/db/schema";
import type {
  TeamInvitationEntry,
  TeamRecord,
  TeamRosterEntry,
  TeamWithRoster,
} from "@/server/teams/team-core";

export type ViewerTeamRecord = {
  id: string;
  competitionId: string;
  categoryId: string;
  name: string;
  status: TeamStatus;
  viewerIsCaptain: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type ViewerTeamMember = {
  membershipId: string;
  role: TeamMembershipRole;
  // Null for a deleted account. The surface that shows the team words it.
  name: string | null;
  isViewer: boolean;
  accountDeleted: boolean;
};

// Only the captain is told whom an invitation is for.
export type ViewerTeamInvitation = { id: string; expiresAt: Date; invitee?: string };

export type ViewerTeam = {
  team: ViewerTeamRecord;
  roster: ViewerTeamMember[];
  pendingInvitations: ViewerTeamInvitation[];
};

export type ViewerCaptainOffer = { id: string; toName: string };

// The stored row does not say whether the captain typed an address or a username. An account made
// after the invitation can only have been invited by its address. An older account's full username
// would tell whose a typed address is, so only its first two characters are shown.
export const inviteeShownToCaptain = (invitation: TeamInvitationEntry): string => {
  const { inviteeAccount } = invitation;
  if (inviteeAccount === null) return invitation.invitedEmail;
  if (inviteeAccount.createdAt > invitation.createdAt) return invitation.invitedEmail;
  return `${inviteeAccount.username.slice(0, 2)}•••`;
};

const toViewerTeamRecord = (team: TeamRecord, viewerUserId: string): ViewerTeamRecord => ({
  id: team.id,
  competitionId: team.competitionId,
  categoryId: team.categoryId,
  name: team.name,
  status: team.status,
  viewerIsCaptain: team.captainId === viewerUserId,
  createdAt: team.createdAt,
  updatedAt: team.updatedAt,
});

// The username of a deleted account holds its account id, so it is never used as the name.
const toViewerTeamMember = (member: TeamRosterEntry, viewerUserId: string): ViewerTeamMember => {
  const accountDeleted = member.accountStatus === "deactivated";
  const name = accountDeleted ? null : (member.displayName ?? member.username);
  return {
    membershipId: member.membershipId,
    role: member.role,
    name,
    isViewer: member.userId === viewerUserId,
    accountDeleted,
  };
};

const toViewerTeamInvitation = (
  invitation: TeamInvitationEntry,
  viewerIsCaptain: boolean,
): ViewerTeamInvitation => {
  const seenByEveryMember = { id: invitation.id, expiresAt: invitation.expiresAt };
  if (!viewerIsCaptain) return seenByEveryMember;
  return { ...seenByEveryMember, invitee: inviteeShownToCaptain(invitation) };
};

export const toViewerTeam = (snapshot: TeamWithRoster, viewerUserId: string): ViewerTeam => {
  const team = toViewerTeamRecord(snapshot.team, viewerUserId);
  const roster = snapshot.roster.map((member) => toViewerTeamMember(member, viewerUserId));
  const pendingInvitations = snapshot.pendingInvitations.map((invitation) =>
    toViewerTeamInvitation(invitation, team.viewerIsCaptain),
  );
  return { team, roster, pendingInvitations };
};

export const toViewerCaptainOffer = (offer: {
  id: string;
  toName: string;
}): ViewerCaptainOffer => ({ id: offer.id, toName: offer.toName });
