// @vitest-environment node

// Who may give, change or remove the owner role, against real rows in a rolled-back transaction.
// Hosts come through the real sign-up and host step services, role changes, removals and
// invitations through their real routes, and accepts through the real accept service. A row is
// planted directly only where this file does not drive its writer, and each such helper says so.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const mocks = vi.hoisted(() => ({
  sentCodes: [] as Array<{ email: string; code: string }>,
  windowCounts: new Map<string, number>(),
  enqueueInvitation: vi.fn(async (_input: unknown) => ({})),
}));

// The routes read the pooled connection and the session cookie, and this process has neither. Both
// are staged per request and reset before each test.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
}));

const hostKeys = vi.hoisted(() => ({ one: Buffer.alloc(32, 11).toString("base64") }));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    serverEnv: {
      ...actual.serverEnv,
      authSecret: "test-registration-code-secret",
      hostIdentityHashKey: hostKeys.one,
    },
  };
});

vi.mock("@/server/auth/email-verification", () => ({
  sendRegistrationVerificationEmail: async (options: { email: string; code: string }) => {
    mocks.sentCodes.push({ email: options.email, code: options.code });
  },
}));

vi.mock("@/server/redis/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/redis/rate-limit")>();
  return {
    ...actual,
    checkFixedWindowLimitFailClosed: async (params: {
      key: string;
      limit: number;
      windowSeconds: number;
    }) => {
      const count = (mocks.windowCounts.get(params.key) ?? 0) + 1;
      mocks.windowCounts.set(params.key, count);
      if (count > params.limit) {
        return { decision: "throttled" as const, retryAfterSeconds: params.windowSeconds };
      }
      return { decision: "allowed" as const };
    },
  };
});

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return {
    ...actual,
    enqueueInstitutionInvitationDispatch: mocks.enqueueInvitation,
  };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) throw new Error("the route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  },
}));

import {
  registerUserWithCredentials,
  verifyEmailCodeAndSetPassword,
} from "@/server/auth/credentials-auth";
import { markRoleAsVerified } from "@/server/auth/role-verification";
import { createInstitutionWorkspaceForUser } from "@/server/institution-workspace/institution-service";
import { POST as invitationsRoute } from "@/app/api/v1/institutions/[institutionSlug]/invitations/route";
import { PATCH as memberRoleRoute } from "@/app/api/v1/institutions/[institutionSlug]/members/[membershipId]/role/route";
import { DELETE as memberRemovalRoute } from "@/app/api/v1/institutions/[institutionSlug]/members/[membershipId]/route";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import {
  acceptInstitutionInvitationForUser,
  createInstitutionInvitation,
  declineInstitutionInvitationForUser,
} from "@/server/institution-invitations/invitation-service";
import {
  buildInvitationExpiresAt,
  generateRawToken,
  hashToken,
} from "@/server/institution-invitations/invitation-core";
import { suspendUser } from "@/server/moderation/moderation-service";

const PASSWORD = "fresh-pass-3";

const CANDIDATE_DETAILS = {
  name: "Rina Pratama",
  signupRole: "candidate",
  fullName: "Rina Pratama",
  phoneNumber: "0812345678",
  occupation: "college_student",
  dateOfBirth: "2000-01-15",
};

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type MembershipRole = schema.InstitutionMembershipRole;

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

beforeEach(() => {
  mocks.sentCodes.length = 0;
  mocks.windowCounts.clear();
  mocks.enqueueInvitation.mockClear();
  routeState.transaction = null;
  routeState.actorUserId = null;
});

const latestCode = (): string => {
  const sent = mocks.sentCodes.at(-1);
  if (!sent) throw new Error("No code was sent");
  return sent.code;
};

type Host = { id: string; email: string };

