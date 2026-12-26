// @vitest-environment node
//
// WHAT A VIEWER OF A TEAM IS GIVEN, AGAINST A REAL DATABASE.
//
// Every answer is read from the route that sends it, and the page props from the loader and the
// sections the two pages render. Each test runs inside one transaction that is rolled back.

import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import { teamInvitations } from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  deleteAccount,
  membershipIdOf,
  seedPerson,
  seedTeam,
  seedTeamCompetition,
  type SeededPerson,
} from "@/server/testing/team-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => {
      if (routeState.transaction) return routeState.transaction;
      if (!routeState.testRunStarted) return actual.getDb();
      throw new Error("a team read reached the database outside a test");
    },
  };
});

vi.mock("@/server/auth/session", () => {
  const stagedSession = () => {
    if (!routeState.actorUserId) {
      throw new Error("a team route ran with no session staged");
    }
    return { user: { id: routeState.actorUserId, role: "candidate" } };
  };
  return {
    requireSessionRole: async () => stagedSession(),
    requireAuthenticatedSession: async () => stagedSession(),
  };
});

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueTeamInvitationDispatch: vi.fn(async () => undefined),
  enqueueRegistrationConfirmed: vi.fn(async () => undefined),
  enqueueRegistrationCancelled: vi.fn(async () => undefined),
  enqueueTeamCaptainOfferReceived: vi.fn(async () => undefined),
  enqueueCompetitionSearchSync: vi.fn(async () => undefined),
}));

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  isR2Available: () => true,
  listObjects: async () => [],
  deleteObject: async () => undefined,
}));

import { GET as competitionTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/route";
import {
  DELETE as cancelRegistrationRoute,
  POST as registerTeamRoute,
} from "@/app/api/v1/competitions/[competitionId]/teams/[teamId]/registrations/route";
import { POST as offerRoute } from "@/app/api/v1/teams/[teamId]/captain-offers/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { GET as teamRoute } from "@/app/api/v1/teams/[teamId]/route";
import {
  loadRegistrationCardsState,
  RegistrationSections,
} from "@/app/competitions/[institutionSlug]/[slug]/registration/registration-cards";
import { CompetitionTeamSection } from "@/app/competitions/[institutionSlug]/[slug]/registration/team-section";
import { getPublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import { claimPendingInvitationsForUser } from "@/server/invitations/claim-service";

const MARKER = "teamview";
const DELETED_LABEL = "Akun ini sudah dihapus.";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Body = Record<string, unknown>;
type Answer = { status: number; body: Body };

const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
});

afterAll(async () => {
  await client?.end();
});

const actAs = (tx: Tx, userId: string): void => {
  routeState.transaction = tx as unknown as Database;
  routeState.actorUserId = userId;
};

const readAnswer = async (response: Response): Promise<Answer> => {
  const body = (await response.json()) as Body;
  return { status: response.status, body };
};

const jsonRequest = (method: string, path: string, userId: string, payload?: Body): Request =>
  new Request(`https://lombakita.test${path}`, {
    method,
    headers: { "content-type": "application/json", "X-Expected-User-Id": userId },
    body: payload ? JSON.stringify(payload) : undefined,
  });

type World = {
  captain: SeededPerson;
  member: SeededPerson;
  deleted: SeededPerson;
  usernameInvitee: SeededPerson;
  lateInvitee: SeededPerson;
  typedAddress: string;
  institutionSlug: string;
  competitionSlug: string;
  competitionId: string;
  categoryId: string;
  teamId: string;
  inviteAnswer: Answer;
};

