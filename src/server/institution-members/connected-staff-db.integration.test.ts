// @vitest-environment node
//
// Who the list of an institution's members names a connected app for, against real rows. Every
// connection comes from allowConnectedApp and the code exchange. Every test runs in a transaction
// that is rolled back.

import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import type { InstitutionMembershipRole } from "@/server/db/schema";
import { skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  scheduled: [] as Array<() => unknown>,
}));

const appListState = vi.hoisted(() => ({ failure: null as Error | null }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/connected-apps/connected-app-list-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/connected-apps/connected-app-list-service")>();
  const listAppsReadingCompetitions: typeof actual.listAppsReadingCompetitions = async (
    ...args
  ) => {
    if (appListState.failure) throw appListState.failure;
    return actual.listAppsReadingCompetitions(...args);
  };
  return { ...actual, listAppsReadingCompetitions };
});

import { logger } from "@/lib/logger";
import { AccessError } from "@/server/auth/access-core";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import {
  allowConnectedApp,
  exchangeConnectedAppCode,
  findConnectedAppCode,
} from "@/server/connected-apps/connected-app-grant-service";
import { changeMemberRole, listActiveMembers } from "@/server/institution-members/member-service";
import {
  bindRouteState,
  closeFixtureDatabase,
  freshPart,
  inRollback,
  seedUser,
} from "@/server/testing/open-competition-fixtures";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

beforeEach(() => {
  appListState.failure = null;
  vi.spyOn(logger, "warn").mockImplementation(() => {});
});

const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

const connect = async (userId: string): Promise<void> => {
  const allowed = await allowConnectedApp({
    userId,
    client: CLIENT,
    scopes: ["competitions_view"],
    codeChallenge: CHALLENGE,
    sessionSignedInAt: new Date(),
  });
  if (allowed.status !== "allowed") throw new Error("The account was not allowed");
  const found = await findConnectedAppCode(allowed.code);
  const exchanged = await exchangeConnectedAppCode(found!, {
    clientId: CLIENT.clientId,
    redirectUri: CLIENT.redirectUri,
    codeVerifier: VERIFIER,
  });
  if (exchanged.status !== "issued") throw new Error("No tokens were issued");
};

const seedInstitution = async (tx: Database) => {
  const slug = `connected-inst-${freshPart()}`;
  const [row] = await tx
    .insert(schema.institutions)
    .values({ slug, displayName: "Penyelenggara", institutionType: "company" })
    .returning({ id: schema.institutions.id });
  return { id: row!.id, slug };
};

const addMember = async (
  tx: Database,
  institutionId: string,
  userId: string,
  membershipRole: InstitutionMembershipRole,
): Promise<void> => {
  await tx
    .insert(schema.institutionMemberships)
    .values({ institutionId, userId, membershipRole, status: "active" });
};

// An institution with two owners, a staff member and a plain member, and another institution where
// the plain member is staff. Everyone has connected an app that may see competitions.
const seedTeam = async (tx: Database) => {
  const here = await seedInstitution(tx);
  const elsewhere = await seedInstitution(tx);
  const owner = await seedUser(tx, "owner", "recruiter");
  const otherOwner = await seedUser(tx, "owner_two", "recruiter");
  const staff = await seedUser(tx, "staff_here", "recruiter");
  const plain = await seedUser(tx, "plain", "recruiter");
  const elsewhereOwner = await seedUser(tx, "owner_elsewhere", "recruiter");
  await addMember(tx, here.id, owner, "institution_owner");
  await addMember(tx, here.id, otherOwner, "institution_owner");
  await addMember(tx, here.id, staff, "institution_staff");
  await addMember(tx, here.id, plain, "institution_member");
  await addMember(tx, elsewhere.id, plain, "institution_staff");
  await addMember(tx, elsewhere.id, elsewhereOwner, "institution_owner");
  for (const userId of [owner, otherOwner, staff, plain, elsewhereOwner]) await connect(userId);
  return { here, owner, otherOwner, staff, plain, elsewhereOwner };
};

const rowOf = async (callerId: string, slug: string, userId: string) => {
  const members = await listActiveMembers(callerId, slug);
  const row = members.find((member) => member.userId === userId);
  if (!row) throw new Error("The person is not in the list");
  return row;
};

describe.skipIf(skipWithoutDatabase)("the connected apps in the list of members", () => {
  it("names the app of a staff member, another owner and the owner who asks", async () => {
    await inRollback(async (tx) => {
      const { here, owner, otherOwner, staff } = await seedTeam(tx);

      for (const userId of [staff, otherOwner, owner]) {
        const row = await rowOf(owner, here.slug, userId);
        expect(row.connectedApps).toEqual([CLIENT.name]);
      }
    });
  });

  it("names none for a plain member who is staff of another institution", async () => {
    await inRollback(async (tx) => {
      const { here, owner, plain } = await seedTeam(tx);

      const row = await rowOf(owner, here.slug, plain);

      expect(row).not.toHaveProperty("connectedApps");
    });
  });

  it("gives a staff caller the key on no row", async () => {
    await inRollback(async (tx) => {
      const { here, staff } = await seedTeam(tx);

      const members = await listActiveMembers(staff, here.slug);

      expect(members).toHaveLength(4);
      for (const member of members) expect(member).not.toHaveProperty("connectedApps");
    });
  });

  it("fails the list for an owner when the connected apps cannot be read", async () => {
    await inRollback(async (tx) => {
      const { here, owner } = await seedTeam(tx);
      appListState.failure = new Error("The connected apps cannot be read");

      await expect(listActiveMembers(owner, here.slug)).rejects.toBe(appListState.failure);
    });
  });

  it("still gives a staff caller the list when the connected apps cannot be read", async () => {
    await inRollback(async (tx) => {
      const { here, staff } = await seedTeam(tx);
      appListState.failure = new Error("The connected apps cannot be read");

      const members = await listActiveMembers(staff, here.slug);

      expect(members).toHaveLength(4);
    });
  });

  it.each(["elsewhereOwner", "plain"] as const)("refuses the caller %s", async (who) => {
    await inRollback(async (tx) => {
      const team = await seedTeam(tx);

      await expect(listActiveMembers(team[who], team.here.slug)).rejects.toBeInstanceOf(
        AccessError,
      );
    });
  });

  it("names no app after the staff member becomes a plain member", async () => {
    await inRollback(async (tx) => {
      const { here, owner, staff } = await seedTeam(tx);
      const before = await rowOf(owner, here.slug, staff);
      expect(before.connectedApps).toEqual([CLIENT.name]);
      const [membership] = await tx
        .select({ id: schema.institutionMemberships.id })
        .from(schema.institutionMemberships)
        .where(eq(schema.institutionMemberships.userId, staff));

      await changeMemberRole(owner, here.slug, membership!.id, "institution_member");

      const after = await rowOf(owner, here.slug, staff);
      expect(after).not.toHaveProperty("connectedApps");
    });
  });
});
