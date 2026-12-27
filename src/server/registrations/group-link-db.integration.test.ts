// @vitest-environment node
//
// WHO READS THE GROUP LINK OF A HOSTED CABANG, AGAINST A REAL POSTGRES.
//
// One published hosted competition is built through the production path: createCompetitionDraft,
// the categories route and the publish route. Candidates register through the registrations route,
// teams are formed through the team routes and submitted through the team service, and a transfer
// is sent and verified through the manual payment services. Each test calls the reader and asserts
// what it returns. Every test runs inside a transaction that is always rolled back, so nothing it
// seeds survives it.
//
// A few states have no production path the test can reach, so a plain UPDATE or INSERT builds them:
// a registration put back to pending_payment, a registration cancelled while its team stays
// submitted, a cabang cancelled outright, and the links of a cabang inserted out of their order.
// Each is marked where it is built.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionCategoryGroupLinks,
  competitionRegistrations,
  competitions,
  financeFeeRules,
  financePayments,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  teamMemberships,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

// Hoisted because the auth adapter calls `getDb()` while this file's own imports are still being
// evaluated, before any module-scope `let` is assigned.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  readObjectHead: async () => new Uint8Array([0xff, 0xd8, 0xff]),
  headObject: vi.fn(async () => ({
    sizeBytes: 2048,
    contentType: "image/jpeg",
    lastModified: new Date(),
  })),
  deleteObject: vi.fn(async () => undefined),
}));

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

vi.mock("@/server/auth/session", async (importOriginal) => {
  const stagedUserId = (): string => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return routeState.actorUserId;
  };
  return {
    ...(await importOriginal<typeof import("@/server/auth/session")>()),
    requireAuthenticatedSession: async () =>
      ({ user: { id: stagedUserId(), role: "recruiter" } }) as unknown as AuthenticatedSession,
    requireSessionRole: async () =>
      ({ user: { id: stagedUserId(), role: "candidate" } }) as unknown as AuthenticatedSession,
  };
});

