// @vitest-environment node
//
// The contact persons of a hosted competition, against a real Postgres, through the real routes: the
// contacts route's GET and PUT, and the staff route that removes one contact. The seams are the two
// the readiness suite uses (which database, and who is signed in) plus the edit notice queue call, so
// a test can see that a live competition's contact change sends no notice.
//
// Every test runs inside a transaction that is always rolled back.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionContacts,
  competitionRegistrations,
  competitions,
  institutionMemberships,
  institutions,
  notifications,
  pendingCabangEditNotices,
  platformOpsAuditLogs,
  recruiterVerificationSubmissions,
  users,
} from "@/server/db/schema";
import { serverEnv } from "@/config/env.server";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { hashHostIdentifier } from "@/server/host-trust/removed-host-identity";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";
import { NEW_INSTITUTION_DEFAULT_STATUS } from "@/server/institution-workspace/institution-service";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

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

// In `vi.hoisted` because the routes reach `auth.config.ts`, which calls `getDb()` while this file
// is still initialising (see competition-publish-readiness-db.integration.test.ts).
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "recruiter" as string,
  testRunStarted: false,
}));

const queueMocks = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(async () => ({})),
  enqueueCompetitionSearchSync: vi.fn(async () => ({})),
}));

const hostKeys = vi.hoisted(() => ({ one: Buffer.alloc(32, 11).toString("base64") }));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    serverEnv: { ...actual.serverEnv, hostIdentityHashKey: hostKeys.one },
  };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => {
      if (routeState.transaction) return routeState.transaction;
      if (!routeState.testRunStarted) return actual.getDb();
      throw new Error("a route read the database outside a test");
    },
  };
});

const stagedSession = (): AuthenticatedSession => {
  if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
  return {
    user: {
      id: routeState.actorUserId,
      role: routeState.actorRole,
      verifiedRoles: [],
      mfaStatus: "satisfied",
    },
  } as unknown as AuthenticatedSession;
};

vi.mock("@/server/auth/session", async (importOriginal) => {
  const access = await import("@/server/auth/access-core");
  return {
    ...(await importOriginal<typeof import("@/server/auth/session")>()),
    requireAuthenticatedSession: async () => stagedSession(),
    requireSessionRole: async (allowedRoles: readonly import("@/lib/access/roles").AppRole[]) =>
      access.assertSessionRole(stagedSession(), allowedRoles),
  };
});

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueCompetitionEdited: queueMocks.enqueueCompetitionEdited,
  enqueueCompetitionSearchSync: queueMocks.enqueueCompetitionSearchSync,
}));

