// @vitest-environment node
//
// WHAT THE CONFIRMATION AND THE PAYMENT-VERIFIED NOTICES SAY ABOUT THE GROUP LINK, AGAINST A REAL POSTGRES.
//
// Competitions, cabang, registrations, payments and verdicts are built through the production path,
// so each job payload is the one the production code queued. The processors are then called
// directly with the enqueue module and the email module mocked, and the notification row of each
// recipient is read from the notifications table. No recipient or link resolver is mocked.
//
// Two states have no production path the test can reach, so a plain UPDATE builds them. Each is
// marked where it is built.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  financeFeeRules,
  financePayments,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  notifications,
  pendingCabangEditNotices,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";
import type { PaymentOutcomePayload, RegistrationConfirmedPayload } from "@/server/async/contracts";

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

const enqueueSpies = vi.hoisted(() => ({
  enqueueRegistrationConfirmed: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues, ...enqueueSpies };
});

const emailSpies = vi.hoisted(() => ({
  sendRegistrationConfirmedEmail: vi.fn(),
  sendPaymentOutcomeEmail: vi.fn(),
  sendCompetitionEditedEmail: vi.fn(),
}));

vi.mock("@/server/notifications/notification-email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/notifications/notification-email")>()),
  ...emailSpies,
}));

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

