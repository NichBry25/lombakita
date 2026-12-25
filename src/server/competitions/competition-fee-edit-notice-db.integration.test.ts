// @vitest-environment node
//
// THE PENDING EDIT NOTICES OF A FEE OR PAYMENT WINDOW SAVE, THROUGH THE REAL FEE ROUTE, AGAINST A
// REAL POSTGRES. Every test runs inside a transaction that is always rolled back.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitions,
  institutionMemberships,
  institutions,
  pendingCabangEditNotices,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";
import { NEW_INSTITUTION_DEFAULT_STATUS } from "@/server/institution-workspace/institution-service";

const DATABASE_URL = TEST_DATABASE_URL;
const client = DATABASE_URL ? postgres(DATABASE_URL, { max: 1 }) : null;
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

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
}));

const batchControl = vi.hoisted(() => ({ fail: false }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => {
      if (routeState.transaction) return routeState.transaction;
      if (!routeState.testRunStarted) return actual.getDb();
      throw new Error("the fee route read the database outside a test");
    },
  };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) {
      throw new Error("the fee route ran with no session staged");
    }
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  },
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return {
    ...actual,
    enqueueCompetitionSearchSync: vi.fn(async () => ({})),
    enqueueCompetitionEdited: vi.fn(async () => ({})),
  };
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

import { PATCH, PUT } from "@/app/api/v1/competitions/[competitionId]/fee/route";
import { insertHostedCategory } from "@/server/competitions/hosted-cabang-store";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  batchControl.fail = false;
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}-${seq++}`;

type Pricing = { feeAmount: number | null; feeCurrency: string | null; paymentWindowDays: number };

const PAID: Pricing = { feeAmount: 150_000, feeCurrency: "IDR", paymentWindowDays: 3 };

const FREE: Pricing = { feeAmount: null, feeCurrency: null, paymentWindowDays: 3 };

type Fixture = {
  institutionId: string;
  competitionId: string;
  ownerUserId: string;
  cabangId: string;
};

const seedUser = async (tx: Tx): Promise<string> => {
  const id = uniqueSuffix();
  const [row] = await tx
    .insert(users)
    .values({
      email: `fee_notice_${id}@example.test`,
      username: `fee_notice_${id}`,
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  return row!.id;
};

const insertCabangOf = async (
  tx: Tx,
  competitionId: string,
  title: string,
  pricing: Pricing,
): Promise<string> => {
  const stated = pricing.feeAmount !== null;
  return insertHostedCategory(
    tx,
    competitionId,
    {
      id: null,
      title,
      registrationEnd: { date: "2027-02-15", time: null },
      submissionDeadline: { date: "2027-03-10", time: null },
      audience: ["umum"],
      mode: "individual",
      minTeamSize: null,
      maxTeamSize: null,
      feeState: stated ? "stated" : "free",
      feeBasis: null,
      feeWaves: stated ? [{ amount: pricing.feeAmount!, endsOn: null }] : [],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: ["essay"],
      description: null,
      minimumParticipantEntries: null,
      resultAnnouncement: { date: "2027-03-20", time: null },
    },
    0,
  );
};

// A competition of one cabang that matches its pricing, as the fee window tests seed it.
const seedCompetition = async (
  tx: Tx,
  pricing: Pricing,
  status: "draft" | "published",
): Promise<Fixture> => {
  const id = uniqueSuffix();

  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `fee-notice-inst-${id}`,
      institutionType: "company",
      displayName: `Fee Notice Fixture ${id}`,
      status: NEW_INSTITUTION_DEFAULT_STATUS,
      verificationStatus: "pending_verification",
    })
    .returning({ id: institutions.id });

  const ownerUserId = await seedUser(tx);
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: ownerUserId,
    membershipRole: "institution_owner",
    status: "active",
  });

  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `fee-notice-comp-${id}`,
      title: `Fee Notice Fixture ${id}`,
      description: "",
      mode: "individual",
      status,
      feeAmount: pricing.feeAmount,
      feeCurrency: pricing.feeCurrency,
      paymentWindowDays: pricing.paymentWindowDays,
    })
    .returning({ id: competitions.id });
  await tx.insert(schema.competitionContacts).values({
    competitionId: competition!.id,
    name: "Panitia Uji",
    phone: "6281234567890",
    roleLabel: "Panitia",
  });
  const cabangId = await insertCabangOf(tx, competition!.id, `Fee Notice Fixture ${id}`, pricing);

  return { institutionId: institution!.id, competitionId: competition!.id, ownerUserId, cabangId };
};

const sendFeeRequest = async (
  handler: typeof PATCH,
  method: "PATCH" | "PUT",
  tx: Tx,
  actorUserId: string,
  competitionId: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> => {
  routeState.transaction = tx as unknown as Database;
  routeState.actorUserId = actorUserId;

  const request = new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/fee`, {
    method,
    headers: { "content-type": "application/json", "x-expected-user-id": actorUserId },
    body: JSON.stringify(body),
  });
  const response = await handler(request, { params: Promise.resolve({ competitionId }) });
  const responseBody = (await response.json()) as Record<string, unknown>;
  return { status: response.status, body: responseBody };
};