import {
  GET as getContactsRoute,
  PUT as putContactsRoute,
} from "@/app/api/v1/competitions/[competitionId]/contacts/route";
import { POST as removeContactRoute } from "@/app/api/platform-ops/competitions/[competitionId]/contacts/[contactId]/remove/route";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  routeState.actorRole = "recruiter";
  queueMocks.enqueueCompetitionEdited.mockClear();
  queueMocks.enqueueCompetitionSearchSync.mockClear();
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}-${seq++}`;

const DAY = 24 * 60 * 60 * 1000;

const validTimeline = () => {
  const now = Date.now();
  return {
    registrationStartAt: new Date(now + 7 * DAY),
    registrationEndAt: new Date(now + 14 * DAY),
    eventStartAt: new Date(now + 30 * DAY),
    eventEndAt: new Date(now + 31 * DAY),
    resultAnnouncementAt: new Date(now + 40 * DAY),
  };
};

type SeededUser = { id: string; email: string };
type SeededInstitution = { id: string; slug: string };

const seedUser = async (
  tx: Tx,
  role: "recruiter" | "candidate" | "platform_ops" = "recruiter",
): Promise<SeededUser> => {
  const suffix = uniqueSuffix();
  const [row] = await tx
    .insert(users)
    .values({
      email: `contacts_${suffix}@seed.lombakita.local`,
      username: `contacts_${suffix}`,
      role,
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id, email: users.email });
  return { id: row!.id, email: row!.email };
};

const seedInstitution = async (tx: Tx): Promise<SeededInstitution> => {
  const suffix = uniqueSuffix();
  const [row] = await tx
    .insert(institutions)
    .values({
      slug: `contacts-inst-${suffix}`,
      institutionType: "company",
      displayName: `Contacts Fixture ${suffix}`,
      status: NEW_INSTITUTION_DEFAULT_STATUS,
      verificationStatus: "pending_verification",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  return { id: row!.id, slug: row!.slug };
};

const addMember = async (
  tx: Tx,
  institutionId: string,
  userId: string,
  membershipRole: "institution_owner" | "institution_staff" | "institution_member",
): Promise<void> => {
  await tx
    .insert(institutionMemberships)
    .values({ institutionId, userId, membershipRole, status: "active" });
};

type ContactSeed = { name: string; phone: string; roleLabel: string };

const PANITIA_ONE: ContactSeed = {
  name: "Budi Santoso",
  phone: "6281234567890",
  roleLabel: "Ketua panitia",
};
const PANITIA_TWO: ContactSeed = {
  name: "Sari Dewi",
  phone: "6281298765432",
  roleLabel: "Sekretaris",
};

const seedCompetition = async (
  tx: Tx,
  institutionId: string,
  options: {
    status?: "draft" | "published";
    contacts?: ContactSeed[];
    repostPosterId?: string;
  } = {},
): Promise<{ id: string; slug: string }> => {
  const suffix = uniqueSuffix();
  const status = options.status ?? "draft";
  const common = {
    institutionId,
    slug: `contacts-comp-${suffix}`,
    title: `Contacts Fixture ${suffix}`,
    description: "Deskripsi lomba untuk pengujian.",
  };
  // A repost draft holds none of the cabang columns a hosted competition carries.
  const channelValues = options.repostPosterId
    ? { channel: "staff_repost" as const, createdByUserId: options.repostPosterId }
    : {
        mode: "individual" as const,
        location: "online" as const,
        audience: ["umum" as const],
        status,
        publishedAt: status === "published" ? new Date() : null,
        ...validTimeline(),
      };
  const [row] = await tx
    .insert(competitions)
    .values({ ...common, ...channelValues })
    .returning({ id: competitions.id, slug: competitions.slug });
  const contacts = options.contacts ?? [];
  if (contacts.length > 0) {
    await tx.insert(competitionContacts).values(
      contacts.map((contact, sortOrder) => ({
        competitionId: row!.id,
        ...contact,
        sortOrder,
      })),
    );
  }
  return { id: row!.id, slug: row!.slug };
};

type StoredContact = { name: string; phone: string | null; roleLabel: string | null };

const readContacts = async (tx: Tx, competitionId: string): Promise<StoredContact[]> =>
  tx
    .select({
      name: competitionContacts.name,
      phone: competitionContacts.phone,
      roleLabel: competitionContacts.roleLabel,
    })
    .from(competitionContacts)
    .where(eq(competitionContacts.competitionId, competitionId))
    .orderBy(competitionContacts.sortOrder);

const stage = (tx: Tx, actorUserId: string, role = "recruiter"): void => {
  routeState.transaction = tx as unknown as Database;
  routeState.actorUserId = actorUserId;
  routeState.actorRole = role;
};

type RouteAnswer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<RouteAnswer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

const getContacts = async (
  tx: Tx,
  actorUserId: string,
  competitionId: string,
): Promise<RouteAnswer> => {
  stage(tx, actorUserId);
  const request = new Request(
    `https://lombakita.test/api/v1/competitions/${competitionId}/contacts`,
  );
  return answerOf(await getContactsRoute(request, { params: Promise.resolve({ competitionId }) }));
};