import {
  GET as getCategoriesRoute,
  PUT as putCategoriesRoute,
} from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { POST as registerRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/route";
import { DELETE as cancelRegistrationRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/[registrationId]/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  processCompetitionEditedJob,
  type CompetitionEditedJob,
} from "@/server/async/jobs/competition-edited";
import {
  processPaymentOutcomeJob,
  type PaymentOutcomeJob,
} from "@/server/async/jobs/payment-outcome";
import {
  processRegistrationConfirmedJob,
  type RegistrationConfirmedJob,
} from "@/server/async/jobs/registration-confirmed";
import {
  rejectManualPaymentProof,
  submitManualPaymentProof,
  verifyManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { GroupLink } from "@/lib/competitions/group-links";
import { replaceGroupLinksOfCabang } from "@/server/competitions/hosted-cabang-store";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  for (const spy of [...Object.values(enqueueSpies), ...Object.values(emailSpies)]) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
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
      email: `groupnotice_owner_${id}@example.test`,
      username: `groupnotice_owner_${id}`,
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
      slug: `groupnotice-inst-${id}`,
      institutionType: "company",
      displayName: `Pemberitahuan Grup ${id}`,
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
  const email = `groupnotice_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `groupnotice_${label}_${id}`.toLowerCase(),
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return { id: user!.id, email };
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
  expect(response.status).toBe(200);
};

// ── The competition ──────────────────────────────────────────────────────────────────────────

const LINK_BIOLOGI = "https://chat.whatsapp.com/BiologiGroup1";
const LINK_BIOLOGI_SECOND = "https://chat.whatsapp.com/BiologiGroup2";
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
      mode: "individual",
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
  competitionTitle: string;
  biologiId: string;
  kimiaId: string;
  ekonomiId: string;
};

// Biologi and Kimia are free and individual, Kimia without a link. Ekonomi is individual and
// charges one wave of Rp50.000.
const publishedFixture = async (tx: Database): Promise<Fixture> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const [first] = await getCategoriesOk(tx, host, competitionId);
  const saved = await putCategoriesOk(tx, host, competitionId, [
    {
      id: first!.id,
      ...newCabang("Biologi", { groupLinks: [{ url: LINK_BIOLOGI, description: null }] }),
    },
    newCabang("Kimia"),
    newCabang("Ekonomi", {
      groupLinks: [{ url: LINK_EKONOMI, description: null }],
      feeState: "stated",
      feeWaves: [{ amount: 50_000, endsOn: null }],
    }),
  ]);
  await publishOk(tx, host, competitionId);
  const [competition] = await tx
    .select({ title: competitions.title })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  const idOf = (title: string): string => saved.find((cabang) => cabang.title === title)!.id;
  return {
    host,
    competitionId,
    competitionTitle: competition!.title,
    biologiId: idOf("Biologi"),
    kimiaId: idOf("Kimia"),
    ekonomiId: idOf("Ekonomi"),
  };
};

const saveGroupLinksOfCabang = async (
  tx: Database,
  fixture: Fixture,
  categoryId: string,
  groupLinks: GroupLink[],
): Promise<void> => {
  const stored = await getCategoriesOk(tx, fixture.host, fixture.competitionId);
  await putCategoriesOk(
    tx,
    fixture.host,
    fixture.competitionId,
    stored.map((cabang) => (cabang.id === categoryId ? { ...cabang, groupLinks } : cabang)),
  );
};

const changeLinkOfCabang = (
  tx: Database,
  fixture: Fixture,
  categoryId: string,
  address: string,
): Promise<void> =>
  saveGroupLinksOfCabang(tx, fixture, categoryId, [{ url: address, description: null }]);

const paymentIdOf = async (tx: Database, registrationId: string): Promise<string> => {
  const [payment] = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, registrationId));
  return payment!.id;
};

const sendProof = async (
  tx: Database,
  competitionId: string,
  payer: { id: string },
  registrationId: string,
): Promise<string> => {
  const paymentId = await paymentIdOf(tx, registrationId);
  const proof = await submitManualPaymentProof(
    {
      paymentId,
      submittedByUserId: payer.id,
      r2Key: `payment-proofs/${competitionId}/${paymentId}/${randomUUID()}`,
      originalFileName: "bukti.jpg",
    },
    tx,
  );
  return proof.id;
};

// ── Running the jobs ─────────────────────────────────────────────────────────────────────────

const recordedConfirmation = (registrationId: string): RegistrationConfirmedPayload => {
  const payloads = enqueueSpies.enqueueRegistrationConfirmed.mock.calls
    .map(([payload]) => payload as RegistrationConfirmedPayload)
    .filter((payload) => payload.registrationId === registrationId);
  return payloads.at(-1)!;
};

const recordedOutcome = (
  paymentId: string,
  outcome: PaymentOutcomePayload["outcome"],
): PaymentOutcomePayload => {
  const payloads = enqueueSpies.enqueuePaymentOutcome.mock.calls
    .map(([payload]) => payload as PaymentOutcomePayload)
    .filter((payload) => payload.paymentId === paymentId && payload.outcome === outcome);
  return payloads.at(-1)!;
};

const runConfirmationJob = async (payload: RegistrationConfirmedPayload): Promise<void> => {
  await processRegistrationConfirmedJob({
    id: "job-confirmed",
    data: payload,
  } as unknown as RegistrationConfirmedJob);
};

const runOutcomeJob = async (payload: PaymentOutcomePayload): Promise<void> => {
  await processPaymentOutcomeJob({
    id: "job-outcome",
    data: payload,
  } as unknown as PaymentOutcomeJob);
};

const runCompetitionEditedJob = async (input: {
  competitionId: string;
  categoryId: string;
  changedFields: string[];
}): Promise<void> => {
  const oneMinuteAgo = Date.now() - 60_000;
  await processCompetitionEditedJob({
    id: "job-edited",
    data: { ...input, epoch: oneMinuteAgo },
  } as unknown as CompetitionEditedJob);
};

const inboxBodyOf = async (tx: Database, userId: string, type: string): Promise<string> => {
  const rows = await tx
    .select({ body: notifications.body })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, type)));
  expect(rows).toHaveLength(1);
  return rows[0]!.body;
};

const confirmationEmailGroupLinks = (): unknown => {
  const [call] = emailSpies.sendRegistrationConfirmedEmail.mock.calls;
  return (call![0] as { groupLinks?: GroupLink[] }).groupLinks;
};

const outcomeEmailGroupLinks = (): Record<string, unknown> =>
  Object.fromEntries(
    emailSpies.sendPaymentOutcomeEmail.mock.calls.map(([input]) => [
      (input as { recipientId: string }).recipientId,
      (input as { groupLinks?: GroupLink[] }).groupLinks,
    ]),
  );

const confirmationSentence = (competitionTitle: string): string =>
  `Pendaftaran Anda untuk lomba "${competitionTitle}" telah dikonfirmasi.`;

const verifiedSentence = (payload: PaymentOutcomePayload): string =>
  `Penyelenggara telah memverifikasi pembayaran sebesar ${formatRupiah(payload.owedAmount, payload.currency)}. Pendaftaran Anda aktif.`;

describe.skipIf(skipWithoutDatabase)("the registration confirmation and the group link", () => {
  it("the confirmation of a free cabang carries the link in the inbox row and the email", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "biologi");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.biologiId,
      );

      await runConfirmationJob(recordedConfirmation(registrationId));

      expect({
        inbox: await inboxBodyOf(tx, registrant.id, "registration_confirmed"),
        emailGroupLinks: confirmationEmailGroupLinks(),
      }).toEqual({
        inbox: `${confirmationSentence(fixture.competitionTitle)} Gabung grup peserta: ${LINK_BIOLOGI}`,
        emailGroupLinks: [{ url: LINK_BIOLOGI, description: null }],
      });
    });
  });

  it("the confirmation of a paid cabang before the proof carries no link", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const payer = await seedCandidate(tx, "ekonomi");
      const registrationId = await registerOk(tx, payer, fixture.competitionId, fixture.ekonomiId);

      await runConfirmationJob(recordedConfirmation(registrationId));

      expect({
        inbox: await inboxBodyOf(tx, payer.id, "registration_confirmed"),
        emailGroupLinks: confirmationEmailGroupLinks(),
      }).toEqual({
        inbox: confirmationSentence(fixture.competitionTitle),
        emailGroupLinks: [],
      });
    });
  });

  it("the confirmation of a cabang with no link carries none", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "kimia");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.kimiaId,
      );

      await runConfirmationJob(recordedConfirmation(registrationId));

      expect({
        inbox: await inboxBodyOf(tx, registrant.id, "registration_confirmed"),
        emailGroupLinks: confirmationEmailGroupLinks(),
      }).toEqual({
        inbox: confirmationSentence(fixture.competitionTitle),
        emailGroupLinks: [],
      });
    });
  });

  it("the confirmation reads the link at delivery", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "biologi");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.biologiId,
      );
      const payload = recordedConfirmation(registrationId);

      await changeLinkOfCabang(tx, fixture, fixture.biologiId, LINK_BIOLOGI_SECOND);
      await runConfirmationJob(payload);

      expect({
        inbox: await inboxBodyOf(tx, registrant.id, "registration_confirmed"),
        emailGroupLinks: confirmationEmailGroupLinks(),
      }).toEqual({
        inbox: `${confirmationSentence(fixture.competitionTitle)} Gabung grup peserta: ${LINK_BIOLOGI_SECOND}`,
        emailGroupLinks: [{ url: LINK_BIOLOGI_SECOND, description: null }],
      });
    });
  });

  it("a registration cancelled before the confirmation runs gets no link", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "biologi");
      const registrationId = await registerOk(
        tx,
        registrant,
        fixture.competitionId,
        fixture.biologiId,
      );
      const payload = recordedConfirmation(registrationId);

      await cancelViaRoute(tx, registrant, fixture.competitionId, registrationId);
      await runConfirmationJob(payload);

      expect({
        inbox: await inboxBodyOf(tx, registrant.id, "registration_confirmed"),
        emailGroupLinks: confirmationEmailGroupLinks(),
      }).toEqual({
        inbox: confirmationSentence(fixture.competitionTitle),
        emailGroupLinks: [],
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the payment verdict notice and the group link", () => {
  it("the verified notice of a paid cabang carries the link for the payer", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const payer = await seedCandidate(tx, "ekonomi");
      const registrationId = await registerOk(tx, payer, fixture.competitionId, fixture.ekonomiId);
      const proofId = await sendProof(tx, fixture.competitionId, payer, registrationId);
      await verifyManualPaymentProof(fixture.host.institutionId, fixture.host.ownerId, proofId, tx);
      const payload = recordedOutcome(await paymentIdOf(tx, registrationId), "verified");

      await runOutcomeJob(payload);

      expect({
        inbox: await inboxBodyOf(tx, payer.id, "payment_outcome"),
        emailGroupLinks: outcomeEmailGroupLinks(),
      }).toEqual({
        inbox: `${verifiedSentence(payload)} Gabung grup peserta: ${LINK_EKONOMI}`,
        emailGroupLinks: { [payer.id]: [{ url: LINK_EKONOMI, description: null }] },
      });
    });
  });

  it("a rejected payment never carries the link", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const payer = await seedCandidate(tx, "ekonomi");
      const registrationId = await registerOk(tx, payer, fixture.competitionId, fixture.ekonomiId);
      const proofId = await sendProof(tx, fixture.competitionId, payer, registrationId);
      await rejectManualPaymentProof(
        fixture.host.institutionId,
        fixture.host.ownerId,
        proofId,
        "nominal tidak sesuai",
        true,
        tx,
      );
      const payload = recordedOutcome(await paymentIdOf(tx, registrationId), "rejected");

      await runOutcomeJob(payload);

      const inbox = await inboxBodyOf(tx, payer.id, "payment_outcome");
      expect(inbox).not.toContain("Gabung grup peserta");
      expect(outcomeEmailGroupLinks()).toEqual({ [payer.id]: [] });
    });
  });
});

// ── A paid team cabang ───────────────────────────────────────────────────────────────────────
// Built the way the payment notice recipients suite builds it: the competition and its cabang are
// written directly and the team is formed by hand, then it is submitted, paid and verified through
// the services. The dates are the suite's own and the services are given them.

const T0 = new Date("2026-09-01T03:00:00.000Z");
const VERDICT_AT = new Date("2026-09-02T04:00:00.000Z");

type TeamSeed = {
  organiserUserId: string;
  captainUserId: string;
  memberUserId: string;
  thirdUserId: string;
  thirdMembershipId: string;
  institutionId: string;
  competitionId: string;
  cabangId: string;
  teamId: string;
};

const seedPaidTeamOfThree = async (tx: Database): Promise<TeamSeed> => {
  const suffix = uniqueSuffix();
  const seedUser = async (label: string): Promise<string> => {
    const [row] = await tx
      .insert(users)
      .values({
        email: `groupnotice_${label}_${suffix}@example.test`,
        username: `groupnotice_${label}_${suffix}`,
        candidateVerifiedAt: T0,
      })
      .returning({ id: users.id });
    return row!.id;
  };
  const organiserUserId = await seedUser("organiser");
  const captainUserId = await seedUser("captain");
  const memberUserId = await seedUser("member");
  const thirdUserId = await seedUser("third");

  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `groupnotice-team-${suffix}`,
      institutionType: "company",
      displayName: `Pemberitahuan Tim ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: organiserUserId,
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
    effectiveFrom: new Date("2026-08-01T00:00:00.000Z"),
  });

  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `groupnotice-team-comp-${suffix}`,
      title: `Pemberitahuan Tim ${suffix}`,
      status: "published",
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationStartAt: new Date("2026-08-25T00:00:00.000Z"),
      registrationEndAt: new Date("2026-10-01T00:00:00.000Z"),
      eventStartAt: new Date("2026-11-01T00:00:00.000Z"),
      minimumParticipantEntries: 5,
      allowCancellation: true,
      cancellationCutoffDays: 1,
      feeAmount: 150_000,
      feeCurrency: "IDR",
      paymentWindowDays: 3,
    })
    .returning({ id: competitions.id });
  const cabangId = await plantCabangFromCompetition(tx, competition!.id);

  const [team] = await tx
    .insert(teams)
    .values({
      competitionId: competition!.id,
      categoryId: cabangId,
      captainId: captainUserId,
      name: `Tim ${suffix}`,
      status: "forming",
    })
    .returning({ id: teams.id });
  const memberships = await tx
    .insert(teamMemberships)
    .values([
      { teamId: team!.id, userId: captainUserId, role: "captain", status: "active" },
      { teamId: team!.id, userId: memberUserId, role: "member", status: "active" },
      { teamId: team!.id, userId: thirdUserId, role: "member", status: "active" },
    ])
    .returning({ id: teamMemberships.id, userId: teamMemberships.userId });

  return {
    organiserUserId,
    captainUserId,
    memberUserId,
    thirdUserId,
    thirdMembershipId: memberships.find((row) => row.userId === thirdUserId)!.id,
    institutionId: institution!.id,
    competitionId: competition!.id,
    cabangId,
    teamId: team!.id,
  };
};