// An address per host, so test files running at once never wait on one another's uncommitted row.
const signUpHost = async (tx: Database, label: string): Promise<Host> => {
  const email = `${label}.${randomUUID().slice(0, 8)}@acme.example`;
  await registerUserWithCredentials({ ...CANDIDATE_DETAILS, email, password: PASSWORD }, tx);
  await verifyEmailCodeAndSetPassword(
    { ...CANDIDATE_DETAILS, email, code: latestCode(), password: PASSWORD },
    tx,
  );
  const [row] = await tx
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, email));
  if (!row) throw new Error("No user row");
  await markRoleAsVerified(row.id, "recruiter", null, tx);
  return { id: row.id, email };
};

type Workspace = { institutionId: string; slug: string };

const createWorkspace = async (tx: Database, ownerId: string): Promise<Workspace> => {
  const workspace = await createInstitutionWorkspaceForUser(
    ownerId,
    { displayName: `Komunitas ${ownerId.slice(0, 8)}`, institutionType: "campus_organization" },
    tx,
  );
  return { institutionId: workspace.institutionId, slug: workspace.slug };
};

// Planted directly: a stand-in for joining through an invitation.
const plantMembership = async (
  tx: Database,
  institutionId: string,
  userId: string,
  membershipRole: MembershipRole,
): Promise<string> => {
  const [row] = await tx
    .insert(schema.institutionMemberships)
    .values({ institutionId, userId, membershipRole, status: "active" })
    .returning({ id: schema.institutionMemberships.id });
  if (!row) throw new Error("No membership row");
  return row.id;
};

const joinHost = async (
  tx: Database,
  workspace: Workspace,
  label: string,
  membershipRole: MembershipRole,
): Promise<Host & { membershipId: string }> => {
  const host = await signUpHost(tx, label);
  const membershipId = await plantMembership(tx, workspace.institutionId, host.id, membershipRole);
  return { ...host, membershipId };
};

// One owner, one staff member and a third verified host who is not yet inside the institution.
const staffedWorkspace = async (tx: Database) => {
  const owner = await signUpHost(tx, "sari.owner");
  const workspace = await createWorkspace(tx, owner.id);
  const staff = await joinHost(tx, workspace, "budi.staff", "institution_staff");
  const third = await signUpHost(tx, "rudi.third");
  return { owner, workspace, staff, third };
};

type ErrorBody = { error?: { code: string } };

const roleThroughRoute = async (
  tx: Database,
  actorUserId: string,
  workspace: Workspace,
  membershipId: string,
  role: MembershipRole,
): Promise<{ status: number; code: string | undefined }> => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
  const request = new Request(
    `http://localhost/api/v1/institutions/${workspace.slug}/members/${membershipId}/role`,
    {
      method: "PATCH",
      headers: { [SESSION_USER_HEADER]: actorUserId, "content-type": "application/json" },
      body: JSON.stringify({ role }),
    },
  );
  const response = await memberRoleRoute(request, {
    params: Promise.resolve({ institutionSlug: workspace.slug, membershipId }),
  });
  const body = (await response.json()) as ErrorBody;
  return { status: response.status, code: body.error?.code };
};

const removalThroughRoute = async (
  tx: Database,
  actorUserId: string,
  workspace: Workspace,
  membershipId: string,
): Promise<{ status: number; code: string | undefined }> => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
  const request = new Request(
    `http://localhost/api/v1/institutions/${workspace.slug}/members/${membershipId}`,
    { method: "DELETE", headers: { [SESSION_USER_HEADER]: actorUserId } },
  );
  const response = await memberRemovalRoute(request, {
    params: Promise.resolve({ institutionSlug: workspace.slug, membershipId }),
  });
  if (response.status === 204) return { status: response.status, code: undefined };
  const body = (await response.json()) as ErrorBody;
  return { status: response.status, code: body.error?.code };
};