// A forming team of a captain, a member and a deleted account, with three open invitations: one to
// an account by its username, one to an address with no account, and one to an address whose account
// was made after it.
const seedViewedTeam = async (tx: Tx): Promise<World> => {
  const competition = await seedTeamCompetition(tx, MARKER, { minTeamSize: 2, maxTeamSize: 8 });
  const captain = await seedPerson(tx, MARKER, { displayName: "Kapten Uji" });
  const member = await seedPerson(tx, MARKER);
  const deleted = await seedPerson(tx, MARKER, { displayName: "Akan Dihapus" });
  const usernameInvitee = await seedPerson(tx, MARKER);
  const teamId = await seedTeam(tx, competition, captain, [member, deleted]);

  const typedAddress = `${MARKER}-belum-${teamId}@example.test`;
  const lateAddress = `${MARKER}-nanti-${teamId}@example.test`;
  const invite = async (invitedIdentifier: string): Promise<Answer> => {
    actAs(tx, captain.id);
    const path = `/api/v1/teams/${teamId}/invitations`;
    const request = jsonRequest("POST", path, captain.id, { invitedIdentifier });
    const response = await inviteRoute(request, { params: Promise.resolve({ teamId }) });
    return readAnswer(response);
  };
  const inviteAnswer = await invite(usernameInvitee.username);
  await invite(typedAddress);
  await invite(lateAddress);
  const lateInvitee = await seedPerson(tx, MARKER, {
    email: lateAddress,
    createdAt: new Date(Date.now() + 60_000),
  });
  await claimPendingInvitationsForUser(lateInvitee.id, lateAddress, tx);
  await deleteAccount(tx, MARKER, deleted);

  return {
    captain,
    member,
    deleted,
    usernameInvitee,
    lateInvitee,
    typedAddress,
    institutionSlug: competition.institutionSlug,
    competitionSlug: competition.competitionSlug,
    competitionId: competition.competitionId,
    categoryId: competition.categoryId,
    teamId,
    inviteAnswer,
  };
};

const readTeam = async (tx: Tx, world: World, viewerId: string): Promise<Answer> => {
  actAs(tx, viewerId);
  const request = new Request(`https://lombakita.test/api/v1/teams/${world.teamId}`);
  const response = await teamRoute(request, {
    params: Promise.resolve({ teamId: world.teamId }),
  });
  return readAnswer(response);
};

const readCompetitionTeam = async (tx: Tx, world: World, viewerId: string): Promise<Answer> => {
  actAs(tx, viewerId);
  const address = `https://lombakita.test/api/v1/competitions/${world.competitionId}/teams`;
  const request = new Request(`${address}?categoryId=${world.categoryId}`);
  const response = await competitionTeamRoute(request, {
    params: Promise.resolve({ competitionId: world.competitionId }),
  });
  return readAnswer(response);
};

const offerToMember = async (tx: Tx, world: World): Promise<Answer> => {
  const membershipId = await membershipIdOf(tx, world.teamId, world.member.id);
  actAs(tx, world.captain.id);
  const path = `/api/v1/teams/${world.teamId}/captain-offers`;
  const request = jsonRequest("POST", path, world.captain.id, { membershipId });
  const response = await offerRoute(request, {
    params: Promise.resolve({ teamId: world.teamId }),
  });
  return readAnswer(response);
};

const changeRegistration = async (
  tx: Tx,
  world: World,
  method: "POST" | "DELETE",
): Promise<Answer> => {
  actAs(tx, world.captain.id);
  const path = `/api/v1/competitions/${world.competitionId}/teams/${world.teamId}/registrations`;
  const payload = method === "DELETE" ? { cancellationReason: "Jadwal tim bentrok" } : undefined;
  const request = jsonRequest(method, path, world.captain.id, payload);
  const route = method === "POST" ? registerTeamRoute : cancelRegistrationRoute;
  const response = await route(request, {
    params: Promise.resolve({ competitionId: world.competitionId, teamId: world.teamId }),
  });
  return readAnswer(response);
};

const elementOfType = (node: ReactNode, type: unknown): ReactElement | null => {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = elementOfType(child, type);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  if (node.type === type) return node;
  const { children } = node.props as { children?: ReactNode };
  return elementOfType(children, type);
};

// The props the two pages hand the team card, through the loader and the sections they use.
const readPageProps = async (tx: Tx, world: World, viewerId: string): Promise<Body> => {
  actAs(tx, viewerId);
  const competition = await getPublicCompetitionDetail(
    world.institutionSlug,
    world.competitionSlug,
  );
  const state = await loadRegistrationCardsState({
    competition: competition!,
    cabang: competition!.cabang[0]!,
    institutionSlug: world.institutionSlug,
    userId: viewerId,
    now: new Date(),
  });
  const section = elementOfType(RegistrationSections({ state }), CompetitionTeamSection);
  return section!.props as Body;
};

const keysOf = (value: unknown): string[] => Object.keys(value as Body).sort();

const TEAM_ANSWER_KEYS = ["pendingInvitations", "roster", "team"];
const TEAM_KEYS = [
  "categoryId",
  "competitionId",
  "createdAt",
  "id",
  "name",
  "status",
  "updatedAt",
  "viewerIsCaptain",
];
const MEMBER_KEYS = ["accountDeleted", "isViewer", "membershipId", "name", "role"];
const CAPTAIN_INVITATION_KEYS = ["expiresAt", "id", "invitee"];
const MEMBER_INVITATION_KEYS = ["expiresAt", "id"];