describe.skipIf(skipWithoutDatabase)(
  "the payment verdict notice of a team and the group link",
  () => {
    it("the verified notice of a team gives the link to each recipient who passes at delivery and not to one who no longer does", async () => {
      await inRollback(async (tx) => {
        const seed = await seedPaidTeamOfThree(tx);
        // Stand-in: the seed above writes the cabang directly, so the links are set after it.
        await replaceGroupLinksOfCabang(tx, seed.cabangId, [{ url: LINK_TIM, description: null }]);
        const submitted = await submitTeamRegistration(
          seed.captainUserId,
          seed.competitionId,
          seed.teamId,
          tx,
          T0,
        );
        const captainRow = submitted.registrations.find(
          (row) => row.studentId === seed.captainUserId,
        );
        const paymentId = await paymentIdOf(tx, captainRow!.id);
        const proof = await submitManualPaymentProof(
          {
            paymentId,
            submittedByUserId: seed.captainUserId,
            r2Key: `payment-proofs/${seed.competitionId}/${paymentId}/${randomUUID()}`,
            originalFileName: "bukti.jpg",
          },
          tx,
        );
        await verifyManualPaymentProof(
          seed.institutionId,
          seed.organiserUserId,
          proof.id,
          tx,
          VERDICT_AT,
        );
        const memberRow = await tx
          .select({ id: competitionRegistrations.id })
          .from(competitionRegistrations)
          .where(
            and(
              eq(competitionRegistrations.teamId, seed.teamId),
              eq(competitionRegistrations.studentId, seed.memberUserId),
            ),
          );
        expect(memberRow).toHaveLength(1);

        // Stand-in: removeTeamMember refuses a team that is no longer forming, so this is the
        // update it writes.
        await tx
          .update(teamMemberships)
          .set({ status: "removed" })
          .where(eq(teamMemberships.id, seed.thirdMembershipId));
        const payload = recordedOutcome(paymentId, "verified");
        stageActor(tx, seed.organiserUserId);
        await runOutcomeJob(payload);

        const linkLine = ` Gabung grup peserta: ${LINK_TIM}`;
        expect({
          captain: await inboxBodyOf(tx, seed.captainUserId, "payment_outcome"),
          member: await inboxBodyOf(tx, seed.memberUserId, "payment_outcome"),
          third: await inboxBodyOf(tx, seed.thirdUserId, "payment_outcome"),
          emailGroupLinks: outcomeEmailGroupLinks(),
        }).toEqual({
          captain: `${verifiedSentence(payload)}${linkLine}`,
          member: `${verifiedSentence(payload)}${linkLine}`,
          third: verifiedSentence(payload),
          emailGroupLinks: {
            [seed.captainUserId]: [{ url: LINK_TIM, description: null }],
            [seed.memberUserId]: [{ url: LINK_TIM, description: null }],
            [seed.thirdUserId]: [],
          },
        });
      });
    });
  },
);