const inviteThroughRoute = async (
  tx: Database,
  actorUserId: string,
  workspace: Workspace,
  invitedIdentifier: string,
  invitedRole: MembershipRole,
): Promise<{ status: number; code: string | undefined; invitationId: string | undefined }> => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
  const request = new Request(
    `http://localhost/api/v1/institutions/${workspace.slug}/invitations`,
    {
      method: "POST",
      headers: { [SESSION_USER_HEADER]: actorUserId, "content-type": "application/json" },
      body: JSON.stringify({ invitedIdentifier, invitedRole }),
    },
  );
  const response = await invitationsRoute(request, {
    params: Promise.resolve({ institutionSlug: workspace.slug }),
  });
  const body = (await response.json()) as ErrorBody & { invitation?: { id: string } };
  return { status: response.status, code: body.error?.code, invitationId: body.invitation?.id };
};

const storedMembershipOf = async (tx: Database, membershipId: string) => {
  const [row] = await tx
    .select({
      role: schema.institutionMemberships.membershipRole,
      status: schema.institutionMemberships.status,
    })
    .from(schema.institutionMemberships)
    .where(eq(schema.institutionMemberships.id, membershipId));
  if (!row) throw new Error("No membership row");
  return row;
};

const auditRowCount = async (
  tx: Database,
  workspace: Workspace,
  action: string,
): Promise<number> => {
  const rows = await tx
    .select({ id: schema.institutionAuditLogs.id })
    .from(schema.institutionAuditLogs)
    .where(
      and(
        eq(schema.institutionAuditLogs.institutionId, workspace.institutionId),
        eq(schema.institutionAuditLogs.action, action),
      ),
    );
  return rows.length;
};

const storedInvitationsOf = (tx: Database, workspace: Workspace) =>
  tx
    .select({
      role: schema.institutionInvitations.invitedRole,
      status: schema.institutionInvitations.status,
    })
    .from(schema.institutionInvitations)
    .where(eq(schema.institutionInvitations.institutionId, workspace.institutionId));

const membershipsOf = (tx: Database, workspace: Workspace, userId: string) =>
  tx
    .select({
      id: schema.institutionMemberships.id,
      role: schema.institutionMemberships.membershipRole,
      status: schema.institutionMemberships.status,
    })
    .from(schema.institutionMemberships)
    .where(
      and(
        eq(schema.institutionMemberships.institutionId, workspace.institutionId),
        eq(schema.institutionMemberships.userId, userId),
      ),
    );

const invitationStatusOf = async (tx: Database, invitationId: string) => {
  const [row] = await tx
    .select({ status: schema.institutionInvitations.status })
    .from(schema.institutionInvitations)
    .where(eq(schema.institutionInvitations.id, invitationId));
  if (!row) throw new Error("No invitation row");
  return row.status;
};

// Planted directly: a stored owner invitation whose sender the invitation route would refuse.
const plantOwnerInvitation = async (
  tx: Database,
  workspace: Workspace,
  inviterUserId: string,
  invitee: Host,
): Promise<string> => {
  const [row] = await tx
    .insert(schema.institutionInvitations)
    .values({
      institutionId: workspace.institutionId,
      invitedEmail: invitee.email,
      invitedRole: "institution_owner",
      tokenHash: hashToken(generateRawToken()),
      status: "pending",
      invitedByUserId: inviterUserId,
      targetUserId: invitee.id,
      expiresAt: buildInvitationExpiresAt(),
    })
    .returning({ id: schema.institutionInvitations.id });
  if (!row) throw new Error("No invitation row");
  return row.id;
};

const inviteThroughService = async (
  tx: Database,
  inviterUserId: string,
  workspace: Workspace,
  invitee: Host,
  invitedRole: MembershipRole,
): Promise<string> => {
  const invitation = await createInstitutionInvitation(
    inviterUserId,
    workspace.slug,
    { invitedIdentifier: invitee.email, invitedRole },
    tx,
  );
  return invitation.id;
};