type InvitationSeen = { invitee?: string };

const expectedRoster = async (tx: Tx, world: World, viewerId: string) => {
  const rows = [
    { person: world.captain, role: "captain", name: "Kapten Uji", accountDeleted: false },
    { person: world.member, role: "member", name: world.member.username, accountDeleted: false },
    { person: world.deleted, role: "member", name: DELETED_LABEL, accountDeleted: true },
  ];
  const roster = [];
  for (const { person, role, name, accountDeleted } of rows) {
    const membershipId = await membershipIdOf(tx, world.teamId, person.id);
    const isViewer = person.id === viewerId;
    roster.push({ membershipId, role, name, isViewer, accountDeleted });
  }
  return roster;
};

const expectTeamShape = async (
  tx: Tx,
  world: World,
  team: Body,
  viewerId: string,
): Promise<void> => {
  const viewerIsCaptain = viewerId === world.captain.id;
  expect(keysOf(team)).toEqual(TEAM_ANSWER_KEYS);
  expect(keysOf(team.team)).toEqual(TEAM_KEYS);
  expect(team.team).toMatchObject({ viewerIsCaptain, status: "forming" });

  const roster = team.roster as Body[];
  expect(roster.map(keysOf)).toEqual([MEMBER_KEYS, MEMBER_KEYS, MEMBER_KEYS]);
  const expected = await expectedRoster(tx, world, viewerId);
  expect(roster).toEqual(expect.arrayContaining(expected));

  const invitations = team.pendingInvitations as InvitationSeen[];
  const invitationKeys = viewerIsCaptain ? CAPTAIN_INVITATION_KEYS : MEMBER_INVITATION_KEYS;
  expect(invitations.map(keysOf)).toEqual([invitationKeys, invitationKeys, invitationKeys]);
};