import { PUT as putCategoriesRoute } from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { GET as getCategoriesRoute } from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { POST as registerRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/route";
import { DELETE as cancelRegistrationRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/[registrationId]/route";
import { POST as createTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/route";
import { POST as acceptRoute } from "@/app/api/v1/me/invitations/team/[invitationId]/accept/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";
import { freezeCompetition } from "@/server/competitions/competition-freeze-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  submitManualPaymentProof,
  verifyManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { mintPlatformPaymentEventKey } from "@/server/finance/idempotency-key";
import { appendPaymentEvent } from "@/server/finance/payment-service";
import {
  getGroupLinksForRegistration,
  getGroupLinksForUserInCabang,
  maySeeGroupLinksOfCabang,
} from "@/server/registrations/group-link-service";
import type { GroupLink } from "@/lib/competitions/group-links";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;

// ── Dates ────────────────────────────────────────────────────────────────────────────────────
// Every date is counted from one WIB day 90 days ahead, so the suite never runs past its own dates.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Host = {
  ownerId: string;
  institutionId: string;
  institutionSlug: string;
};

const seedHost = async (tx: Database): Promise<Host> => {
  const id = uniqueSuffix();
  const [owner] = await tx
    .insert(users)
    .values({
      email: `grouplink_owner_${id}@example.test`,
      username: `grouplink_owner_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `grouplink-inst-${id}`,
      institutionType: "company",
      displayName: `Tautan Grup ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: owner!.id,
    membershipRole: "institution_owner",
    status: "active",
  });
  await tx.insert(institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  await tx.insert(financeFeeRules).values({
    institutionId: institution!.id,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
  });
  return { ownerId: owner!.id, institutionId: institution!.id, institutionSlug: institution!.slug };
};

type Candidate = { id: string; email: string };

const seedCandidate = async (tx: Database, label: string): Promise<Candidate> => {
  const id = uniqueSuffix();
  const email = `grouplink_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `grouplink_${label}_${id}`.toLowerCase(),
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return { id: user!.id, email };
};

const seedStaff = async (tx: Database): Promise<string> => {
  const id = uniqueSuffix();
  const [row] = await tx
    .insert(users)
    .values({
      email: `ops_grouplink_${id}@example.test`,
      username: `ops_grouplink_${id}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return row!.id;
};

// ── Routes ───────────────────────────────────────────────────────────────────────────────────

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

const stageActor = (tx: Database, actorUserId: string): void => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
};

type CabangRequest = Record<string, unknown>;
type StoredCabang = CabangRequest & { id: string; title: string };

const getCategoriesOk = async (
  tx: Database,
  host: Host,
  competitionId: string,
): Promise<StoredCabang[]> => {
  stageActor(tx, host.ownerId);
  const response = await getCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`),
    { params: Promise.resolve({ competitionId }) },
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(200);
  return answer.body.categories as StoredCabang[];
};

const putCategoriesOk = async (
  tx: Database,
  host: Host,
  competitionId: string,
  categories: CabangRequest[],
): Promise<StoredCabang[]> => {
  stageActor(tx, host.ownerId);
  const response = await putCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
      body: JSON.stringify({ categories }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(200);
  return answer.body.categories as StoredCabang[];
};

const publishOk = async (tx: Database, host: Host, competitionId: string): Promise<void> => {
  stageActor(tx, host.ownerId);
  const shownTerms = await shownFeeTermsOf(tx, host.institutionId, competitionId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
        body: JSON.stringify({ feeDisclosureAcknowledged: true, ...shownTerms }),
      },
    ),
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(200);
};

const registerOk = async (
  tx: Database,
  candidate: Candidate,
  competitionId: string,
  categoryId: string,
): Promise<string> => {
  stageActor(tx, candidate.id);
  const response = await registerRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/registrations`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": candidate.id },
      body: JSON.stringify({ categoryId }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(201);
  return (answer.body.registration as { id: string }).id;
};

const cancelViaRoute = async (
  tx: Database,
  candidate: Candidate,
  competitionId: string,
  registrationId: string,
): Promise<void> => {
  stageActor(tx, candidate.id);
  const response = await cancelRegistrationRoute(
    new Request(
      `https://lombakita.test/api/v1/competitions/${competitionId}/registrations/${registrationId}`,
      {
        method: "DELETE",
        headers: { "content-type": "application/json", "X-Expected-User-Id": candidate.id },
        body: JSON.stringify({ cancellationReason: "berubah rencana" }),
      },
    ),
    { params: Promise.resolve({ competitionId, registrationId }) },
  );
  const body = (await response.json()) as { error?: { code?: string; message?: string } };
  expect({ status: response.status, error: body.error }).toEqual({
    status: 200,
    error: undefined,
  });
};

const createTeamOk = async (
  tx: Database,
  captain: Candidate,
  competitionId: string,
  categoryId: string,
): Promise<string> => {
  stageActor(tx, captain.id);
  const response = await createTeamRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/teams`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": captain.id },
      body: JSON.stringify({ name: `Tim ${uniqueSuffix()}`, categoryId }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(201);
  return (answer.body.team as { id: string }).id;
};

const joinTeamOk = async (
  tx: Database,
  captain: Candidate,
  teamId: string,
  member: Candidate,
): Promise<void> => {
  stageActor(tx, captain.id);
  const invited = await answerOf(
    await inviteRoute(
      new Request(`https://lombakita.test/api/v1/teams/${teamId}/invitations`, {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": captain.id },
        body: JSON.stringify({ invitedIdentifier: member.email }),
      }),
      { params: Promise.resolve({ teamId }) },
    ),
  );
  expect(invited.status).toBe(201);
  const invitationId = (invited.body.invitation as { id: string }).id;
  stageActor(tx, member.id);
  const accepted = await answerOf(
    await acceptRoute(
      new Request(`https://lombakita.test/api/v1/me/invitations/team/${invitationId}/accept`, {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": member.id },
      }),
      { params: Promise.resolve({ invitationId }) },
    ),
  );
  expect(accepted.status).toBe(200);
};

// ── The competition ──────────────────────────────────────────────────────────────────────────

const LINK_BIOLOGI = "https://chat.whatsapp.com/BiologiGroup1";
const LINK_FISIKA = "https://t.me/fisikagroup";
const LINK_EKONOMI = "https://discord.gg/ekonomi1";
const LINK_TIM = "https://chat.whatsapp.com/TimGroup1";

