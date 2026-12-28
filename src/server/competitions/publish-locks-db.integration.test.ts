// @vitest-environment node

import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionRegistrations,
  competitions,
  financeFeeDisclosureAcknowledgements,
  financePayments,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";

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

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionEventStartMoved: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

const batchSpies = vi.hoisted(() => ({
  recordCabangEditNotices: vi.fn(async (..._args: unknown[]) => undefined),
  recordCompetitionWideEditNotices: vi.fn(async (..._args: unknown[]) => undefined),
}));

vi.mock("@/server/competitions/cabang-edit-notice-batch", () => batchSpies);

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

import {
  CompetitionError,
  parseCompetitionPatchInput,
} from "@/server/competitions/competition-core";
import { updateCompetitionDraft } from "@/server/competitions/competition-service";
import {
  setCompetitionFee,
  setCompetitionPaymentWindow,
} from "@/server/competitions/competition-fee-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import {
  insertHostedCategory,
  loadHostedCategories,
} from "@/server/competitions/hosted-cabang-store";
import { dateAndTimeOf } from "@/server/reposts/repost-category-store";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import {
  submitManualPaymentProof,
  verifyManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";

beforeEach(() => {
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
  for (const spy of Object.values(batchSpies)) {
    spy.mockClear();
  }
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

// A cabang holds its close to the minute, so the competition close that follows it does too.
const wholeMinute = (instant: number): number => Math.floor(instant / MINUTE_MS) * MINUTE_MS;

const seedFirstCabang = async (tx: Tx, competitionId: string): Promise<void> => {
  const [competition] = await tx
    .select()
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  const paidAmount =
    competition!.feeAmount !== null && competition!.feeAmount > 0 ? competition!.feeAmount : null;
  await insertHostedCategory(
    tx,
    competitionId,
    {
      id: null,
      title: competition!.title,
      registrationEnd: dateAndTimeOf(competition!.registrationEndAt, true),
      submissionDeadline: dateAndTimeOf(competition!.eventEndAt, true),
      audience: [],
      mode: competition!.mode,
      minTeamSize: competition!.minTeamSize,
      maxTeamSize: competition!.maxTeamSize,
      feeState: paidAmount === null ? "free" : "stated",
      feeBasis: null,
      feeWaves: paidAmount === null ? [] : [{ amount: paidAmount, endsOn: null }],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: [],
      description: null,
      minimumParticipantEntries: competition!.minimumParticipantEntries,
      resultAnnouncement: dateAndTimeOf(competition!.resultAnnouncementAt, true),
    },
    0,
  );
};

const firstCabangOf = async (tx: Tx, competitionId: string) => {
  const [first] = await loadHostedCategories(tx, competitionId);
  return first!;
};

const PRICE_REASON = "Biaya pendaftaran tidak dapat diubah setelah lomba terbit.";
const HOUR_MS = 60 * 60 * 1000;

type Seed = {
  ownerId: string;
  institutionId: string;
  competitionId: string;
  slug: string;
  registrationEndAt: Date;
  eventStartAt: Date;
  eventEndAt: Date;
};

const seedCompetition = async (
  tx: Tx,
  input: { status: "draft" | "published"; paid: boolean },
): Promise<Seed> => {
  const id = uniqueSuffix();
  const ownerUsername = `publock_owner_${id}`;
  const [owner] = await tx
    .insert(users)
    .values({
      email: `${ownerUsername}@example.test`,
      username: ownerUsername,
      emailVerified: new Date(),
      role: "recruiter",
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });

  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `publock-inst-${id}`,
      institutionType: "company",
      displayName: `Kunci Terbit ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });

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

  const now = Date.now();
  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `publock-comp-${id}`,
      title: `Lomba kunci ${id}`,
      description: "Deskripsi lomba untuk pengujian.",
      mode: "team",
      minTeamSize: 3,
      maxTeamSize: 4,
      status: input.status,
      ...(input.status === "published" ? { publishedAt: new Date(now) } : {}),
      registrationStartAt: new Date(now - 7 * DAY_MS),
      registrationEndAt: new Date(now + 14 * DAY_MS),
      eventStartAt: new Date(now + 30 * DAY_MS),
      eventEndAt: new Date(now + 31 * DAY_MS),
      resultAnnouncementAt: new Date(now + 40 * DAY_MS),
      allowCancellation: true,
      cancellationCutoffDays: 3,
      feeAmount: input.paid ? 150_000 : null,
      feeCurrency: input.paid ? "IDR" : null,
      paymentWindowDays: 3,
    })
    .returning({
      id: competitions.id,
      slug: competitions.slug,
      registrationEndAt: competitions.registrationEndAt,
      eventStartAt: competitions.eventStartAt,
      eventEndAt: competitions.eventEndAt,
    });
  await tx.insert(schema.competitionContacts).values({
    competitionId: competition!.id,
    name: "Panitia Uji",
    phone: "6281234567890",
    roleLabel: "Panitia",
  });
  await seedFirstCabang(tx, competition!.id);

  return {
    ownerId: owner!.id,
    institutionId: institution!.id,
    competitionId: competition!.id,
    slug: competition!.slug,
    registrationEndAt: competition!.registrationEndAt!,
    eventStartAt: competition!.eventStartAt!,
    eventEndAt: competition!.eventEndAt!,
  };
};

const readStored = async (tx: Tx, competitionId: string) => {
  const [row] = await tx
    .select({
      slug: competitions.slug,
      mode: competitions.mode,
      minTeamSize: competitions.minTeamSize,
      maxTeamSize: competitions.maxTeamSize,
      registrationEndAt: competitions.registrationEndAt,
      eventStartAt: competitions.eventStartAt,
      eventEndAt: competitions.eventEndAt,
      allowCancellation: competitions.allowCancellation,
      cancellationCutoffDays: competitions.cancellationCutoffDays,
      description: competitions.description,
      feeAmount: competitions.feeAmount,
      feeCurrency: competitions.feeCurrency,
      paymentWindowDays: competitions.paymentWindowDays,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return {
    ...row!,
    registrationEndAt: row!.registrationEndAt!.getTime(),
    eventStartAt: row!.eventStartAt!.getTime(),
    eventEndAt: row!.eventEndAt!.getTime(),
  };
};

// Planted directly: the staff freeze lift is what sets it in production, and it is the only state in
// which a published competition may move its registration close.
const markWaitingForDateCheck = async (tx: Tx, competitionId: string): Promise<void> => {
  await tx
    .update(competitions)
    .set({ dateCheckRequiredAt: new Date() })
    .where(eq(competitions.id, competitionId));
};

const startEventYesterday = async (tx: Tx, competitionId: string): Promise<number> => {
  const now = Date.now();
  await tx
    .update(competitions)
    .set({
      registrationStartAt: new Date(now - 40 * DAY_MS),
      registrationEndAt: new Date(now - 30 * DAY_MS),
      eventStartAt: new Date(now - DAY_MS),
      eventEndAt: new Date(now + 2 * DAY_MS),
      resultAnnouncementAt: new Date(now + 10 * DAY_MS),
    })
    .where(eq(competitions.id, competitionId));
  await tx
    .update(schema.competitionCategories)
    .set({
      registrationEndAt: new Date(now - 30 * DAY_MS),
      submissionDeadlineAt: new Date(now + 2 * DAY_MS),
    })
    .where(eq(schema.competitionCategories.competitionId, competitionId));
  return now;
};

// Planted directly: no production path files a registration under a cabang yet.
const fileRegistrationUnderFirstCabang = async (
  tx: Tx,
  competitionId: string,
  registrationId: string,
): Promise<void> => {
  const first = await firstCabangOf(tx, competitionId);
  await tx
    .update(competitionRegistrations)
    .set({ categoryId: first.id })
    .where(eq(competitionRegistrations.id, registrationId));
};

const seedTransferAwaitingReview = async (
  tx: Tx,
  seed: Seed,
): Promise<{ proofId: string; registrationId: string }> => {
  await tx
    .update(competitions)
    .set({ mode: "both", minTeamSize: 1 })
    .where(eq(competitions.id, seed.competitionId));
  await tx
    .update(schema.competitionCategories)
    .set({ mode: "both", minTeamSize: 1 })
    .where(eq(schema.competitionCategories.competitionId, seed.competitionId));
  const id = uniqueSuffix();
  const [candidate] = await tx
    .insert(users)
    .values({
      email: `publock_candidate_${id}@example.test`,
      username: `publock_candidate_${id}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  const registration = await createIndividualRegistration(
    candidate!.id,
    seed.competitionId,
    tx as never,
  );
  await fileRegistrationUnderFirstCabang(tx, seed.competitionId, registration.id);
  const [payment] = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, registration.id));
  const proof = await submitManualPaymentProof(
    {
      paymentId: payment!.id,
      submittedByUserId: candidate!.id,
      r2Key: `payment-proofs/${seed.competitionId}/${payment!.id}/${randomUUID()}`,
      originalFileName: "bukti.jpg",
    },
    tx as never,
  );
  return { proofId: proof.id, registrationId: registration.id };
};

const seedIndividualRegistration = async (tx: Tx, seed: Seed): Promise<string> => {
  await tx
    .update(competitions)
    .set({ mode: "both", minTeamSize: 1 })
    .where(eq(competitions.id, seed.competitionId));
  await tx
    .update(schema.competitionCategories)
    .set({ mode: "both", minTeamSize: 1 })
    .where(eq(schema.competitionCategories.competitionId, seed.competitionId));
  const id = uniqueSuffix();
  const [candidate] = await tx
    .insert(users)
    .values({
      email: `publock_registrant_${id}@example.test`,
      username: `publock_registrant_${id}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  const registration = await createIndividualRegistration(
    candidate!.id,
    seed.competitionId,
    tx as never,
  );
  await fileRegistrationUnderFirstCabang(tx, seed.competitionId, registration.id);
  return registration.id;
};

type StoredCompetition = Awaited<ReturnType<typeof readStored>>;

const countAcknowledgements = async (tx: Tx, competitionId: string): Promise<number> => {
  const [row] = await tx
    .select({ total: count() })
    .from(financeFeeDisclosureAcknowledgements)
    .where(eq(financeFeeDisclosureAcknowledgements.competitionId, competitionId));
  return row!.total;
};

const announcedFields = (): unknown[] =>
  batchSpies.recordCompetitionWideEditNotices.mock.calls.map((args) => args[2]);

const cabangNoticesOf = (): unknown[] =>
  batchSpies.recordCabangEditNotices.mock.calls.map((args) => args[1]);

const refusalOf = async (
  work: Promise<unknown>,
): Promise<{ code: string; httpStatus: number; message: string; fields?: string[] } | null> => {
  try {
    await work;
    return null;
  } catch (error) {
    if (!(error instanceof CompetitionError)) throw error;
    return {
      code: error.code,
      httpStatus: error.httpStatus,
      message: error.message,
      fields: error.details?.fields,
    };
  }
};

const isoShiftedBy = (date: Date, ms: number): string =>
  new Date(date.getTime() + ms).toISOString();

const editVia = (tx: Tx, seed: Seed, payload: Record<string, unknown>) =>
  updateCompetitionDraft(
    seed.ownerId,
    seed.competitionId,
    parseCompetitionPatchInput(payload),
    tx as unknown as Database,
  );

// The competition PATCH no longer takes a cabang-owned field, so a test that changes one writes the
// stored cabang list with that field changed.
const editCabangVia = async (
  tx: Tx,
  seed: Seed,
  change: Partial<Awaited<ReturnType<typeof firstCabangOf>>>,
): Promise<void> => {
  const first = await firstCabangOf(tx, seed.competitionId);
  await setHostedCategoriesForEditor(
    seed.ownerId,
    seed.competitionId,
    { categories: [{ ...first, ...change }] },
    tx as unknown as Database,
  );
};

const moveCloseVia = (tx: Tx, seed: Seed, shiftMs: number) =>
  editCabangVia(tx, seed, {
    registrationEnd: dateAndTimeOf(new Date(seed.registrationEndAt.getTime() + shiftMs), true),
  });

const priceVia = (tx: Tx, seed: Seed, input: Parameters<typeof setCompetitionFee>[2]) =>
  setCompetitionFee(seed.ownerId, seed.competitionId, input, tx as unknown as Database, new Date());

const REFUSED_EDITS: Array<{
  name: string;
  payload: (seed: Seed) => Record<string, unknown>;
  code: string;
  fields: string[];
}> = [
  {
    name: "an earlier event start",
    payload: (seed) => ({ eventStartAt: isoShiftedBy(seed.eventStartAt, -5 * DAY_MS) }),
    code: "competition_post_publish_blocked",
    fields: ["eventStartAt"],
  },
  {
    name: "withdrawal turned off",
    payload: () => ({ allowCancellation: false, cancellationCutoffDays: null }),
    code: "competition_post_publish_blocked",
    fields: ["allowCancellation"],
  },
  {
    name: "a larger cancellation cutoff",
    payload: () => ({ cancellationCutoffDays: 5 }),
    code: "competition_post_publish_blocked",
    fields: ["cancellationCutoffDays"],
  },
  {
    name: "a new slug",
    payload: (seed) => ({ slug: `${seed.slug}-baru` }),
    code: "competition_post_publish_blocked",
    fields: ["slug"],
  },
];

const ANNOUNCED_EDITS: Array<{
  name: string;
  payload: (seed: Seed) => Record<string, unknown>;
  field: string;
  stored: (seed: Seed) => Partial<StoredCompetition>;
  plantBeforeEdit?: (tx: Tx, seed: Seed) => Promise<void>;
}> = [
  {
    name: "an earlier event end before the event starts",
    payload: (seed) => ({ eventEndAt: isoShiftedBy(seed.eventEndAt, -12 * HOUR_MS) }),
    field: "eventEndAt",
    stored: (seed) => ({ eventEndAt: seed.eventEndAt.getTime() - 12 * HOUR_MS }),
    plantBeforeEdit: async (tx, seed) => {
      await tx
        .update(schema.competitionCategories)
        .set({ submissionDeadlineAt: new Date(seed.eventEndAt.getTime() - 12 * HOUR_MS) })
        .where(eq(schema.competitionCategories.competitionId, seed.competitionId));
    },
  },
  {
    name: "a smaller cancellation cutoff",
    payload: () => ({ cancellationCutoffDays: 1 }),
    field: "cancellationCutoffDays",
    stored: () => ({ cancellationCutoffDays: 1 }),
  },
  {
    name: "a new description",
    payload: () => ({ description: "Deskripsi baru untuk peserta." }),
    field: "description",
    stored: () => ({ description: "Deskripsi baru untuk peserta." }),
  },
];

describe.skipIf(skipWithoutDatabase)("an edit to a published competition", () => {
  it.each(REFUSED_EDITS)("refuses $name and writes nothing", async ({ payload, code, fields }) => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: false });
      const before = await readStored(tx, seed.competitionId);

      const refusal = await refusalOf(editVia(tx, seed, payload(seed)));

      expect({
        refusal,
        stored: await readStored(tx, seed.competitionId),
        announced: announcedFields(),
      }).toEqual({
        refusal: { code, httpStatus: 422, message: expect.any(String), fields },
        stored: before,
        announced: [],
      });
    });
  });

  it.each(ANNOUNCED_EDITS)(
    "saves and announces $name",
    async ({ payload, field, stored, plantBeforeEdit }) => {
      await inRollback(async (tx) => {
        const seed = await seedCompetition(tx, { status: "published", paid: false });
        await plantBeforeEdit?.(tx, seed);
        const before = await readStored(tx, seed.competitionId);

        await editVia(tx, seed, payload(seed));

        expect({
          stored: await readStored(tx, seed.competitionId),
          announced: announcedFields(),
        }).toEqual({
          stored: { ...before, ...stored(seed) },
          announced: [[field]],
        });
      });
    },
  );

  it("a published lomba may clear its description and its registrants are told", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: false });
      await seedIndividualRegistration(tx, seed);

      await editVia(tx, seed, { description: "" });

      expect({
        description: (await readStored(tx, seed.competitionId)).description,
        announced: announcedFields(),
      }).toEqual({ description: "", announced: [["description"]] });
    });
  });

  it("a later event start tells every registrant the new date once", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: false });
      await seedIndividualRegistration(tx, seed);
      await tx
        .update(competitions)
        .set({ eventEndAt: new Date(seed.eventStartAt.getTime() + 3 * DAY_MS) })
        .where(eq(competitions.id, seed.competitionId));
      await tx
        .update(schema.competitionCategories)
        .set({ submissionDeadlineAt: new Date(seed.eventStartAt.getTime() + 2 * DAY_MS) })
        .where(eq(schema.competitionCategories.competitionId, seed.competitionId));
      const before = await readStored(tx, seed.competitionId);
      const newStart = new Date(seed.eventStartAt.getTime() + DAY_MS);

      await editVia(tx, seed, { eventStartAt: newStart.toISOString() });

      expect({
        stored: await readStored(tx, seed.competitionId),
        startMovedCalls: enqueueSpies.enqueueCompetitionEventStartMoved.mock.calls,
        announced: announcedFields(),
      }).toEqual({
        stored: { ...before, eventStartAt: newStart.getTime() },
        startMovedCalls: [
          [{ competitionId: seed.competitionId, newEventStartAtIso: newStart.toISOString() }],
        ],
        announced: [],
      });
    });
  });

  it("a later event start with a new description announces the description in the edit notice", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: false });
      await seedIndividualRegistration(tx, seed);
      const newStart = new Date(seed.eventStartAt.getTime() + 12 * HOUR_MS);

      await editVia(tx, seed, {
        eventStartAt: newStart.toISOString(),
        description: "Deskripsi baru untuk peserta.",
      });

      expect({
        startMovedCalls: enqueueSpies.enqueueCompetitionEventStartMoved.mock.calls.length,
        announced: announcedFields(),
      }).toEqual({ startMovedCalls: 1, announced: [["description"]] });
    });
  });

  it("keeps every edit on a draft, those publishing locks included", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "draft", paid: false });
      const before = await readStored(tx, seed.competitionId);

      await editCabangVia(tx, seed, {
        mode: "both",
        maxTeamSize: 3,
        registrationEnd: dateAndTimeOf(
          new Date(seed.registrationEndAt.getTime() - 4 * DAY_MS),
          true,
        ),
      });
      await editVia(tx, seed, {
        slug: `${seed.slug}-baru`,
        eventStartAt: isoShiftedBy(seed.eventStartAt, -5 * DAY_MS),
        allowCancellation: false,
        cancellationCutoffDays: null,
      });

      const cabang = await firstCabangOf(tx, seed.competitionId);
      expect({
        stored: await readStored(tx, seed.competitionId),
        cabang: {
          mode: cabang.mode,
          minTeamSize: cabang.minTeamSize,
          maxTeamSize: cabang.maxTeamSize,
        },
        announced: announcedFields(),
        announcedCabang: cabangNoticesOf(),
      }).toEqual({
        stored: {
          ...before,
          slug: `${seed.slug}-baru`,
          registrationEndAt: wholeMinute(seed.registrationEndAt.getTime() - 4 * DAY_MS),
          eventStartAt: seed.eventStartAt.getTime() - 5 * DAY_MS,
          allowCancellation: false,
          cancellationCutoffDays: null,
        },
        cabang: { mode: "both", minTeamSize: 1, maxTeamSize: 3 },
        announced: [],
        announcedCabang: [],
      });
    });
  });

  it("keeps a raised team minimum and a larger cutoff on a draft", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "draft", paid: false });
      const before = await readStored(tx, seed.competitionId);

      await editCabangVia(tx, seed, { minTeamSize: 4 });
      await editVia(tx, seed, { cancellationCutoffDays: 5 });

      const cabang = await firstCabangOf(tx, seed.competitionId);
      expect({
        stored: await readStored(tx, seed.competitionId),
        cabangMinTeamSize: cabang.minTeamSize,
        announced: announcedFields(),
        announcedCabang: cabangNoticesOf(),
      }).toEqual({
        stored: {
          ...before,
          registrationEndAt: wholeMinute(before.registrationEndAt),
          cancellationCutoffDays: 5,
        },
        cabangMinTeamSize: 4,
        announced: [],
        announcedCabang: [],
      });
    });
  });

  it("refuses an earlier event end once the event has started, and writes nothing", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: false });
      const now = await startEventYesterday(tx, seed.competitionId);
      const before = await readStored(tx, seed.competitionId);

      const refusal = await refusalOf(
        editVia(tx, seed, { eventEndAt: new Date(now + DAY_MS).toISOString() }),
      );

      expect({
        refusal,
        stored: await readStored(tx, seed.competitionId),
        announced: announcedFields(),
      }).toEqual({
        refusal: {
          code: "competition_post_publish_blocked",
          httpStatus: 422,
          message: expect.any(String),
          fields: ["eventEndAt"],
        },
        stored: before,
        announced: [],
      });
    });
  });

  it("saves and announces a later event end after the event has started", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: false });
      const now = await startEventYesterday(tx, seed.competitionId);
      const before = await readStored(tx, seed.competitionId);

      await editVia(tx, seed, { eventEndAt: new Date(now + 3 * DAY_MS).toISOString() });

      expect({
        stored: await readStored(tx, seed.competitionId),
        announced: announcedFields(),
      }).toEqual({
        stored: { ...before, eventEndAt: now + 3 * DAY_MS },
        announced: [["eventEndAt"]],
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)(
  "a later registration close while a transfer awaits verification",
  () => {
    it("waits for the transfer before extending the close, and writes nothing", async () => {
      await inRollback(async (tx) => {
        const seed = await seedCompetition(tx, { status: "published", paid: true });
        await seedTransferAwaitingReview(tx, seed);
        await markWaitingForDateCheck(tx, seed.competitionId);
        const before = await readStored(tx, seed.competitionId);

        const refusal = await refusalOf(moveCloseVia(tx, seed, 4 * DAY_MS));

        expect({
          refusal,
          stored: await readStored(tx, seed.competitionId),
          announced: announcedFields(),
          announcedCabang: cabangNoticesOf(),
        }).toEqual({
          refusal: {
            code: "competition_close_waits_for_transfer_review",
            httpStatus: 409,
            message:
              "Pendaftaran belum dapat diperpanjang karena masih ada bukti transfer yang menunggu verifikasi. Verifikasi atau tolak bukti transfer itu terlebih dahulu, lalu simpan lagi.",
            fields: ["categories.0.registrationEnd"],
          },
          stored: before,
          announced: [],
          announcedCabang: [],
        });
      });
    });

    it("extends the close once the transfer is verified, and announces it", async () => {
      await inRollback(async (tx) => {
        const seed = await seedCompetition(tx, { status: "published", paid: true });
        const { proofId } = await seedTransferAwaitingReview(tx, seed);
        await verifyManualPaymentProof(seed.institutionId, seed.ownerId, proofId, tx as never);
        await markWaitingForDateCheck(tx, seed.competitionId);
        const before = await readStored(tx, seed.competitionId);
        const cabang = await firstCabangOf(tx, seed.competitionId);

        await moveCloseVia(tx, seed, 4 * DAY_MS);

        expect({
          stored: await readStored(tx, seed.competitionId),
          announced: announcedFields(),
          announcedCabang: cabangNoticesOf(),
        }).toEqual({
          stored: {
            ...before,
            registrationEndAt: wholeMinute(seed.registrationEndAt.getTime() + 4 * DAY_MS),
          },
          announced: [],
          announcedCabang: [
            {
              competitionId: seed.competitionId,
              categoryId: cabang.id,
              changedFields: ["registrationEndAt"],
            },
          ],
        });
      });
    });

    it("extends the close when the only transfer under review is on a zero-gross payment, and announces it", async () => {
      await inRollback(async (tx) => {
        const seed = await seedCompetition(tx, { status: "published", paid: true });
        const { registrationId } = await seedTransferAwaitingReview(tx, seed);
        await markWaitingForDateCheck(tx, seed.competitionId);
        await tx
          .update(financePayments)
          .set({ grossAmount: 0, institutionNetAmount: 0 })
          .where(eq(financePayments.competitionRegistrationId, registrationId));
        const before = await readStored(tx, seed.competitionId);
        const cabang = await firstCabangOf(tx, seed.competitionId);

        const refusal = await refusalOf(moveCloseVia(tx, seed, 4 * DAY_MS));

        expect({
          refusal,
          stored: await readStored(tx, seed.competitionId),
          announced: announcedFields(),
          announcedCabang: cabangNoticesOf(),
        }).toEqual({
          refusal: null,
          stored: {
            ...before,
            registrationEndAt: wholeMinute(seed.registrationEndAt.getTime() + 4 * DAY_MS),
          },
          announced: [],
          announcedCabang: [
            {
              competitionId: seed.competitionId,
              categoryId: cabang.id,
              changedFields: ["registrationEndAt"],
            },
          ],
        });
      });
    });

    it("extends the close when a transfer awaits review on another competition, and announces it", async () => {
      await inRollback(async (tx) => {
        const seed = await seedCompetition(tx, { status: "published", paid: true });
        await markWaitingForDateCheck(tx, seed.competitionId);
        const other = await seedCompetition(tx, { status: "published", paid: true });
        await seedTransferAwaitingReview(tx, other);
        const before = await readStored(tx, seed.competitionId);
        const cabang = await firstCabangOf(tx, seed.competitionId);

        const refusal = await refusalOf(moveCloseVia(tx, seed, 4 * DAY_MS));

        expect({
          refusal,
          stored: await readStored(tx, seed.competitionId),
          announced: announcedFields(),
          announcedCabang: cabangNoticesOf(),
        }).toEqual({
          refusal: null,
          stored: {
            ...before,
            registrationEndAt: wholeMinute(seed.registrationEndAt.getTime() + 4 * DAY_MS),
          },
          announced: [],
          announcedCabang: [
            {
              competitionId: seed.competitionId,
              categoryId: cabang.id,
              changedFields: ["registrationEndAt"],
            },
          ],
        });
      });
    });
  },
);

describe.skipIf(skipWithoutDatabase)("the price of a published competition", () => {
  it("refuses a new price on a published competition and writes nothing", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: true });
      const before = await readStored(tx, seed.competitionId);

      const refusal = await refusalOf(
        priceVia(tx, seed, {
          feeAmount: 200_000,
          feeCurrency: "IDR",
          feeDisclosureAcknowledged: true,
        }),
      );

      expect({
        refusal,
        stored: await readStored(tx, seed.competitionId),
        acknowledgements: await countAcknowledgements(tx, seed.competitionId),
        announced: announcedFields(),
      }).toEqual({
        refusal: {
          code: "competition_fee_locked_after_publish",
          httpStatus: 409,
          message: PRICE_REASON,
          fields: ["feeAmount"],
        },
        stored: before,
        acknowledgements: 0,
        announced: [],
      });
    });
  });

  it("refuses clearing the fee of a published competition and writes nothing", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: true });
      const before = await readStored(tx, seed.competitionId);

      const refusal = await refusalOf(priceVia(tx, seed, { feeAmount: 0, feeCurrency: null }));

      expect({
        refusal,
        stored: await readStored(tx, seed.competitionId),
        acknowledgements: await countAcknowledgements(tx, seed.competitionId),
        announced: announcedFields(),
      }).toEqual({
        refusal: {
          code: "competition_fee_locked_after_publish",
          httpStatus: 409,
          message: PRICE_REASON,
          fields: ["feeAmount", "feeCurrency"],
        },
        stored: before,
        acknowledgements: 0,
        announced: [],
      });
    });
  });

  it("refuses a new currency on a published competition and writes nothing", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: true });
      const before = await readStored(tx, seed.competitionId);

      const refusal = await refusalOf(
        priceVia(tx, seed, {
          feeAmount: 150_000,
          feeCurrency: "USD",
          feeDisclosureAcknowledged: true,
        }),
      );

      expect({
        refusal,
        stored: await readStored(tx, seed.competitionId),
        acknowledgements: await countAcknowledgements(tx, seed.competitionId),
        announced: announcedFields(),
      }).toEqual({
        refusal: {
          code: "competition_fee_locked_after_publish",
          httpStatus: 409,
          message: PRICE_REASON,
          fields: ["feeCurrency"],
        },
        stored: before,
        acknowledgements: 0,
        announced: [],
      });
    });
  });

  it("refuses a first price on a free published competition and writes nothing", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: false });
      const before = await readStored(tx, seed.competitionId);

      const refusal = await refusalOf(
        priceVia(tx, seed, {
          feeAmount: 150_000,
          feeCurrency: "IDR",
          feeDisclosureAcknowledged: true,
        }),
      );

      expect({
        refusal,
        stored: await readStored(tx, seed.competitionId),
        acknowledgements: await countAcknowledgements(tx, seed.competitionId),
        announced: announcedFields(),
      }).toEqual({
        refusal: {
          code: "competition_fee_locked_after_publish",
          httpStatus: 409,
          message: PRICE_REASON,
          fields: ["feeAmount", "feeCurrency"],
        },
        stored: before,
        acknowledgements: 0,
        announced: [],
      });
    });
  });

  it("still moves the payment window of a published competition and announces it", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: true });
      const before = await readStored(tx, seed.competitionId);

      await setCompetitionPaymentWindow(
        seed.ownerId,
        seed.competitionId,
        5,
        tx as unknown as Database,
      );

      expect({
        stored: await readStored(tx, seed.competitionId),
        announced: announcedFields(),
      }).toEqual({
        stored: { ...before, paymentWindowDays: 5 },
        announced: [["paymentWindowDays"]],
      });
    });
  });

  it("refuses the unchanged price of a published competition with a new window through the price path, and writes nothing", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "published", paid: true });
      const before = await readStored(tx, seed.competitionId);

      const refusal = await refusalOf(
        priceVia(tx, seed, {
          feeAmount: 150_000,
          feeCurrency: "IDR",
          paymentWindowDays: 5,
          feeDisclosureAcknowledged: true,
        }),
      );

      expect({
        refusal,
        stored: await readStored(tx, seed.competitionId),
        acknowledgements: await countAcknowledgements(tx, seed.competitionId),
        announced: announcedFields(),
      }).toEqual({
        refusal: {
          code: "competition_field_owned_by_category",
          httpStatus: 409,
          message: "Pengaturan ini diatur per cabang. Ubah lewat bagian Cabang lomba.",
          fields: ["feeAmount"],
        },
        stored: before,
        acknowledgements: 0,
        announced: [],
      });
    });
  });

  it("refuses a price on a draft that holds a cabang, and writes nothing", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "draft", paid: false });
      const before = await readStored(tx, seed.competitionId);

      const refusal = await refusalOf(
        priceVia(tx, seed, {
          feeAmount: 150_000,
          feeCurrency: "IDR",
          feeDisclosureAcknowledged: true,
        }),
      );

      expect({
        refusal,
        stored: await readStored(tx, seed.competitionId),
        acknowledgements: await countAcknowledgements(tx, seed.competitionId),
        announced: announcedFields(),
      }).toEqual({
        refusal: {
          code: "competition_field_owned_by_category",
          httpStatus: 409,
          message: "Pengaturan ini diatur per cabang. Ubah lewat bagian Cabang lomba.",
          fields: ["feeAmount"],
        },
        stored: before,
        acknowledgements: 0,
        announced: [],
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the price of a draft that still holds a candidate", () => {
  it("refuses a new price on a draft that still holds a registration, and writes nothing", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, { status: "draft", paid: false });
      const id = uniqueSuffix();
      const [candidate] = await tx
        .insert(users)
        .values({
          email: `publock_candidate_${id}@example.test`,
          username: `publock_candidate_${id}`,
          candidateVerifiedAt: new Date(),
        })
        .returning({ id: users.id });
      const first = await firstCabangOf(tx, seed.competitionId);
      await tx.insert(competitionRegistrations).values({
        competitionId: seed.competitionId,
        categoryId: first.id,
        studentId: candidate!.id,
        registrationType: "individual",
      });
      const before = await readStored(tx, seed.competitionId);

      const refusal = await refusalOf(
        priceVia(tx, seed, {
          feeAmount: 150_000,
          feeCurrency: "IDR",
          feeDisclosureAcknowledged: true,
        }),
      );

      expect({
        refusal,
        stored: await readStored(tx, seed.competitionId),
        acknowledgements: await countAcknowledgements(tx, seed.competitionId),
        announced: announcedFields(),
      }).toEqual({
        refusal: {
          code: "competition_fee_blocked_active_registrations",
          httpStatus: 409,
          message:
            "Biaya pendaftaran tidak dapat diubah karena lomba ini masih memiliki pendaftar aktif. Hubungi tim Lombakita.",
          fields: ["feeAmount", "feeCurrency"],
        },
        stored: before,
        acknowledgements: 0,
        announced: [],
      });
    });
  });
});
