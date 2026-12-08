// @vitest-environment node
//
// THE MINIMUM OF A PUBLISHED CABANG, THROUGH THE REAL ROUTES, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route, and a published competition is reached through the publish route. Every test
// runs inside a transaction that is always rolled back.
//
// Rows that no production path reaches are written directly and named where they are: a close in
// the past, a confirmed cabang, a cancelled cabang and a host whose trust staff removed.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitions,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  pendingCabangEditNotices,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";

const DATABASE_URL = TEST_DATABASE_URL;
const client = DATABASE_URL ? postgres(DATABASE_URL, { max: 1 }) : null;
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

const batchControl = vi.hoisted(() => ({ fail: false }));

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
  enqueueTeamInvitationDispatch: vi.fn(),
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

vi.mock("@/server/competitions/cabang-edit-notice-batch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/competitions/cabang-edit-notice-batch")>();
  return {
    ...actual,
    recordCabangEditNotices: async (
      ...args: Parameters<typeof actual.recordCabangEditNotices>
    ): Promise<void> => {
      if (batchControl.fail) throw new Error("notice row refused");
      return actual.recordCabangEditNotices(...args);
    },
    recordCompetitionWideEditNotices: async (
      ...args: Parameters<typeof actual.recordCompetitionWideEditNotices>
    ): Promise<void> => {
      if (batchControl.fail) throw new Error("notice row refused");
      return actual.recordCompetitionWideEditNotices(...args);
    },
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

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  },
}));

import {
  GET as getCategoriesRoute,
  PUT as putCategoriesRoute,
} from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  batchControl.fail = false;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

// ── Dates ────────────────────────────────────────────────────────────────────────────────────
// Every date is counted from one WIB day 90 days ahead, so the suite never runs past its own dates.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

const R = wibInstantOf(0, "10:00");

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Host = {
  ownerId: string;
  institutionId: string;
  institutionSlug: string;
};

const seedUser = async (tx: Database, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `mincorr_${label}_${id}@example.test`,
      username: `mincorr_${label}_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  return user!.id;
};

const seedHost = async (tx: Database): Promise<Host> => {
  const id = uniqueSuffix();
  const ownerId = await seedUser(tx, "owner");
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `mincorr-inst-${id}`,
      institutionType: "company",
      displayName: `Minimum ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: ownerId,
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
  return { ownerId, institutionId: institution!.id, institutionSlug: institution!.slug };
};

// A draft that passes today's publish checklist, created through the production path.
const createDraft = async (tx: Database, host: Host): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title: "Olimpiade Sains Nasional",
      description: "Deskripsi kompetisi untuk pengujian.",
      slug: null,
      topics: ["essay", "debate"],
      mode: "individual",
      registrationStartAt: new Date(Date.now() + DAY_MS),
      registrationEndAt: R,
      eventStartAt: wibInstantOf(5, "10:00"),
      eventEndAt: wibInstantOf(7, "10:00"),
      resultAnnouncementAt: wibInstantOf(9, "10:00"),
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

// ── Routes ───────────────────────────────────────────────────────────────────────────────────

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

type ErrorBody = { code?: string; message?: string; details?: { fields?: string[] } };

const errorOf = (answer: Answer): ErrorBody => (answer.body.error as ErrorBody | undefined) ?? {};

const stageActor = (tx: Database, actorUserId: string): void => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
};

type CabangRequest = Record<string, unknown>;

const putCategories = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categories: CabangRequest[],
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await putCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify({ categories }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const getCategories = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await getCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const publish = async (tx: Database, host: Host, competitionId: string): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const shownTerms = await shownFeeTermsOf(tx, host.institutionId, competitionId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
        body: JSON.stringify({ feeDisclosureAcknowledged: false, ...shownTerms }),
      },
    ),
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
  );
  return answerOf(response);
};

// ── Cabang builders and readers ──────────────────────────────────────────────────────────────

type StoredCabang = CabangRequest & { id: string };