const newCabang = (title: string, overrides: CabangRequest = {}): CabangRequest => ({
  title,
  registrationEnd: { date: dateAfter(15), time: null },
  submissionDeadline: { date: dateAfter(24), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncement: { date: dateAfter(27), time: null },
  ...overrides,
});

const createDraft = async (tx: Database, host: Host): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title: "Olimpiade Sains Nasional",
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["essay"],
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 3,
      registrationStartAt: new Date(Date.now() - DAY_MS),
      registrationEndAt: wibInstantOf(15, "10:00"),
      eventStartAt: wibInstantOf(20, "10:00"),
      eventEndAt: wibInstantOf(25, "10:00"),
      resultAnnouncementAt: wibInstantOf(27, "10:00"),
      allowCancellation: true,
      cancellationCutoffDays: 1,
    },
    tx,
  );
  await updateCompetitionDraft(host.ownerId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(host.ownerId, draft.id, { audience: ["umum"] }, tx);
  await replaceCompetitionContactsForEditor(
    host.ownerId,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
  return draft.id;
};

type Fixture = {
  host: Host;
  competitionId: string;
  biologiId: string;
  fisikaId: string;
  kimiaId: string;
  ekonomiId: string;
  timId: string;
};

// Biologi, Fisika and Kimia are free and individual, Kimia without a link. Ekonomi is individual
// and charges one wave of Rp50.000. Tim is free and takes teams of 2 to 3.
const publishedFixture = async (tx: Database): Promise<Fixture> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const [first] = await getCategoriesOk(tx, host, competitionId);
  const saved = await putCategoriesOk(tx, host, competitionId, [
    {
      id: first!.id,
      ...newCabang("Biologi", { groupLinks: [{ url: LINK_BIOLOGI, description: null }] }),
    },
    newCabang("Fisika", { groupLinks: [{ url: LINK_FISIKA, description: null }] }),
    newCabang("Kimia"),
    newCabang("Ekonomi", {
      groupLinks: [{ url: LINK_EKONOMI, description: null }],
      feeState: "stated",
      feeWaves: [{ amount: 50_000, endsOn: null }],
    }),
    newCabang("Tim", {
      groupLinks: [{ url: LINK_TIM, description: null }],
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 3,
    }),
  ]);
  await publishOk(tx, host, competitionId);
  const idOf = (title: string): string => saved.find((cabang) => cabang.title === title)!.id;
  return {
    host,
    competitionId,
    biologiId: idOf("Biologi"),
    fisikaId: idOf("Fisika"),
    kimiaId: idOf("Kimia"),
    ekonomiId: idOf("Ekonomi"),
    timId: idOf("Tim"),
  };
};

type RegisteredTeam = {
  captain: Candidate;
  member: Candidate;
  teamId: string;
  captainRegistrationId: string;
  memberRegistrationId: string;
};

// A captain and one member in Tim, submitted through the team service.
const submittedTeam = async (tx: Database, fixture: Fixture): Promise<RegisteredTeam> => {
  const captain = await seedCandidate(tx, "captain");
  const member = await seedCandidate(tx, "member");
  const teamId = await createTeamOk(tx, captain, fixture.competitionId, fixture.timId);
  await joinTeamOk(tx, captain, teamId, member);
  await submitTeamRegistration(captain.id, fixture.competitionId, teamId, tx);
  const rows = await tx
    .select({ id: competitionRegistrations.id, studentId: competitionRegistrations.studentId })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.teamId, teamId));
  const rowOf = (userId: string): string => rows.find((row) => row.studentId === userId)!.id;
  return {
    captain,
    member,
    teamId,
    captainRegistrationId: rowOf(captain.id),
    memberRegistrationId: rowOf(member.id),
  };
};

const paymentIdOf = async (tx: Database, registrationId: string): Promise<string> => {
  const [payment] = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, registrationId));
  return payment!.id;
};

const sendProof = async (
  tx: Database,
  fixture: Fixture,
  payer: Candidate,
  registrationId: string,
): Promise<string> => {
  const paymentId = await paymentIdOf(tx, registrationId);
  const proof = await submitManualPaymentProof(
    {
      paymentId,
      submittedByUserId: payer.id,
      r2Key: `payment-proofs/${fixture.competitionId}/${paymentId}/${randomUUID()}`,
      originalFileName: "bukti.jpg",
    },
    tx,
  );
  return proof.id;
};