const putContacts = async (
  tx: Tx,
  actorUserId: string,
  competitionId: string,
  payload: unknown,
  expectedUserId: string = actorUserId,
): Promise<RouteAnswer> => {
  stage(tx, actorUserId);
  const request = new Request(
    `https://lombakita.test/api/v1/competitions/${competitionId}/contacts`,
    {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": expectedUserId },
      body: JSON.stringify(payload),
    },
  );
  return answerOf(await putContactsRoute(request, { params: Promise.resolve({ competitionId }) }));
};

const removeContactAsStaff = async (
  tx: Tx,
  actorUserId: string,
  actorRole: string,
  competitionId: string,
  contactId: string,
): Promise<RouteAnswer> => {
  stage(tx, actorUserId, actorRole);
  const request = new Request(
    `https://lombakita.test/api/platform-ops/competitions/${competitionId}/contacts/${contactId}/remove`,
    { method: "POST" },
  );
  return answerOf(
    await removeContactRoute(request, { params: Promise.resolve({ competitionId, contactId }) }),
  );
};

type RouteErrorBody = { code?: string; details?: { fields?: string[]; reason?: string } };

const errorOf = (answer: RouteAnswer): RouteErrorBody =>
  (answer.body.error as RouteErrorBody | undefined) ?? {};

const PANITIA_ONE_PHONE_HASH = hashHostIdentifier("phone", "6281234567890");

const BUDI_INPUT = { name: "Budi Santoso", phone: "0812 3456 7890", roleLabel: "Ketua panitia" };
const SARI_INPUT = { name: "Sari Dewi", phone: "+62 811 2222 3333", roleLabel: "Sekretaris" };
const DEWI_INPUT = { name: "Dewi Lestari", phone: "081298765432", roleLabel: "Bendahara" };

const ownerOfNewInstitution = async (tx: Tx) => {
  const institution = await seedInstitution(tx);
  const owner = await seedUser(tx);
  await addMember(tx, institution.id, owner.id, "institution_owner");
  return { institution, owner };
};