// ── The edit notice of a group link change ───────────────────────────────────────────────────

const registerVerifiedPayerOfEkonomi = async (
  tx: Database,
  fixture: Fixture,
): Promise<Candidate> => {
  const payer = await seedCandidate(tx, "ekonomi");
  const registrationId = await registerOk(tx, payer, fixture.competitionId, fixture.ekonomiId);
  const proofId = await sendProof(tx, fixture.competitionId, payer, registrationId);
  await verifyManualPaymentProof(fixture.host.institutionId, fixture.host.ownerId, proofId, tx);
  return payer;
};

const registerPendingPayerOfEkonomi = async (
  tx: Database,
  fixture: Fixture,
): Promise<Candidate> => {
  const payer = await seedCandidate(tx, "ekonomi");
  await registerOk(tx, payer, fixture.competitionId, fixture.ekonomiId);
  return payer;
};

const editNoticesOf = async (
  tx: Database,
  userId: string,
): Promise<{ title: string; body: string }[]> =>
  tx
    .select({ title: notifications.title, body: notifications.body })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.type, NOTIFICATION_TYPES.competitionEdited),
      ),
    );

const pendingFieldsOfCabang = async (tx: Database, categoryId: string): Promise<string[][]> => {
  const rows = await tx
    .select({ changedFields: pendingCabangEditNotices.changedFields })
    .from(pendingCabangEditNotices)
    .where(eq(pendingCabangEditNotices.categoryId, categoryId));
  return rows.map((row) => row.changedFields);
};