const acceptAs = (tx: Database, invitationId: string, invitee: Host) =>
  acceptInstitutionInvitationForUser(invitationId, invitee.id, ["candidate", "recruiter"], tx);

const INVITER_REFUSAL = { code: "invitation_inviter_not_owner", httpStatus: 403 };

type SentOwnerInvitation = Awaited<ReturnType<typeof staffedWorkspace>> & { invitationId: string };

const stepDownThroughRoute = async (tx: Database, ownerId: string, workspace: Workspace) => {
  const [own] = await membershipsOf(tx, workspace, ownerId);
  return roleThroughRoute(tx, ownerId, workspace, own!.id, "institution_staff");
};

const stepSenderDown = async (tx: Database, sent: SentOwnerInvitation) => {
  const second = await joinHost(tx, sent.workspace, "dewi.owner", "institution_owner");
  const steppedDown = await stepDownThroughRoute(tx, sent.owner.id, sent.workspace);
  expect(steppedDown.status).toBe(200);
  return second;
};

const moveSenderToStaff = async (tx: Database, sent: SentOwnerInvitation): Promise<void> => {
  await stepSenderDown(tx, sent);
};

const removeSender = async (tx: Database, sent: SentOwnerInvitation): Promise<void> => {
  const second = await stepSenderDown(tx, sent);
  const [senderMembership] = await membershipsOf(tx, sent.workspace, sent.owner.id);
  const removed = await removalThroughRoute(tx, second.id, sent.workspace, senderMembership!.id);
  expect(removed.status).toBe(204);
};

const suspendSender = async (tx: Database, sent: SentOwnerInvitation): Promise<void> => {
  const operator = await signUpHost(tx, "operator");
  // Planted directly: a stand-in for the operator promotion.
  await tx
    .update(schema.users)
    .set({ role: "platform_ops" })
    .where(eq(schema.users.id, operator.id));
  await suspendUser(operator.id, sent.owner.id, "Peninjauan akun", tx);
};

// Planted directly: what deleting the sender's user row leaves on the invitation.
const clearStoredSender = async (tx: Database, sent: SentOwnerInvitation): Promise<void> => {
  await tx
    .update(schema.institutionInvitations)
    .set({ invitedByUserId: null })
    .where(eq(schema.institutionInvitations.id, sent.invitationId));
};