const patchWindowViaRoute = (
  tx: Tx,
  actorUserId: string,
  competitionId: string,
  body: Record<string, unknown>,
) => sendFeeRequest(PATCH, "PATCH", tx, actorUserId, competitionId, body);

const putFeeViaRoute = (
  tx: Tx,
  actorUserId: string,
  competitionId: string,
  body: Record<string, unknown>,
) => sendFeeRequest(PUT, "PUT", tx, actorUserId, competitionId, body);

const statusOf = (work: Promise<{ status: number }>): Promise<number | "threw"> =>
  work.then(
    (answer) => answer.status,
    () => "threw" as const,
  );

const readStoredPricing = async (tx: Tx, competitionId: string): Promise<Pricing> => {
  const [row] = await tx
    .select({
      feeAmount: competitions.feeAmount,
      feeCurrency: competitions.feeCurrency,
      paymentWindowDays: competitions.paymentWindowDays,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!;
};

const pendingEditsOf = (tx: Tx, competitionId: string) =>
  tx
    .select({
      categoryId: pendingCabangEditNotices.categoryId,
      changedFields: pendingCabangEditNotices.changedFields,
    })
    .from(pendingCabangEditNotices)
    .where(eq(pendingCabangEditNotices.competitionId, competitionId))
    .orderBy(asc(pendingCabangEditNotices.categoryId));

describe.skipIf(skipWithoutDatabase)("the pending notices of a fee or window save", () => {
  it("a payment window change on a published competition records paymentWindowDays for its cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedCompetition(tx, PAID, "published");

      const { status } = await patchWindowViaRoute(tx, fixture.ownerUserId, fixture.competitionId, {
        paymentWindowDays: 5,
      });

      expect(status).toBe(200);
      expect(await pendingEditsOf(tx, fixture.competitionId)).toEqual([
        { categoryId: fixture.cabangId, changedFields: ["paymentWindowDays"] },
      ]);
    });
  });

  it("a fee save that moves the window on a published competition records it", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedCompetition(tx, FREE, "published");

      const { status } = await putFeeViaRoute(tx, fixture.ownerUserId, fixture.competitionId, {
        feeAmount: 0,
        feeCurrency: null,
        paymentWindowDays: 5,
      });

      expect(status).toBe(200);
      expect(await pendingEditsOf(tx, fixture.competitionId)).toEqual([
        { categoryId: fixture.cabangId, changedFields: ["paymentWindowDays"] },
      ]);
    });
  });

  it("a fee save on a draft records nothing", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedCompetition(tx, FREE, "draft");

      const { status } = await putFeeViaRoute(tx, fixture.ownerUserId, fixture.competitionId, {
        feeAmount: 0,
        feeCurrency: null,
        paymentWindowDays: 5,
      });

      expect(status).toBe(200);
      expect(await pendingEditsOf(tx, fixture.competitionId)).toEqual([]);
    });
  });

  it("a payment window change whose notice row cannot be written is not applied", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedCompetition(tx, PAID, "published");
      batchControl.fail = true;

      const outcome = await statusOf(
        patchWindowViaRoute(tx, fixture.ownerUserId, fixture.competitionId, {
          paymentWindowDays: 5,
        }),
      );

      batchControl.fail = false;
      expect(outcome).not.toBe(200);
      expect((await readStoredPricing(tx, fixture.competitionId)).paymentWindowDays).toBe(3);
      expect(await pendingEditsOf(tx, fixture.competitionId)).toEqual([]);
    });
  });

  it("a fee save whose notice row cannot be written is not applied", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedCompetition(tx, FREE, "published");
      batchControl.fail = true;

      const outcome = await statusOf(
        putFeeViaRoute(tx, fixture.ownerUserId, fixture.competitionId, {
          feeAmount: 0,
          feeCurrency: null,
          paymentWindowDays: 5,
        }),
      );

      batchControl.fail = false;
      expect(outcome).not.toBe(200);
      expect((await readStoredPricing(tx, fixture.competitionId)).paymentWindowDays).toBe(3);
      expect(await pendingEditsOf(tx, fixture.competitionId)).toEqual([]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a fee save that states no price", () => {
  it("is refused and leaves the draft's price as it was", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedCompetition(tx, PAID, "draft");

      const { status, body } = await putFeeViaRoute(
        tx,
        fixture.ownerUserId,
        fixture.competitionId,
        {},
      );

      expect(await readStoredPricing(tx, fixture.competitionId)).toEqual(PAID);
      expect(status).toBe(400);
      expect(body.error).toEqual({
        code: "competition_invalid_value",
        message: "feeAmount must be a number",
        details: { fields: ["feeAmount"] },
      });
    });
  });
});