// One email per recipient: a second call to the same recipient fails the test.
const editEmailCategoriesByRecipient = (): Record<string, unknown> => {
  const entries = emailSpies.sendCompetitionEditedEmail.mock.calls.map(([input]) => [
    (input as { recipientId: string }).recipientId,
    (input as { changeCategories?: string[] }).changeCategories,
  ]);
  const recipientIds = entries.map(([recipientId]) => recipientId);
  expect(new Set(recipientIds).size).toBe(recipientIds.length);
  return Object.fromEntries(entries as [string, unknown][]);
};

const GROUP_LINKS_NOTICE_TITLE = "Lomba diperbarui";

const ekonomiNoticeBody = (competitionTitle: string, parts: string): string =>
  `"${competitionTitle}" · Ekonomi diperbarui oleh penyelenggara. Bagian yang berubah: ${parts}.`;

// A team of three in a paid cabang, its payment verified and its third member's membership removed.
// The links are set with the store, because the seed writes the cabang directly.
const verifiedPaidTeamWithRemovedThird = async (
  tx: Database,
): Promise<{ seed: TeamSeed; competitionTitle: string }> => {
  const seed = await seedPaidTeamOfThree(tx);
  await replaceGroupLinksOfCabang(tx, seed.cabangId, [{ url: LINK_TIM, description: null }]);
  const submitted = await submitTeamRegistration(
    seed.captainUserId,
    seed.competitionId,
    seed.teamId,
    tx,
    T0,
  );
  const captainRow = submitted.registrations.find((row) => row.studentId === seed.captainUserId);
  const paymentId = await paymentIdOf(tx, captainRow!.id);
  const proof = await submitManualPaymentProof(
    {
      paymentId,
      submittedByUserId: seed.captainUserId,
      r2Key: `payment-proofs/${seed.competitionId}/${paymentId}/${randomUUID()}`,
      originalFileName: "bukti.jpg",
    },
    tx,
  );
  await verifyManualPaymentProof(
    seed.institutionId,
    seed.organiserUserId,
    proof.id,
    tx,
    VERDICT_AT,
  );
  await tx
    .update(teamMemberships)
    .set({ status: "removed" })
    .where(eq(teamMemberships.id, seed.thirdMembershipId));
  const [competition] = await tx
    .select({ title: competitions.title })
    .from(competitions)
    .where(eq(competitions.id, seed.competitionId));
  return { seed, competitionTitle: competition!.title };
};