describe.skipIf(skipWithoutDatabase)("the owner role is given and taken by owners only", () => {
  it("refuses a staff member who raises a member to owner", async () => {
    await inRollback(async (tx) => {
      const { workspace, staff, third } = await staffedWorkspace(tx);
      const membershipId = await plantMembership(
        tx,
        workspace.institutionId,
        third.id,
        "institution_member",
      );

      const result = await roleThroughRoute(
        tx,
        staff.id,
        workspace,
        membershipId,
        "institution_owner",
      );

      expect(result.status).toBe(403);
      expect(result.code).toBe("member_owner_action_forbidden");
      expect(await storedMembershipOf(tx, membershipId)).toEqual({
        role: "institution_member",
        status: "active",
      });
      expect(await auditRowCount(tx, workspace, "member.role_changed")).toBe(0);
    });
  });

  it.each(["institution_staff", "institution_member"] as const)(
    "refuses a staff member who moves one of two owners to %s",
    async (newRole) => {
      await inRollback(async (tx) => {
        const { workspace, staff } = await staffedWorkspace(tx);
        const second = await joinHost(tx, workspace, "dewi.owner", "institution_owner");

        const result = await roleThroughRoute(
          tx,
          staff.id,
          workspace,
          second.membershipId,
          newRole,
        );

        expect(result.status).toBe(403);
        expect(result.code).toBe("member_owner_protected");
        expect(await storedMembershipOf(tx, second.membershipId)).toEqual({
          role: "institution_owner",
          status: "active",
        });
        expect(await auditRowCount(tx, workspace, "member.role_changed")).toBe(0);
      });
    },
  );

  it("refuses a staff member who removes one of two owners", async () => {
    await inRollback(async (tx) => {
      const { workspace, staff } = await staffedWorkspace(tx);
      const second = await joinHost(tx, workspace, "dewi.owner", "institution_owner");

      const result = await removalThroughRoute(tx, staff.id, workspace, second.membershipId);

      expect(result.status).toBe(403);
      expect(result.code).toBe("member_owner_protected");
      expect(await storedMembershipOf(tx, second.membershipId)).toEqual({
        role: "institution_owner",
        status: "active",
      });
      expect(await auditRowCount(tx, workspace, "member.removed")).toBe(0);
    });
  });

  it("refuses a staff member who invites an owner, with no invitation row and no email job", async () => {
    await inRollback(async (tx) => {
      const { workspace, staff, third } = await staffedWorkspace(tx);

      const result = await inviteThroughRoute(
        tx,
        staff.id,
        workspace,
        third.email,
        "institution_owner",
      );

      expect(result.status).toBe(403);
      expect(result.code).toBe("invitation_owner_role_forbidden");
      expect(await storedInvitationsOf(tx, workspace)).toEqual([]);
      expect(mocks.enqueueInvitation).not.toHaveBeenCalled();
    });
  });

  it("lets an owner raise a member to owner", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace } = await staffedWorkspace(tx);
      const member = await joinHost(tx, workspace, "tono.member", "institution_member");

      const raise = await roleThroughRoute(
        tx,
        owner.id,
        workspace,
        member.membershipId,
        "institution_owner",
      );

      expect(raise.status).toBe(200);
      expect(await storedMembershipOf(tx, member.membershipId)).toEqual({
        role: "institution_owner",
        status: "active",
      });
    });
  });

  it("lets an owner invite an owner", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace, third } = await staffedWorkspace(tx);

      const result = await inviteThroughRoute(
        tx,
        owner.id,
        workspace,
        third.email,
        "institution_owner",
      );

      expect(result.status).toBe(201);
      expect(await storedInvitationsOf(tx, workspace)).toEqual([
        { role: "institution_owner", status: "pending" },
      ]);
    });
  });

  it("lets a staff member move, raise, remove and invite below the owner role", async () => {
    await inRollback(async (tx) => {
      const { workspace, staff, third } = await staffedWorkspace(tx);
      const otherStaff = await joinHost(tx, workspace, "lina.staff", "institution_staff");
      const raised = await joinHost(tx, workspace, "tono.member", "institution_member");
      const removed = await joinHost(tx, workspace, "maya.member", "institution_member");

      const move = await roleThroughRoute(
        tx,
        staff.id,
        workspace,
        otherStaff.membershipId,
        "institution_member",
      );
      const raise = await roleThroughRoute(
        tx,
        staff.id,
        workspace,
        raised.membershipId,
        "institution_staff",
      );
      const removal = await removalThroughRoute(tx, staff.id, workspace, removed.membershipId);
      const invite = await inviteThroughRoute(
        tx,
        staff.id,
        workspace,
        third.email,
        "institution_staff",
      );

      expect(move.status).toBe(200);
      expect(raise.status).toBe(200);
      expect(removal.status).toBe(204);
      expect(invite.status).toBe(201);
      expect(await storedMembershipOf(tx, otherStaff.membershipId)).toEqual({
        role: "institution_member",
        status: "active",
      });
      expect(await storedMembershipOf(tx, raised.membershipId)).toEqual({
        role: "institution_staff",
        status: "active",
      });
      expect(await storedMembershipOf(tx, removed.membershipId)).toEqual({
        role: "institution_member",
        status: "revoked",
      });
      expect(await storedInvitationsOf(tx, workspace)).toEqual([
        { role: "institution_staff", status: "pending" },
      ]);
    });
  });

  it("refuses a staff member who is an owner of another institution", async () => {
    await inRollback(async (tx) => {
      const { workspace, staff, third } = await staffedWorkspace(tx);
      await createWorkspace(tx, staff.id);
      const membershipId = await plantMembership(
        tx,
        workspace.institutionId,
        third.id,
        "institution_member",
      );

      const result = await roleThroughRoute(
        tx,
        staff.id,
        workspace,
        membershipId,
        "institution_owner",
      );

      expect(result.status).toBe(403);
      expect(result.code).toBe("member_owner_action_forbidden");
      expect(await storedMembershipOf(tx, membershipId)).toEqual({
        role: "institution_member",
        status: "active",
      });
    });
  });

  it("refuses an owner invitation whose sender is staff", async () => {
    await inRollback(async (tx) => {
      const { workspace, staff, third } = await staffedWorkspace(tx);
      const invitationId = await plantOwnerInvitation(tx, workspace, staff.id, third);

      await expect(acceptAs(tx, invitationId, third)).rejects.toMatchObject(INVITER_REFUSAL);

      expect(await invitationStatusOf(tx, invitationId)).toBe("pending");
      expect(await membershipsOf(tx, workspace, third.id)).toEqual([]);
    });
  });

  it.each([
    ["stepped down to staff", moveSenderToStaff],
    ["stepped down and was removed by a second owner", removeSender],
    ["was suspended", suspendSender],
    ["is no longer stored", clearStoredSender],
  ])("refuses an owner invitation whose sender %s", async (_case, changeSender) => {
    await inRollback(async (tx) => {
      const seeded = await staffedWorkspace(tx);
      const { owner, workspace, third } = seeded;
      const invited = await inviteThroughRoute(
        tx,
        owner.id,
        workspace,
        third.email,
        "institution_owner",
      );
      expect(invited.status).toBe(201);
      const invitationId = invited.invitationId!;
      await changeSender(tx, { ...seeded, invitationId });

      await expect(acceptAs(tx, invitationId, third)).rejects.toMatchObject(INVITER_REFUSAL);

      expect(await invitationStatusOf(tx, invitationId)).toBe("pending");
      expect(await membershipsOf(tx, workspace, third.id)).toEqual([]);
    });
  });

  it("accepts an owner invitation of an owner, and a staff invitation sent by staff", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace, staff, third } = await staffedWorkspace(tx);
      const fourth = await signUpHost(tx, "nina.fourth");
      const ownerInvitationId = await inviteThroughService(
        tx,
        owner.id,
        workspace,
        third,
        "institution_owner",
      );
      const staffInvitationId = await inviteThroughService(
        tx,
        staff.id,
        workspace,
        fourth,
        "institution_staff",
      );

      await acceptAs(tx, ownerInvitationId, third);
      await acceptAs(tx, staffInvitationId, fourth);

      expect(await membershipsOf(tx, workspace, third.id)).toMatchObject([
        { role: "institution_owner", status: "active" },
      ]);
      expect(await invitationStatusOf(tx, ownerInvitationId)).toBe("accepted");
      expect(await membershipsOf(tx, workspace, fourth.id)).toMatchObject([
        { role: "institution_staff", status: "active" },
      ]);
      expect(await invitationStatusOf(tx, staffInvitationId)).toBe("accepted");
    });
  });

  it("accepts an owner's new invitation after the invitee declines a refused one", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace, staff, third } = await staffedWorkspace(tx);
      const refusedId = await plantOwnerInvitation(tx, workspace, staff.id, third);
      await expect(acceptAs(tx, refusedId, third)).rejects.toMatchObject(INVITER_REFUSAL);

      await declineInstitutionInvitationForUser(refusedId, third.id, tx);
      const invitationId = await inviteThroughService(
        tx,
        owner.id,
        workspace,
        third,
        "institution_owner",
      );
      await acceptAs(tx, invitationId, third);

      expect(await invitationStatusOf(tx, refusedId)).toBe("declined");
      expect(await invitationStatusOf(tx, invitationId)).toBe("accepted");
      expect(await membershipsOf(tx, workspace, third.id)).toMatchObject([
        { role: "institution_owner", status: "active" },
      ]);
    });
  });
});