describe.skipIf(skipWithoutDatabase)("the contacts route against a real database", () => {
  it("a member saves three contacts and reads them back in order", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const staff = await seedUser(tx);
      await addMember(tx, institution.id, staff.id, "institution_staff");
      const competition = await seedCompetition(tx, institution.id);

      const saved = await putContacts(tx, staff.id, competition.id, {
        contacts: [BUDI_INPUT, SARI_INPUT, DEWI_INPUT],
      });
      const read = await getContacts(tx, owner.id, competition.id);

      expect(saved.status).toBe(200);
      expect(read.status).toBe(200);
      const answered = read.body.contacts as Array<{ name: string; phone: string }>;
      expect(answered.map((contact) => [contact.name, contact.phone])).toEqual([
        ["Budi Santoso", "6281234567890"],
        ["Sari Dewi", "6281122223333"],
        ["Dewi Lestari", "6281298765432"],
      ]);
      expect(read.body.isDraft).toBe(true);
    });
  });

  it("replaces the whole list on a second save", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const competition = await seedCompetition(tx, institution.id, {
        contacts: [PANITIA_ONE, PANITIA_TWO],
      });

      const saved = await putContacts(tx, owner.id, competition.id, { contacts: [DEWI_INPUT] });

      expect(saved.status).toBe(200);
      expect(await readContacts(tx, competition.id)).toEqual([
        { name: "Dewi Lestari", phone: "6281298765432", roleLabel: "Bendahara" },
      ]);
    });
  });

  it("an empty list is refused and leaves the saved contacts", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const competition = await seedCompetition(tx, institution.id, {
        contacts: [PANITIA_ONE, PANITIA_TWO],
      });

      const refused = await putContacts(tx, owner.id, competition.id, { contacts: [] });

      expect(refused.status).toBe(422);
      expect(errorOf(refused).code).toBe("competition_contacts_required");
      expect(await readContacts(tx, competition.id)).toEqual([PANITIA_ONE, PANITIA_TWO]);
    });
  });

  it("an eleventh contact, a missing role and a bad phone are refused", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const competition = await seedCompetition(tx, institution.id, { contacts: [PANITIA_ONE] });

      const tooMany = await putContacts(tx, owner.id, competition.id, {
        contacts: Array.from({ length: 11 }, () => BUDI_INPUT),
      });
      const noRole = await putContacts(tx, owner.id, competition.id, {
        contacts: [{ ...BUDI_INPUT, roleLabel: "  " }],
      });
      const badPhone = await putContacts(tx, owner.id, competition.id, {
        contacts: [{ ...BUDI_INPUT, phone: "abc" }],
      });

      for (const refused of [tooMany, noRole, badPhone]) {
        expect(refused.status).toBe(422);
        expect(errorOf(refused).code).toBe("competition_contacts_invalid");
      }
      expect(errorOf(tooMany).details?.fields).toEqual(["contacts.10"]);
      expect(errorOf(noRole).details?.fields).toEqual(["contacts.0.roleLabel"]);
      expect(errorOf(badPhone).details?.fields).toEqual(["contacts.0.phone"]);
      expect(await readContacts(tx, competition.id)).toEqual([PANITIA_ONE]);
    });
  });

  it("refuses a name or a role longer than 100 characters, and a missing name", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const competition = await seedCompetition(tx, institution.id, { contacts: [PANITIA_ONE] });

      const longName = await putContacts(tx, owner.id, competition.id, {
        contacts: [{ ...BUDI_INPUT, name: "a".repeat(101) }],
      });
      const longRole = await putContacts(tx, owner.id, competition.id, {
        contacts: [{ ...BUDI_INPUT, roleLabel: "a".repeat(101) }],
      });
      const noName = await putContacts(tx, owner.id, competition.id, {
        contacts: [BUDI_INPUT, { ...SARI_INPUT, name: "" }],
      });

      expect(errorOf(longName).details?.fields).toEqual(["contacts.0.name"]);
      expect(errorOf(longRole).details?.fields).toEqual(["contacts.0.roleLabel"]);
      expect(errorOf(noName).details?.fields).toEqual(["contacts.1.name"]);
      expect(await readContacts(tx, competition.id)).toEqual([PANITIA_ONE]);
    });
  });

  it("an account outside the institution cannot read or save contacts", async () => {
    await inRollback(async (tx) => {
      const { institution } = await ownerOfNewInstitution(tx);
      const competition = await seedCompetition(tx, institution.id, { contacts: [PANITIA_ONE] });
      const member = await seedUser(tx);
      await addMember(tx, institution.id, member.id, "institution_member");
      const { owner: otherOwner } = await ownerOfNewInstitution(tx);

      for (const outsider of [member, otherOwner]) {
        const read = await getContacts(tx, outsider.id, competition.id);
        const saved = await putContacts(tx, outsider.id, competition.id, {
          contacts: [DEWI_INPUT],
        });

        expect(read.status).toBe(403);
        expect(errorOf(read).code).toBe("forbidden");
        expect(JSON.stringify(read.body)).not.toContain(PANITIA_ONE.phone);
        expect(saved.status).toBe(403);
        expect(errorOf(saved).code).toBe("forbidden");
      }
      expect(await readContacts(tx, competition.id)).toEqual([PANITIA_ONE]);
    });
  });

  it("a frozen competition and a pending host check refuse a contact save", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const frozen = await seedCompetition(tx, institution.id, {
        status: "published",
        contacts: [PANITIA_ONE],
      });
      await tx
        .update(competitions)
        .set({ frozenAt: new Date(), frozenReason: "Dilaporkan peserta" })
        .where(eq(competitions.id, frozen.id));
      const pending = await seedCompetition(tx, institution.id, { contacts: [PANITIA_TWO] });
      await tx.insert(recruiterVerificationSubmissions).values({
        userId: owner.id,
        fullName: "Budi Santoso",
        mobileNumber: "0812345678",
        status: "pending_review",
        competitionId: pending.id,
      });

      const frozenAnswer = await putContacts(tx, owner.id, frozen.id, { contacts: [DEWI_INPUT] });
      const pendingAnswer = await putContacts(tx, owner.id, pending.id, {
        contacts: [DEWI_INPUT],
      });

      expect(frozenAnswer.status).toBe(409);
      expect(errorOf(frozenAnswer).code).toBe("competition_frozen");
      expect(pendingAnswer.status).toBe(409);
      expect(errorOf(pendingAnswer).code).toBe("competition_host_check_pending");
      expect(await readContacts(tx, frozen.id)).toEqual([PANITIA_ONE]);
      expect(await readContacts(tx, pending.id)).toEqual([PANITIA_TWO]);
    });
  });

  it("the contacts route refuses a repost", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const repost = await seedCompetition(tx, institution.id, {
        repostPosterId: owner.id,
        contacts: [PANITIA_ONE],
      });

      const refused = await putContacts(tx, owner.id, repost.id, { contacts: [DEWI_INPUT] });

      expect(refused.status).toBe(409);
      expect(errorOf(refused).code).toBe("competition_not_hosted");
      expect(await readContacts(tx, repost.id)).toEqual([PANITIA_ONE]);
    });
  });

  it("a contact save for another account is refused", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const otherUser = await seedUser(tx);
      const competition = await seedCompetition(tx, institution.id, { contacts: [PANITIA_ONE] });

      const refused = await putContacts(
        tx,
        owner.id,
        competition.id,
        { contacts: [DEWI_INPUT] },
        otherUser.id,
      );

      expect(refused.status).toBe(409);
      expect(errorOf(refused).code).toBe("session_user_mismatch");
      expect(await readContacts(tx, competition.id)).toEqual([PANITIA_ONE]);
    });
  });

  it("changes a live competition's contacts without a notice to registrants", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const competition = await seedCompetition(tx, institution.id, {
        status: "published",
        contacts: [PANITIA_ONE],
      });
      const candidate = await seedUser(tx, "candidate");
      const cabangId = await plantCabangFromCompetition(tx, competition.id);
      await tx.insert(competitionRegistrations).values({
        competitionId: competition.id,
        categoryId: cabangId,
        studentId: candidate.id,
        registrationType: "individual",
        status: "confirmed",
      });

      const saved = await putContacts(tx, owner.id, competition.id, { contacts: [DEWI_INPUT] });

      expect(saved.status).toBe(200);
      expect(
        await tx
          .select({ categoryId: pendingCabangEditNotices.categoryId })
          .from(pendingCabangEditNotices)
          .where(eq(pendingCabangEditNotices.competitionId, competition.id)),
      ).toEqual([]);
      const notices = await tx
        .select({ id: notifications.id })
        .from(notifications)
        .where(eq(notifications.userId, candidate.id));
      expect(notices).toEqual([]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the contacts a draft editor starts from", () => {
  it("offers the newest approved host request number on a draft with no contact, and none on a published one", async () => {
    await inRollback(async (tx) => {
      const now = Date.now();
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const insertRequest = (
        mobileNumber: string,
        status: "approved" | "rejected",
        submittedAt: Date,
      ) =>
        tx.insert(recruiterVerificationSubmissions).values({
          userId: owner.id,
          fullName: "Budi Santoso",
          mobileNumber,
          status,
          submittedAt,
          firstSubmittedAt: submittedAt,
        });
      await insertRequest("0811-0000-0001", "approved", new Date(now - 30 * DAY));
      await insertRequest("0811-0000-0002", "approved", new Date(now - 10 * DAY));
      await insertRequest("0811-0000-0003", "rejected", new Date(now - 1 * DAY));
      const draft = await seedCompetition(tx, institution.id);
      const live = await seedCompetition(tx, institution.id, { status: "published" });
      const draftWithContact = await seedCompetition(tx, institution.id, {
        contacts: [PANITIA_ONE],
      });

      const draftAnswer = await getContacts(tx, owner.id, draft.id);
      const liveAnswer = await getContacts(tx, owner.id, live.id);
      const withContactAnswer = await getContacts(tx, owner.id, draftWithContact.id);

      expect(draftAnswer.status).toBe(200);
      expect(draftAnswer.body).toEqual({
        editedAt: null,
        contacts: [],
        isDraft: true,
        suggestion: { mobileNumber: "0811-0000-0002" },
      });
      expect(liveAnswer.body).toEqual({
        editedAt: null,
        contacts: [],
        isDraft: false,
        suggestion: null,
      });
      expect(withContactAnswer.body).toMatchObject({
        contacts: [{ ...PANITIA_ONE, id: expect.any(String) }],
        isDraft: true,
        suggestion: null,
      });
    });
  });

  it("suggests no number when the owner has no sign-up profile and no approved host request", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      await tx.insert(recruiterVerificationSubmissions).values({
        userId: owner.id,
        fullName: "Budi Santoso",
        mobileNumber: "0811-0000-0001",
        status: "pending_review",
      });
      const competition = await seedCompetition(tx, institution.id);

      const answer = await getContacts(tx, owner.id, competition.id);

      expect(answer.status).toBe(200);
      expect(answer.body).toEqual({
        editedAt: null,
        contacts: [],
        isDraft: true,
        suggestion: { mobileNumber: null },
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("staff removal of one hosted contact", () => {
  const auditRowsOf = (tx: Tx, staffId: string) =>
    tx
      .select({
        targetInstitutionId: platformOpsAuditLogs.targetInstitutionId,
        metadata: platformOpsAuditLogs.metadata,
      })
      .from(platformOpsAuditLogs)
      .where(
        and(
          eq(platformOpsAuditLogs.actorUserId, staffId),
          eq(platformOpsAuditLogs.eventType, "platform_ops_hosted_contact_removed"),
        ),
      );

  it("staff remove one contact of a frozen hosted competition", async () => {
    await inRollback(async (tx) => {
      const { institution } = await ownerOfNewInstitution(tx);
      const staff = await seedUser(tx, "platform_ops");
      const competition = await seedCompetition(tx, institution.id, {
        status: "published",
        contacts: [PANITIA_ONE, PANITIA_TWO],
      });
      await tx
        .update(competitions)
        .set({ frozenAt: new Date(), frozenReason: "Dilaporkan peserta" })
        .where(eq(competitions.id, competition.id));
      const [first] = await tx
        .select({ id: competitionContacts.id })
        .from(competitionContacts)
        .where(
          and(
            eq(competitionContacts.competitionId, competition.id),
            eq(competitionContacts.sortOrder, 0),
          ),
        );

      const answer = await removeContactAsStaff(
        tx,
        staff.id,
        "platform_ops",
        competition.id,
        first!.id,
      );

      expect(answer.status).toBe(200);
      expect(await readContacts(tx, competition.id)).toEqual([PANITIA_TWO]);
      expect(await auditRowsOf(tx, staff.id)).toEqual([
        {
          targetInstitutionId: institution.id,
          metadata: {
            competitionId: competition.id,
            contactId: first!.id,
            phoneHash: PANITIA_ONE_PHONE_HASH,
          },
        },
      ]);
    });
  });

  it("a number staff removed cannot be saved again on that competition", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const staff = await seedUser(tx, "platform_ops");
      const competition = await seedCompetition(tx, institution.id, {
        status: "published",
        contacts: [PANITIA_ONE, PANITIA_TWO],
      });
      const otherCompetition = await seedCompetition(tx, institution.id, {
        status: "published",
        contacts: [PANITIA_TWO],
      });
      const [first] = await tx
        .select({ id: competitionContacts.id })
        .from(competitionContacts)
        .where(
          and(
            eq(competitionContacts.competitionId, competition.id),
            eq(competitionContacts.sortOrder, 0),
          ),
        );
      const removed = await removeContactAsStaff(
        tx,
        staff.id,
        "platform_ops",
        competition.id,
        first!.id,
      );
      expect(removed.status).toBe(200);
      const [auditRow] = await auditRowsOf(tx, staff.id);
      const metadata = auditRow!.metadata as { phoneHash: string };
      expect(metadata.phoneHash).toBe(PANITIA_ONE_PHONE_HASH);
      expect(JSON.stringify(metadata)).not.toContain("6281234567890");
      expect(JSON.stringify(metadata)).not.toContain("081234567890");

      const refused = await putContacts(tx, owner.id, competition.id, {
        contacts: [BUDI_INPUT, SARI_INPUT],
      });

      expect(refused.status).toBe(422);
      expect(errorOf(refused).code).toBe("competition_contacts_invalid");
      expect(errorOf(refused).details?.fields).toEqual(["contacts.0.phone"]);
      expect(errorOf(refused).details?.reason).toBe("contact_number_removed");
      expect(await readContacts(tx, competition.id)).toEqual([PANITIA_TWO]);

      const otherSaved = await putContacts(tx, owner.id, otherCompetition.id, {
        contacts: [BUDI_INPUT],
      });

      expect(otherSaved.status).toBe(200);
      expect(await readContacts(tx, otherCompetition.id)).toEqual([
        { name: "Budi Santoso", phone: "6281234567890", roleLabel: "Ketua panitia" },
      ]);
    });
  });

  it("a contact save needs no hash key when no number was removed", async () => {
    const keyedValue = serverEnv.hostIdentityHashKey;
    const setHostIdentityKey = (value: string | undefined) => {
      (serverEnv as { hostIdentityHashKey?: string }).hostIdentityHashKey = value;
    };
    try {
      await inRollback(async (tx) => {
        const { institution, owner } = await ownerOfNewInstitution(tx);
        const staff = await seedUser(tx, "platform_ops");
        const untouched = await seedCompetition(tx, institution.id, { contacts: [PANITIA_TWO] });
        const withRemoval = await seedCompetition(tx, institution.id, {
          status: "published",
          contacts: [PANITIA_ONE, PANITIA_TWO],
        });
        const [first] = await tx
          .select({ id: competitionContacts.id })
          .from(competitionContacts)
          .where(
            and(
              eq(competitionContacts.competitionId, withRemoval.id),
              eq(competitionContacts.sortOrder, 0),
            ),
          );
        const removed = await removeContactAsStaff(
          tx,
          staff.id,
          "platform_ops",
          withRemoval.id,
          first!.id,
        );
        expect(removed.status).toBe(200);
        setHostIdentityKey(undefined);

        const savedWithoutRemoval = await putContacts(tx, owner.id, untouched.id, {
          contacts: [BUDI_INPUT],
        });
        const failedWithRemoval = await putContacts(tx, owner.id, withRemoval.id, {
          contacts: [SARI_INPUT],
        });

        expect(savedWithoutRemoval.status).toBe(200);
        expect(failedWithRemoval.status).toBe(500);
        expect(errorOf(failedWithRemoval).code).toBe("access_guard_failed");
        expect(await readContacts(tx, withRemoval.id)).toEqual([PANITIA_TWO]);
      });
    } finally {
      setHostIdentityKey(keyedValue);
    }
  });

  it("a staff member who belongs to the workspace cannot remove its contact", async () => {
    await inRollback(async (tx) => {
      const { institution } = await ownerOfNewInstitution(tx);
      const staff = await seedUser(tx, "platform_ops");
      await addMember(tx, institution.id, staff.id, "institution_staff");
      const competition = await seedCompetition(tx, institution.id, {
        status: "published",
        contacts: [PANITIA_ONE],
      });
      const [only] = await tx
        .select({ id: competitionContacts.id })
        .from(competitionContacts)
        .where(eq(competitionContacts.competitionId, competition.id));

      const answer = await removeContactAsStaff(
        tx,
        staff.id,
        "platform_ops",
        competition.id,
        only!.id,
      );

      expect(answer.status).toBe(403);
      expect(errorOf(answer).code).toBe("operator_actor_conflicted");
      expect(await readContacts(tx, competition.id)).toEqual([PANITIA_ONE]);
      expect(await auditRowsOf(tx, staff.id)).toEqual([]);
    });
  });

  it("leaves a competition with no contact when its last one is removed", async () => {
    await inRollback(async (tx) => {
      const { institution } = await ownerOfNewInstitution(tx);
      const staff = await seedUser(tx, "platform_ops");
      const competition = await seedCompetition(tx, institution.id, {
        status: "published",
        contacts: [PANITIA_ONE],
      });
      const [only] = await tx
        .select({ id: competitionContacts.id })
        .from(competitionContacts)
        .where(eq(competitionContacts.competitionId, competition.id));

      const answer = await removeContactAsStaff(
        tx,
        staff.id,
        "platform_ops",
        competition.id,
        only!.id,
      );

      expect(answer.status).toBe(200);
      expect(await readContacts(tx, competition.id)).toEqual([]);
    });
  });

  it("a non-staff account cannot remove a contact", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const competition = await seedCompetition(tx, institution.id, {
        status: "published",
        contacts: [PANITIA_ONE],
      });
      const [only] = await tx
        .select({ id: competitionContacts.id })
        .from(competitionContacts)
        .where(eq(competitionContacts.competitionId, competition.id));

      const answer = await removeContactAsStaff(
        tx,
        owner.id,
        "recruiter",
        competition.id,
        only!.id,
      );

      expect(answer.status).toBe(403);
      expect(errorOf(answer).code).toBe("forbidden");
      expect(await readContacts(tx, competition.id)).toEqual([PANITIA_ONE]);
      expect(await auditRowsOf(tx, owner.id)).toEqual([]);
    });
  });

  it("staff removal refuses a repost contact", async () => {
    await inRollback(async (tx) => {
      const { institution, owner } = await ownerOfNewInstitution(tx);
      const staff = await seedUser(tx, "platform_ops");
      const repost = await seedCompetition(tx, institution.id, {
        repostPosterId: owner.id,
        contacts: [PANITIA_ONE],
      });
      const [only] = await tx
        .select({ id: competitionContacts.id })
        .from(competitionContacts)
        .where(eq(competitionContacts.competitionId, repost.id));

      const answer = await removeContactAsStaff(tx, staff.id, "platform_ops", repost.id, only!.id);

      expect(answer.status).toBe(404);
      expect(await readContacts(tx, repost.id)).toEqual([PANITIA_ONE]);
      expect(await auditRowsOf(tx, staff.id)).toEqual([]);
    });
  });

  it("refuses a contact id that belongs to another competition", async () => {
    await inRollback(async (tx) => {
      const { institution } = await ownerOfNewInstitution(tx);
      const staff = await seedUser(tx, "platform_ops");
      const target = await seedCompetition(tx, institution.id, {
        status: "published",
        contacts: [PANITIA_ONE],
      });
      const other = await seedCompetition(tx, institution.id, {
        status: "published",
        contacts: [PANITIA_TWO],
      });
      const [otherContact] = await tx
        .select({ id: competitionContacts.id })
        .from(competitionContacts)
        .where(eq(competitionContacts.competitionId, other.id));

      const answer = await removeContactAsStaff(
        tx,
        staff.id,
        "platform_ops",
        target.id,
        otherContact!.id,
      );

      expect(answer.status).toBe(404);
      expect(await readContacts(tx, other.id)).toEqual([PANITIA_TWO]);
    });
  });
});