describe.skipIf(skipWithoutDatabase)("the edit notice of a group link change", () => {
  it("a link change reaches a registrant whose payment is verified and not one still pending payment", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const verifiedPayer = await registerVerifiedPayerOfEkonomi(tx, fixture);
      const pendingPayer = await registerPendingPayerOfEkonomi(tx, fixture);

      await saveGroupLinksOfCabang(tx, fixture, fixture.ekonomiId, [
        { url: LINK_EKONOMI, description: null },
        { url: "https://t.me/ekonomibaru", description: null },
      ]);
      const recorded = await pendingFieldsOfCabang(tx, fixture.ekonomiId);
      await runCompetitionEditedJob({
        competitionId: fixture.competitionId,
        categoryId: fixture.ekonomiId,
        changedFields: recorded[0]!,
      });

      expect({
        recorded,
        verifiedPayer: await editNoticesOf(tx, verifiedPayer.id),
        pendingPayer: await editNoticesOf(tx, pendingPayer.id),
        emails: editEmailCategoriesByRecipient(),
      }).toEqual({
        recorded: [["groupLinks"]],
        verifiedPayer: [
          {
            title: GROUP_LINKS_NOTICE_TITLE,
            body: ekonomiNoticeBody(fixture.competitionTitle, "tautan grup"),
          },
        ],
        pendingPayer: [],
        emails: { [verifiedPayer.id]: ["tautan grup"] },
      });
    });
  });

  it("a recipient who may not see the links gets the batch without the link field", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const verifiedPayer = await registerVerifiedPayerOfEkonomi(tx, fixture);
      const pendingPayer = await registerPendingPayerOfEkonomi(tx, fixture);

      await runCompetitionEditedJob({
        competitionId: fixture.competitionId,
        categoryId: fixture.ekonomiId,
        changedFields: ["description", "groupLinks"],
      });

      expect({
        verifiedPayer: await editNoticesOf(tx, verifiedPayer.id),
        pendingPayer: await editNoticesOf(tx, pendingPayer.id),
        emails: editEmailCategoriesByRecipient(),
      }).toEqual({
        verifiedPayer: [
          {
            title: GROUP_LINKS_NOTICE_TITLE,
            body: ekonomiNoticeBody(fixture.competitionTitle, "deskripsi, tautan grup"),
          },
        ],
        pendingPayer: [
          {
            title: GROUP_LINKS_NOTICE_TITLE,
            body: ekonomiNoticeBody(fixture.competitionTitle, "deskripsi"),
          },
        ],
        emails: {
          [verifiedPayer.id]: ["deskripsi", "tautan grup"],
          [pendingPayer.id]: ["deskripsi"],
        },
      });
    });
  });

  it("removing the last link still reaches the registrant whose payment is verified and not the one pending payment", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const verifiedPayer = await registerVerifiedPayerOfEkonomi(tx, fixture);
      const pendingPayer = await registerPendingPayerOfEkonomi(tx, fixture);

      await saveGroupLinksOfCabang(tx, fixture, fixture.ekonomiId, []);
      const recorded = await pendingFieldsOfCabang(tx, fixture.ekonomiId);
      await runCompetitionEditedJob({
        competitionId: fixture.competitionId,
        categoryId: fixture.ekonomiId,
        changedFields: recorded[0]!,
      });

      expect({
        recorded,
        verifiedPayer: await editNoticesOf(tx, verifiedPayer.id),
        pendingPayer: await editNoticesOf(tx, pendingPayer.id),
        emails: editEmailCategoriesByRecipient(),
      }).toEqual({
        recorded: [["groupLinks"]],
        verifiedPayer: [
          {
            title: GROUP_LINKS_NOTICE_TITLE,
            body: ekonomiNoticeBody(fixture.competitionTitle, "tautan grup"),
          },
        ],
        pendingPayer: [],
        emails: { [verifiedPayer.id]: ["tautan grup"] },
      });
    });
  });

  it("a link change reaches nobody in a cancelled cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const registrant = await seedCandidate(tx, "biologi");
      await registerOk(tx, registrant, fixture.competitionId, fixture.biologiId);

      // Planted: the cancel flow also cancels the registrations, and this case needs a confirmed row
      // in a cancelled cabang. The table's checks want a minimum, a reason and a cancellation at or
      // after the close.
      await tx
        .update(competitionCategories)
        .set({
          minimumParticipantEntries: 1,
          cancelledAt: sql`${competitionCategories.registrationEndAt}`,
          cancellationReason: "insufficient_participants",
        })
        .where(eq(competitionCategories.id, fixture.biologiId));
      await runCompetitionEditedJob({
        competitionId: fixture.competitionId,
        categoryId: fixture.biologiId,
        changedFields: ["groupLinks"],
      });

      expect({
        registrant: await editNoticesOf(tx, registrant.id),
        emails: editEmailCategoriesByRecipient(),
      }).toEqual({ registrant: [], emails: {} });

      const kimiaRegistrant = await seedCandidate(tx, "kimia");
      await registerOk(tx, kimiaRegistrant, fixture.competitionId, fixture.kimiaId);
      await runCompetitionEditedJob({
        competitionId: fixture.competitionId,
        categoryId: fixture.kimiaId,
        changedFields: ["groupLinks"],
      });

      expect({
        kimiaRegistrant: await editNoticesOf(tx, kimiaRegistrant.id),
        emails: editEmailCategoriesByRecipient(),
      }).toEqual({
        kimiaRegistrant: [
          {
            title: GROUP_LINKS_NOTICE_TITLE,
            body: `"${fixture.competitionTitle}" · Kimia diperbarui oleh penyelenggara. Bagian yang berubah: tautan grup.`,
          },
        ],
        emails: { [kimiaRegistrant.id]: ["tautan grup"] },
      });
    });
  });

  it("a link change reaches a team's active members and not a removed one", async () => {
    await inRollback(async (tx) => {
      const { seed, competitionTitle } = await verifiedPaidTeamWithRemovedThird(tx);

      stageActor(tx, seed.organiserUserId);
      await runCompetitionEditedJob({
        competitionId: seed.competitionId,
        categoryId: seed.cabangId,
        changedFields: ["groupLinks"],
      });

      const teamNotice = {
        title: GROUP_LINKS_NOTICE_TITLE,
        body: `"${competitionTitle}" diperbarui oleh penyelenggara. Bagian yang berubah: tautan grup.`,
      };
      expect({
        captain: await editNoticesOf(tx, seed.captainUserId),
        member: await editNoticesOf(tx, seed.memberUserId),
        third: await editNoticesOf(tx, seed.thirdUserId),
        emails: editEmailCategoriesByRecipient(),
      }).toEqual({
        captain: [teamNotice],
        member: [teamNotice],
        third: [],
        emails: {
          [seed.captainUserId]: ["tautan grup"],
          [seed.memberUserId]: ["tautan grup"],
        },
      });
    });
  });
});