const twoOwnerWorkspace = async (tx: Database) => {
  const owner = await signUpHost(tx, "sari.owner");
  const workspace = await createWorkspace(tx, owner.id);
  const [own] = await membershipsOf(tx, workspace, owner.id);
  const second = await joinHost(tx, workspace, "dewi.owner", "institution_owner");
  return { owner: { ...owner, membershipId: own!.id }, workspace, second };
};

type TwoOwners = Awaited<ReturnType<typeof twoOwnerWorkspace>>;

const leaveOneOwner = async (tx: Database, { workspace, second }: TwoOwners) => {
  await tx
    .delete(schema.institutionMemberships)
    .where(
      and(
        eq(schema.institutionMemberships.institutionId, workspace.institutionId),
        eq(schema.institutionMemberships.userId, second.id),
      ),
    );
};

const suspendSecondOwner = async (tx: Database, { second }: TwoOwners) => {
  const operator = await signUpHost(tx, "operator");
  // Planted directly: a stand-in for the operator promotion.
  await tx
    .update(schema.users)
    .set({ role: "platform_ops" })
    .where(eq(schema.users.id, operator.id));
  await suspendUser(operator.id, second.id, "Peninjauan akun", tx);
};

// Planted directly: a stand-in for an account that was deactivated and kept its membership.
const deactivateSecondOwner = async (tx: Database, { second }: TwoOwners) => {
  await tx
    .update(schema.users)
    .set({ status: "deactivated" })
    .where(eq(schema.users.id, second.id));
};