const newCabang = (title: string, overrides: CabangRequest = {}): CabangRequest => ({
  title,
  registrationEnd: { date: dateAfter(3), time: null },
  submissionDeadline: { date: dateAfter(6), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncement: { date: dateAfter(10), time: null },
  ...overrides,
});

const withChange = (cabang: StoredCabang, change: CabangRequest): CabangRequest => ({
  ...cabang,
  ...change,
});

// A draft with Biologi (free, individual, no minimum) and Fisika (team of 2 to 4, minimum 3), both
// complete and both closing in the future.
const draftWithTwoCabang = async (
  tx: Database,
  host: Host,
): Promise<{ competitionId: string; biologi: StoredCabang; fisika: StoredCabang }> => {
  const competitionId = await createDraft(tx, host);
  const firstAnswer = await getCategories(tx, host.ownerId, competitionId);
  const [first] = firstAnswer.body.categories as StoredCabang[];
  const saved = await putCategories(tx, host.ownerId, competitionId, [
    {
      ...first!,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(1), time: null } }),
    },
    newCabang("Fisika", {
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 4,
      minimumParticipantEntries: 3,
    }),
  ]);
  expect(saved.status).toBe(200);
  const categories = saved.body.categories as StoredCabang[];
  return { competitionId, biologi: categories[0]!, fisika: categories[1]! };
};

const publishedWithTwoCabang = async (tx: Database, host: Host) => {
  const draft = await draftWithTwoCabang(tx, host);
  const published = await publish(tx, host, draft.competitionId);
  expect(published.status).toBe(200);
  return { ...draft, host };
};

const minimumsOf = (tx: Database, competitionId: string) =>
  tx
    .select({
      id: competitionCategories.id,
      minimumParticipantEntries: competitionCategories.minimumParticipantEntries,
    })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));

const pendingEditsOf = (tx: Database, competitionId: string) =>
  tx
    .select({
      categoryId: pendingCabangEditNotices.categoryId,
      changedFields: pendingCabangEditNotices.changedFields,
    })
    .from(pendingCabangEditNotices)
    .where(eq(pendingCabangEditNotices.competitionId, competitionId))
    .orderBy(asc(pendingCabangEditNotices.categoryId));

// ── Rows written directly, because no production path reaches them ─────────────────────────────

// A close one hour in the past. The competition's own registration start moves three days back so
// the rest of a save stays in order.
const plantClosedCabang = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
): Promise<void> => {
  await tx
    .update(competitions)
    .set({ registrationStartAt: new Date(Date.now() - 3 * DAY_MS) })
    .where(eq(competitions.id, competitionId));
  await tx
    .update(competitionCategories)
    .set({ registrationEndAt: new Date(Date.now() - HOUR_MS), registrationEndHasTime: true })
    .where(eq(competitionCategories.id, categoryId));
};

const closeOf = async (tx: Database, categoryId: string): Promise<Date> => {
  const [row] = await tx
    .select({ registrationEndAt: competitionCategories.registrationEndAt })
    .from(competitionCategories)
    .where(eq(competitionCategories.id, categoryId));
  return row!.registrationEndAt!;
};

const plantConfirmedCabang = async (tx: Database, categoryId: string): Promise<void> => {
  const close = await closeOf(tx, categoryId);
  await tx
    .update(competitionCategories)
    .set({ participationConfirmedAt: new Date(close.getTime() + DAY_MS) })
    .where(eq(competitionCategories.id, categoryId));
};

const plantCancelledCabang = async (tx: Database, categoryId: string): Promise<void> => {
  const close = await closeOf(tx, categoryId);
  await tx
    .update(competitionCategories)
    .set({
      cancelledAt: new Date(close.getTime() + DAY_MS),
      cancellationReason: "insufficient_participants",
    })
    .where(eq(competitionCategories.id, categoryId));
};