describe.skipIf(skipWithoutDatabase)("what a viewer of a team is given (real database)", () => {
  it("gives the captain the team, the members and the invitations, field by field", async () => {
    await inRollback(async (tx) => {
      const world = await seedViewedTeam(tx);

      const answer = await readTeam(tx, world, world.captain.id);

      expect(answer.status).toBe(200);
      await expectTeamShape(tx, world, answer.body, world.captain.id);
    });
  }, 60_000);

  it("gives a member no word of whom an invitation is for", async () => {
    await inRollback(async (tx) => {
      const world = await seedViewedTeam(tx);

      const answer = await readTeam(tx, world, world.member.id);

      expect(answer.status).toBe(200);
      await expectTeamShape(tx, world, answer.body, world.member.id);
    });
  }, 60_000);

  it("names to the captain a username for an older account and the address otherwise", async () => {
    await inRollback(async (tx) => {
      const world = await seedViewedTeam(tx);

      const answer = await readTeam(tx, world, world.captain.id);

      const invitations = answer.body.pendingInvitations as InvitationSeen[];
      const invitees = invitations.map((invitation) => invitation.invitee).sort();
      const expected = [
        world.usernameInvitee.username,
        world.typedAddress,
        world.lateInvitee.email,
      ].sort();
      expect(invitees).toEqual(expected);
    });
  }, 60_000);

  it("answers the team of a competition in the same shape, to each viewer", async () => {
    await inRollback(async (tx) => {
      const world = await seedViewedTeam(tx);

      for (const viewerId of [world.captain.id, world.member.id]) {
        const answer = await readCompetitionTeam(tx, world, viewerId);

        expect(answer.status).toBe(200);
        expect(keysOf(answer.body)).toEqual(["team"]);
        await expectTeamShape(tx, world, answer.body.team as Body, viewerId);
      }
    });
  }, 60_000);

  it("answers an invite request with what the captain typed", async () => {
    await inRollback(async (tx) => {
      const world = await seedViewedTeam(tx);

      const { status, body } = world.inviteAnswer;

      expect(status).toBe(201);
      expect(keysOf(body)).toEqual(["invitation"]);
      expect(keysOf(body.invitation)).toEqual(CAPTAIN_INVITATION_KEYS);
      expect(body.invitation).toMatchObject({ invitee: world.usernameInvitee.username });
    });
  }, 60_000);

  it("answers a captain offer with the offer id alone", async () => {
    await inRollback(async (tx) => {
      const world = await seedViewedTeam(tx);

      const answer = await offerToMember(tx, world);

      expect(answer.status).toBe(201);
      expect(keysOf(answer.body)).toEqual(["offerId"]);
    });
  }, 60_000);

  it("answers a team registration and its cancellation with a count and no account", async () => {
    await inRollback(async (tx) => {
      const world = await seedViewedTeam(tx);

      const registered = await changeRegistration(tx, world, "POST");
      const cancelled = await changeRegistration(tx, world, "DELETE");

      expect(registered.status).toBe(201);
      expect(keysOf(registered.body)).toEqual(["registration"]);
      expect(registered.body.registration).toEqual({
        teamId: world.teamId,
        status: "submitted",
        registrationCount: 2,
      });
      expect(cancelled.status).toBe(200);
      expect(keysOf(cancelled.body)).toEqual(["registration"]);
      expect(cancelled.body.registration).toEqual({
        teamId: world.teamId,
        status: "forming",
        registrationCount: 2,
      });
    });
  }, 60_000);

  it("hands the page of the captain and of a member only the mapped team", async () => {
    await inRollback(async (tx) => {
      const world = await seedViewedTeam(tx);
      await offerToMember(tx, world);

      for (const viewerId of [world.captain.id, world.member.id]) {
        const viewerIsCaptain = viewerId === world.captain.id;

        const props = await readPageProps(tx, world, viewerId);

        expect(keysOf(props.initialTeam)).toEqual(["id", "name", "status", "viewerIsCaptain"]);
        expect(props.initialTeam).toMatchObject({ viewerIsCaptain });
        const members = props.initialMembers as Body[];
        expect(members.map(keysOf)).toEqual([MEMBER_KEYS, MEMBER_KEYS, MEMBER_KEYS]);
        const expected = await expectedRoster(tx, world, viewerId);
        expect(members).toEqual(expect.arrayContaining(expected));
        const invitations = props.initialPendingInvitations as Body[];
        const invitationKeys = viewerIsCaptain ? CAPTAIN_INVITATION_KEYS : MEMBER_INVITATION_KEYS;
        expect(invitations.map(keysOf)).toEqual([invitationKeys, invitationKeys, invitationKeys]);
        if (viewerIsCaptain) {
          expect(keysOf(props.captainOffer)).toEqual(["id", "toName"]);
          expect(props.captainOffer).toMatchObject({ toName: world.member.username });
        } else {
          expect(props.captainOffer).toBeNull();
        }
      }
    });
  }, 60_000);

  // The address the captain typed for an account made later is theirs to read, so that one account
  // address is left out of what is searched for.
  it("holds no account address, account id or token hash in any answer", async () => {
    await inRollback(async (tx) => {
      const world = await seedViewedTeam(tx);
      const hashes = await tx
        .select({ tokenHash: teamInvitations.tokenHash })
        .from(teamInvitations)
        .where(eq(teamInvitations.teamId, world.teamId));
      const people = [world.captain, world.member, world.deleted, world.usernameInvitee];
      const planted = [
        ...people.map((person) => person.email),
        ...people.map((person) => person.id),
        world.lateInvitee.id,
        `deleted+${world.deleted.id}@`,
        ...hashes.map((row) => row.tokenHash),
      ];

      const answers: Record<string, unknown> = { invite: world.inviteAnswer.body };
      answers.offer = (await offerToMember(tx, world)).body;
      for (const [viewer, viewerId] of [
        ["captain", world.captain.id],
        ["member", world.member.id],
      ] as const) {
        answers[`team of the ${viewer}`] = (await readTeam(tx, world, viewerId)).body;
        const competitionTeam = await readCompetitionTeam(tx, world, viewerId);
        answers[`competition team of the ${viewer}`] = competitionTeam.body;
        // The page is given the viewer's own id for the session guard of each request.
        const { expectedUserId, ...shown } = await readPageProps(tx, world, viewerId);
        expect(expectedUserId).toBe(viewerId);
        answers[`page of the ${viewer}`] = shown;
      }
      answers.registration = (await changeRegistration(tx, world, "POST")).body;
      answers.cancellation = (await changeRegistration(tx, world, "DELETE")).body;

      expect(hashes).toHaveLength(3);
      for (const [answer, body] of Object.entries(answers)) {
        const text = JSON.stringify(body);
        const leaked = planted.filter((value) => text.includes(value));
        expect(leaked, answer).toEqual([]);
      }
    });
  }, 60_000);
});