const organiserVerifies = async (
  tx: Database,
  fixture: Fixture,
  proofId: string,
): Promise<void> => {
  await verifyManualPaymentProof(fixture.host.institutionId, fixture.host.ownerId, proofId, tx);
};

const forceRegistrationStatus = async (
  tx: Database,
  registrationId: string,
  status: "confirmed" | "cancelled" | "pending_payment",
): Promise<void> => {
  await tx
    .update(competitionRegistrations)
    .set({ status })
    .where(eq(competitionRegistrations.id, registrationId));
};

const linkOfRegistration = (
  tx: Database,
  registrationId: string,
  user: Candidate,
): Promise<GroupLink[]> => getGroupLinksForRegistration(registrationId, user.id, tx);

describe.skipIf(skipWithoutDatabase)("who reads the group link of a cabang", () => {
  it("a confirmed registrant reads the links of the cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "biologi");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.biologiId,
      );

      expect(await linkOfRegistration(tx, registrationId, registrant)).toEqual([
        { url: LINK_BIOLOGI, description: null },
      ]);
    });
  });

  it("a registrant reads only the links of the cabang of its own registration", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const biologiRegistrant = await seedCandidate(tx, "biologi");
      const fisikaRegistrant = await seedCandidate(tx, "fisika");
      const biologiRegistration = await registerOk(
        tx,
        biologiRegistrant,
        fixture.competitionId,
        fixture.biologiId,
      );
      const fisikaRegistration = await registerOk(
        tx,
        fisikaRegistrant,
        fixture.competitionId,
        fixture.fisikaId,
      );

      expect({
        fisikaOwn: await linkOfRegistration(tx, fisikaRegistration, fisikaRegistrant),
        fisikaThroughBiologi: await linkOfRegistration(tx, biologiRegistration, fisikaRegistrant),
        biologiOwn: await linkOfRegistration(tx, biologiRegistration, biologiRegistrant),
      }).toEqual({
        fisikaOwn: [{ url: LINK_FISIKA, description: null }],
        fisikaThroughBiologi: [],
        biologiOwn: [{ url: LINK_BIOLOGI, description: null }],
      });
    });
  });

  it("an account with no registration reads nothing", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "biologi");
      const outsider = await seedCandidate(tx, "outsider");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.biologiId,
      );

      expect({
        throughRegistration: await linkOfRegistration(tx, registrationId, outsider),
        inCabang: await getGroupLinksForUserInCabang(outsider.id, fixture.biologiId, tx),
      }).toEqual({ throughRegistration: [], inCabang: [] });
    });
  });

  it("a cabang with no link reads no link", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "kimia");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.kimiaId,
      );

      expect(await linkOfRegistration(tx, registrationId, registrant)).toEqual([]);
    });
  });

  it("a confirmed registrant of a cabang with no link may see its links, and an account with no registration may not see the links of a cabang that holds one", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const candidate = await seedCandidate(tx, "kimia");
      const noRegistration = await seedCandidate(tx, "outsider");
      await registerOk(tx, candidate, fixture.competitionId, fixture.kimiaId);

      expect({
        registrantOfCabangWithNoLink: await maySeeGroupLinksOfCabang(
          candidate.id,
          fixture.kimiaId,
          tx,
        ),
        outsiderOfCabangWithLink: await maySeeGroupLinksOfCabang(
          noRegistration.id,
          fixture.biologiId,
          tx,
        ),
      }).toEqual({ registrantOfCabangWithNoLink: true, outsiderOfCabangWithLink: false });
    });
  });

  it("an unknown registration id reads no link", async () => {
    await inRollback(async (tx) => {
      const registrant = await seedCandidate(tx, "nobody");

      const unknownId = "00000000-0000-4000-8000-000000000000";
      expect(await linkOfRegistration(tx, unknownId, registrant)).toEqual([]);
    });
  });

  it("a registration cancelled through the cancel route reads no link", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "biologi");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.biologiId,
      );
      const before = await linkOfRegistration(tx, registrationId, registrant);

      await cancelViaRoute(tx, registrant, fixture.competitionId, registrationId);

      expect({ before, after: await linkOfRegistration(tx, registrationId, registrant) }).toEqual({
        before: [{ url: LINK_BIOLOGI, description: null }],
        after: [],
      });
    });
  });

  it("a pending_payment registration reads no link", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "biologi");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.biologiId,
      );

      // Stand-in: a free cabang never leaves a registration in pending_payment.
      await forceRegistrationStatus(tx, registrationId, "pending_payment");

      expect(await linkOfRegistration(tx, registrationId, registrant)).toEqual([]);
    });
  });

  it("a registration in a cancelled cabang reads no link", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "biologi");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.biologiId,
      );

      // Stand-in: the production path that cancels a cabang needs a participation decision this
      // test does not build. The table's check wants a minimum and a cancellation at or after the close.
      await tx
        .update(competitionCategories)
        .set({
          minimumParticipantEntries: 1,
          cancelledAt: sql`${competitionCategories.registrationEndAt}`,
          cancellationReason: "insufficient_participants",
        })
        .where(eq(competitionCategories.id, fixture.biologiId));

      expect(await linkOfRegistration(tx, registrationId, registrant)).toEqual([]);
    });
  });

  it("a paid cabang shows the links only after the proof is verified", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const payer = await seedCandidate(tx, "ekonomi");
      const registrationId = await registerOk(tx, payer, fixture.competitionId, fixture.ekonomiId);
      const beforeProof = await linkOfRegistration(tx, registrationId, payer);

      const proofId = await sendProof(tx, fixture, payer, registrationId);
      const pendingReview = await linkOfRegistration(tx, registrationId, payer);

      await organiserVerifies(tx, fixture, proofId);
      const verified = await linkOfRegistration(tx, registrationId, payer);

      expect({ beforeProof, pendingReview, verified }).toEqual({
        beforeProof: [],
        pendingReview: [],
        verified: [{ url: LINK_EKONOMI, description: null }],
      });
    });
  });

  it("a refunded payment reads no link", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const payer = await seedCandidate(tx, "ekonomi");
      const registrationId = await registerOk(tx, payer, fixture.competitionId, fixture.ekonomiId);
      const proofId = await sendProof(tx, fixture, payer, registrationId);
      await organiserVerifies(tx, fixture, proofId);
      const beforeRefund = await linkOfRegistration(tx, registrationId, payer);
      const paymentId = await paymentIdOf(tx, registrationId);
      const [payment] = await tx
        .select({ grossAmount: financePayments.grossAmount, currency: financePayments.currency })
        .from(financePayments)
        .where(eq(financePayments.id, paymentId));

      await appendPaymentEvent(
        { type: "user", userId: fixture.host.ownerId },
        {
          paymentId,
          eventType: "refunded",
          occurredAt: new Date(),
          amount: payment!.grossAmount,
          currency: payment!.currency,
          reason: "organiser cancelled",
          idempotencyKey: mintPlatformPaymentEventKey({ action: "refunded", paymentId }),
        },
        tx,
      );

      expect({
        beforeRefund,
        afterRefund: await linkOfRegistration(tx, registrationId, payer),
      }).toEqual({
        beforeRefund: [{ url: LINK_EKONOMI, description: null }],
        afterRefund: [],
      });
    });
  });

  it("a team member reads the links through its own and a teammate's registration id", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const team = await submittedTeam(tx, fixture);

      expect({
        throughCaptainRow: await linkOfRegistration(tx, team.captainRegistrationId, team.member),
        throughOwnRow: await linkOfRegistration(tx, team.memberRegistrationId, team.member),
      }).toEqual({
        throughCaptainRow: [{ url: LINK_TIM, description: null }],
        throughOwnRow: [{ url: LINK_TIM, description: null }],
      });
    });
  });

  it("a member whose own row is cancelled reads nothing through a teammate's confirmed row", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const team = await submittedTeam(tx, fixture);

      // Stand-in: a team payment expiry cancels the member's row and leaves the membership active,
      // and the test does not run the expiry sweep.
      await forceRegistrationStatus(tx, team.memberRegistrationId, "cancelled");

      expect({
        memberThroughCaptainRow: await linkOfRegistration(
          tx,
          team.captainRegistrationId,
          team.member,
        ),
        memberThroughOwnRow: await linkOfRegistration(tx, team.memberRegistrationId, team.member),
        captainOwn: await linkOfRegistration(tx, team.captainRegistrationId, team.captain),
      }).toEqual({
        memberThroughCaptainRow: [],
        memberThroughOwnRow: [],
        captainOwn: [{ url: LINK_TIM, description: null }],
      });
    });
  });

  it("a member whose membership is no longer active reads nothing", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const team = await submittedTeam(tx, fixture);
      const [membership] = await tx
        .select({ id: teamMemberships.id })
        .from(teamMemberships)
        .where(
          and(eq(teamMemberships.teamId, team.teamId), eq(teamMemberships.userId, team.member.id)),
        );

      // Stand-in: removeTeamMember refuses a team that is no longer forming, so this is the
      // update it writes.
      await tx
        .update(teamMemberships)
        .set({ status: "removed" })
        .where(eq(teamMemberships.id, membership!.id));

      expect({
        memberInCabang: await getGroupLinksForUserInCabang(team.member.id, fixture.timId, tx),
        captainOwn: await linkOfRegistration(tx, team.captainRegistrationId, team.captain),
      }).toEqual({ memberInCabang: [], captainOwn: [{ url: LINK_TIM, description: null }] });
    });
  });

  it("a frozen competition keeps showing the links", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "biologi");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.biologiId,
      );
      const reporter = await seedCandidate(tx, "reporter");
      const report = await createCompetitionReport(
        reporter.id,
        fixture.competitionId,
        { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" },
        tx,
      );
      await freezeCompetition(
        await seedStaff(tx),
        fixture.competitionId,
        {
          reportIds: [report.id],
          guidelineItem: "tanpa-kata-sandi",
          note: "Diminta transfer di luar rekening yang tertulis.",
        },
        tx,
      );
      const [competition] = await tx
        .select({ frozenAt: competitions.frozenAt })
        .from(competitions)
        .where(eq(competitions.id, fixture.competitionId));

      expect(competition!.frozenAt).not.toBeNull();
      expect(await linkOfRegistration(tx, registrationId, registrant)).toEqual([
        { url: LINK_BIOLOGI, description: null },
      ]);
    });
  });

  it("a confirmed registrant reads every link of the cabang in order with its description", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const editorRead = await getCategoriesOk(tx, fixture.host, fixture.competitionId);
      const withTwoLinksInBiologi = editorRead.map((cabang) =>
        cabang.id === fixture.biologiId
          ? {
              ...cabang,
              groupLinks: [
                { url: LINK_BIOLOGI, description: null },
                { url: "https://t.me/biologipengumuman", description: "Kanal pengumuman" },
              ],
            }
          : cabang,
      );
      await putCategoriesOk(tx, fixture.host, fixture.competitionId, withTwoLinksInBiologi);
      const registrant = await seedCandidate(tx, "biologi");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.biologiId,
      );

      expect(await linkOfRegistration(tx, registrationId, registrant)).toEqual([
        { url: LINK_BIOLOGI, description: null },
        { url: "https://t.me/biologipengumuman", description: "Kanal pengumuman" },
      ]);
    });
  });

  it("the links of a cabang are read in position order, whatever order they were inserted in", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "kimia");
      await registerOk(tx, registrant, fixture.competitionId, fixture.kimiaId);

      // Planted: the save path inserts the links in position order, and this case needs the link at
      // position 1 stored before the link at position 0.
      await tx.insert(competitionCategoryGroupLinks).values({
        categoryId: fixture.kimiaId,
        position: 1,
        url: "https://t.me/kimiapengumuman",
        description: "Kanal pengumuman",
      });
      await tx.insert(competitionCategoryGroupLinks).values({
        categoryId: fixture.kimiaId,
        position: 0,
        url: "https://chat.whatsapp.com/KimiaGroup1",
        description: null,
      });
      // Index scans are off, so the read cannot get position order from the primary key alone.
      await tx.execute(sql`SET LOCAL enable_indexscan = off`);
      await tx.execute(sql`SET LOCAL enable_indexonlyscan = off`);
      const storedPositions = await tx
        .select({ position: competitionCategoryGroupLinks.position })
        .from(competitionCategoryGroupLinks)
        .where(eq(competitionCategoryGroupLinks.categoryId, fixture.kimiaId));
      expect(storedPositions.map((row) => row.position)).toEqual([1, 0]);

      expect(await getGroupLinksForUserInCabang(registrant.id, fixture.kimiaId, tx)).toEqual([
        { url: "https://chat.whatsapp.com/KimiaGroup1", description: null },
        { url: "https://t.me/kimiapengumuman", description: "Kanal pengumuman" },
      ]);
    });
  });
});