// Staff remove host trust through a screen this file does not touch.
const plantHostTrustRemoval = async (tx: Database, userId: string): Promise<void> => {
  await tx.update(users).set({ hostTrustRemovedAt: new Date() }).where(eq(users.id, userId));
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

const MINIMUM_SENTENCE =
  "Minimum peserta hanya bisa diturunkan, dan hanya sebelum pendaftaran cabang ditutup.";

const lowerFisikaRequest = async (
  tx: Database,
  seed: { host: Host; competitionId: string },
): Promise<CabangRequest[]> => {
  const read = await getCategories(tx, seed.host.ownerId, seed.competitionId);
  const [biologi, fisika] = read.body.categories as StoredCabang[];
  return [biologi!, withChange(fisika!, { minimumParticipantEntries: 2 })];
};

describe.skipIf(skipWithoutDatabase)("the minimum of a published cabang", () => {
  it("a lowered minimum is saved and fed to the batch", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, biologi, fisika } = await publishedWithTwoCabang(
        tx,
        await seedHost(tx),
      );

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { minimumParticipantEntries: 2 }),
      ]);

      const answered = answer.body.categories as Array<{
        id: string;
        minimumParticipantEntries: number | null;
      }>;
      expect(answer.status).toBe(200);
      expect(await minimumsOf(tx, competitionId)).toEqual([
        { id: biologi.id, minimumParticipantEntries: null },
        { id: fisika.id, minimumParticipantEntries: 2 },
      ]);
      expect(answered.find((cabang) => cabang.id === fisika.id)!.minimumParticipantEntries).toBe(2);
      expect(await pendingEditsOf(tx, competitionId)).toEqual([
        { categoryId: fisika.id, changedFields: ["minimumParticipantEntries"] },
      ]);
    });
  });

  it.each([
    ["is raised", "fisika", 4, 1],
    ["is emptied", "fisika", null, 1],
    ["is given to a cabang that had none", "biologi", 2, 0],
  ] as const)(
    "refuses a minimum that %s with 422, leaves the minimum unchanged and records nothing",
    async (_label, cabangName, requested, position) => {
      await inRollback(async (tx) => {
        const seed = await publishedWithTwoCabang(tx, await seedHost(tx));
        const before = await minimumsOf(tx, seed.competitionId);
        const target = seed[cabangName];
        const others = [seed.biologi, seed.fisika].filter((cabang) => cabang.id !== target.id);
        const requestList =
          position === 0
            ? [withChange(target, { minimumParticipantEntries: requested }), ...others]
            : [...others, withChange(target, { minimumParticipantEntries: requested })];

        const answer = await putCategories(tx, seed.host.ownerId, seed.competitionId, requestList);

        expect({
          status: answer.status,
          code: errorOf(answer).code,
          message: errorOf(answer).message,
          fields: errorOf(answer).details?.fields,
          minimums: await minimumsOf(tx, seed.competitionId),
          pending: await pendingEditsOf(tx, seed.competitionId),
        }).toEqual({
          status: 422,
          code: "competition_field_immutable",
          message: MINIMUM_SENTENCE,
          fields: [`categories.${position}.minimumParticipantEntries`],
          minimums: before,
          pending: [],
        });
      });
    },
  );

  it("an unchanged minimum does not stop another edit", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, biologi, fisika } = await publishedWithTwoCabang(
        tx,
        await seedHost(tx),
      );

      const answer = await putCategories(tx, host.ownerId, competitionId, [
        biologi,
        withChange(fisika, { description: "Deskripsi baru." }),
      ]);

      expect(answer.status).toBe(200);
      expect(await pendingEditsOf(tx, competitionId)).toEqual([
        { categoryId: fisika.id, changedFields: ["description"] },
      ]);
    });
  });

  it("a lowered minimum is refused after the close", async () => {
    await inRollback(async (tx) => {
      const seed = await publishedWithTwoCabang(tx, await seedHost(tx));
      await plantClosedCabang(tx, seed.competitionId, seed.fisika.id);
      const requestList = await lowerFisikaRequest(tx, seed);

      const answer = await putCategories(tx, seed.host.ownerId, seed.competitionId, requestList);

      expect({
        status: answer.status,
        code: errorOf(answer).code,
        message: errorOf(answer).message,
        minimums: await minimumsOf(tx, seed.competitionId),
        pending: await pendingEditsOf(tx, seed.competitionId),
      }).toEqual({
        status: 422,
        code: "competition_field_immutable",
        message: MINIMUM_SENTENCE,
        minimums: [
          { id: seed.biologi.id, minimumParticipantEntries: null },
          { id: seed.fisika.id, minimumParticipantEntries: 3 },
        ],
        pending: [],
      });
    });
  });

  it("a lowered minimum is refused on a confirmed cabang before its close", async () => {
    await inRollback(async (tx) => {
      const seed = await publishedWithTwoCabang(tx, await seedHost(tx));
      await plantConfirmedCabang(tx, seed.fisika.id);
      const requestList = await lowerFisikaRequest(tx, seed);

      const answer = await putCategories(tx, seed.host.ownerId, seed.competitionId, requestList);

      expect({
        status: answer.status,
        code: errorOf(answer).code,
        message: errorOf(answer).message,
        fisikaMinimum: (await minimumsOf(tx, seed.competitionId))[1]!.minimumParticipantEntries,
      }).toEqual({
        status: 422,
        code: "competition_field_immutable",
        message: MINIMUM_SENTENCE,
        fisikaMinimum: 3,
      });
    });
  });

  it("a lowered minimum is refused on a cancelled cabang before its close", async () => {
    await inRollback(async (tx) => {
      const seed = await publishedWithTwoCabang(tx, await seedHost(tx));
      await plantCancelledCabang(tx, seed.fisika.id);
      const requestList = await lowerFisikaRequest(tx, seed);

      const answer = await putCategories(tx, seed.host.ownerId, seed.competitionId, requestList);

      expect({
        status: answer.status,
        code: errorOf(answer).code,
        message: errorOf(answer).message,
        fisikaMinimum: (await minimumsOf(tx, seed.competitionId))[1]!.minimumParticipantEntries,
      }).toEqual({
        status: 422,
        code: "competition_field_immutable",
        message: MINIMUM_SENTENCE,
        fisikaMinimum: 3,
      });
    });
  });

  it("a host whose trust was removed cannot lower a minimum", async () => {
    await inRollback(async (tx) => {
      const seed = await publishedWithTwoCabang(tx, await seedHost(tx));
      await plantHostTrustRemoval(tx, seed.host.ownerId);
      const requestList = await lowerFisikaRequest(tx, seed);

      const answer = await putCategories(tx, seed.host.ownerId, seed.competitionId, requestList);

      expect({
        status: answer.status,
        code: errorOf(answer).code,
        fisikaMinimum: (await minimumsOf(tx, seed.competitionId))[1]!.minimumParticipantEntries,
        pending: await pendingEditsOf(tx, seed.competitionId),
      }).toEqual({
        status: 403,
        code: "competition_public_edit_blocked_trust_removed",
        fisikaMinimum: 3,
        pending: [],
      });
    });
  });

  it("the categories answer lists the cabang whose minimum can still be lowered", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const draft = await draftWithTwoCabang(tx, host);
      const draftRead = await getCategories(tx, host.ownerId, draft.competitionId);

      const published = await publishedWithTwoCabang(tx, host);
      const publishedRead = await getCategories(tx, host.ownerId, published.competitionId);
      const saveAnswer = await putCategories(tx, host.ownerId, published.competitionId, [
        published.biologi,
        withChange(published.fisika, { minimumParticipantEntries: 2 }),
      ]);
      await plantConfirmedCabang(tx, published.fisika.id);
      const confirmedRead = await getCategories(tx, host.ownerId, published.competitionId);

      const closed = await publishedWithTwoCabang(tx, host);
      await plantClosedCabang(tx, closed.competitionId, closed.fisika.id);
      const closedRead = await getCategories(tx, host.ownerId, closed.competitionId);

      expect({
        draft: draftRead.body.minimumLowerableCategoryIds,
        published: publishedRead.body.minimumLowerableCategoryIds,
        savedAnswer: saveAnswer.body.minimumLowerableCategoryIds,
        confirmed: confirmedRead.body.minimumLowerableCategoryIds,
        closed: closedRead.body.minimumLowerableCategoryIds,
      }).toEqual({
        draft: [],
        published: [published.biologi.id, published.fisika.id],
        savedAnswer: [published.biologi.id, published.fisika.id],
        confirmed: [published.biologi.id],
        closed: [closed.biologi.id],
      });
    });
  });
});