// Planted directly: a stand-in for a revoked owner membership.
const revokeSecondOwner = async (tx: Database, { second }: TwoOwners) => {
  await tx
    .update(schema.institutionMemberships)
    .set({ status: "revoked" })
    .where(eq(schema.institutionMemberships.id, second.membershipId));
};

const STILL_OWNER = { role: "institution_owner", status: "active" };
const NOW_STAFF = { role: "institution_staff", status: "active" };

describe.skipIf(skipWithoutDatabase)("an owner is changed by that owner alone", () => {
  it.each(["institution_owner", "institution_staff", "institution_member"] as const)(
    "refuses an owner who moves another owner to %s",
    async (newRole) => {
      await inRollback(async (tx) => {
        const { owner, workspace, second } = await twoOwnerWorkspace(tx);

        const result = await roleThroughRoute(
          tx,
          owner.id,
          workspace,
          second.membershipId,
          newRole,
        );

        expect(result).toEqual({ status: 403, code: "member_owner_protected" });
        expect(await storedMembershipOf(tx, second.membershipId)).toEqual(STILL_OWNER);
        expect(await auditRowCount(tx, workspace, "member.role_changed")).toBe(0);
      });
    },
  );

  it("refuses an owner who removes another owner", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace, second } = await twoOwnerWorkspace(tx);

      const result = await removalThroughRoute(tx, owner.id, workspace, second.membershipId);

      expect(result).toEqual({ status: 403, code: "member_owner_protected" });
      expect(await storedMembershipOf(tx, second.membershipId)).toEqual(STILL_OWNER);
      expect(await auditRowCount(tx, workspace, "member.removed")).toBe(0);
    });
  });

  it("lets an owner step down to staff and records the change", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace } = await twoOwnerWorkspace(tx);

      const result = await stepDownThroughRoute(tx, owner.id, workspace);

      expect(result.status).toBe(200);
      expect(await storedMembershipOf(tx, owner.membershipId)).toEqual(NOW_STAFF);
      expect(await auditRowCount(tx, workspace, "member.role_changed")).toBe(1);
    });
  });

  it("lets the remaining owner change and then remove a person who stepped down", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace, second } = await twoOwnerWorkspace(tx);
      await stepDownThroughRoute(tx, owner.id, workspace);

      const moved = await roleThroughRoute(
        tx,
        second.id,
        workspace,
        owner.membershipId,
        "institution_member",
      );
      const removed = await removalThroughRoute(tx, second.id, workspace, owner.membershipId);

      expect(moved.status).toBe(200);
      expect(removed.status).toBe(204);
      expect(await storedMembershipOf(tx, owner.membershipId)).toEqual({
        role: "institution_member",
        status: "revoked",
      });
    });
  });

  it.each(["institution_owner", "institution_member"] as const)(
    "refuses an owner who moves the own role to %s",
    async (newRole) => {
      await inRollback(async (tx) => {
        const { owner, workspace } = await twoOwnerWorkspace(tx);

        const result = await roleThroughRoute(tx, owner.id, workspace, owner.membershipId, newRole);

        expect(result).toEqual({ status: 403, code: "member_self_action" });
        expect(await storedMembershipOf(tx, owner.membershipId)).toEqual(STILL_OWNER);
      });
    },
  );

  it("refuses an owner who removes the own membership", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace } = await twoOwnerWorkspace(tx);

      const result = await removalThroughRoute(tx, owner.id, workspace, owner.membershipId);

      expect(result).toEqual({ status: 403, code: "member_self_action" });
      expect(await storedMembershipOf(tx, owner.membershipId)).toEqual(STILL_OWNER);
    });
  });

  it("refuses a staff member who sets the own role to staff", async () => {
    await inRollback(async (tx) => {
      const { workspace, staff } = await staffedWorkspace(tx);

      const result = await roleThroughRoute(
        tx,
        staff.id,
        workspace,
        staff.membershipId,
        "institution_staff",
      );

      expect(result).toEqual({ status: 403, code: "member_self_action" });
    });
  });

  it.each([
    ["is the only owner", leaveOneOwner],
    ["shares the role with a suspended account alone", suspendSecondOwner],
    ["shares the role with a deactivated account alone", deactivateSecondOwner],
    ["shares the role with a revoked membership alone", revokeSecondOwner],
  ])("refuses to let an owner step down who %s", async (_case, takeTheOtherOwner) => {
    await inRollback(async (tx) => {
      const seeded = await twoOwnerWorkspace(tx);
      const { owner, workspace } = seeded;
      await takeTheOtherOwner(tx, seeded);

      const result = await stepDownThroughRoute(tx, owner.id, workspace);

      expect(result).toEqual({ status: 409, code: "member_last_acting_owner" });
      expect(await storedMembershipOf(tx, owner.membershipId)).toEqual(STILL_OWNER);
      expect(await auditRowCount(tx, workspace, "member.role_changed")).toBe(0);
    });
  });

  it("lets an owner whose host trust staff removed step down", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace } = await twoOwnerWorkspace(tx);
      // Planted directly: a stand-in for the staff removal of host trust.
      await tx
        .update(schema.users)
        .set({ hostTrustRemovedAt: new Date() })
        .where(eq(schema.users.id, owner.id));

      const result = await stepDownThroughRoute(tx, owner.id, workspace);

      expect(result.status).toBe(200);
      expect(await storedMembershipOf(tx, owner.membershipId)).toEqual(NOW_STAFF);
    });
  });

  it("lets an owner without a recruiter verification step down", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace } = await twoOwnerWorkspace(tx);
      // Planted directly: an owner membership on an account that holds no verification.
      await tx
        .update(schema.users)
        .set({ recruiterVerifiedAt: null })
        .where(eq(schema.users.id, owner.id));

      const result = await stepDownThroughRoute(tx, owner.id, workspace);

      expect(result.status).toBe(200);
      expect(await storedMembershipOf(tx, owner.membershipId)).toEqual(NOW_STAFF);
    });
  });
});
