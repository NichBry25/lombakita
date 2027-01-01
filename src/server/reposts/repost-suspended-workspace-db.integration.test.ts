// @vitest-environment node

// The writes a poster makes on a repost that stands under a suspended institution, through the
// exported services against real rows. Every test runs in a transaction that is rolled back. A row is
// written directly only for the seeds of accounts and institutions and for a claim, which no service
// here reaches. A suspension is written as suspendInstitution writes it.

import { randomUUID } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const state = vi.hoisted(() => ({
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  objectBytes: new Map<string, Uint8Array>(),
  presignPut: vi.fn(async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`),
  deleteObject: vi.fn<(fileKey: string) => Promise<void>>(async () => undefined),
  askModel: vi.fn(),
}));

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedPutUrl: state.presignPut,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => state.storedObjects.get(fileKey) ?? null,
  readObjectHead: async (fileKey: string) => state.objectBytes.get(fileKey) ?? new Uint8Array(0),
  deleteObject: state.deleteObject,
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    serverEnv: { ...actual.serverEnv, anthropicApiKey: `sk-ant-${"y".repeat(30)}` },
  };
});

vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class FakeAnthropic extends actual.default {
    constructor(options: ConstructorParameters<typeof actual.default>[0]) {
      super(options);
      Object.assign(this, { messages: { create: state.askModel } });
    }
  }
  return { ...actual, default: FakeAnthropic };
});

vi.mock("@/server/redis/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/redis/rate-limit")>()),
  checkFixedWindowLimitFailClosed: async () => ({ decision: "allowed" }),
}));

import {
  attachCompetitionImage,
  competitionImageKeyPrefix,
  createCompetitionImageUploadGrant,
  removeCompetitionImage,
  reorderCompetitionImages,
} from "@/server/competitions/competition-image-service";
import { markInstitutionSuspended } from "@/server/moderation/moderation-service";
import type { RepostEditor } from "@/server/reposts/repost-access";
import { RepostError } from "@/server/reposts/repost-error";
import { parseRepostInput } from "@/server/reposts/repost-fields";
import { guidebookKeyPrefix } from "@/server/reposts/repost-guidebook-store";
import {
  attachGuidebookFile,
  createGuidebookUploadGrant,
} from "@/server/reposts/repost-guidebook-upload";
import {
  createManualRepostDraft,
  deleteManualRepostDraft,
  getManualRepostDetail,
  publishManualRepost,
  takedownManualRepost,
  updateManualRepost,
} from "@/server/reposts/repost-manual-service";
import {
  createReadingDocumentUploadGrant,
  readingDocumentKeyPrefix,
} from "@/server/reposts/repost-reading-document";
import { readRepostForProposal } from "@/server/reposts/repost-reading-service";
import { createStaffRepostDraft } from "@/server/reposts/repost-staff-service";
import { loadHouseWorkspaceId } from "@/server/reposts/repost-store";

const DAY_MS = 24 * 60 * 60 * 1000;
const PDF_UPLOAD = { contentType: "application/pdf", sizeBytes: 3000 };
const IMAGE_UPLOAD = { contentType: "image/png", sizeBytes: 2000 };
const PNG_BYTES = new Uint8Array(
  await sharp({ create: { width: 1, height: 1, channels: 3, background: "#ffffff" } })
    .png()
    .toBuffer(),
);

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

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

const modelReply = () => ({
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify({ cabang: [], reading_checks: [] }) }],
  usage: { input_tokens: 1200, output_tokens: 300 },
});

beforeEach(() => {
  vi.clearAllMocks();
  state.storedObjects.clear();
  state.objectBytes.clear();
  state.askModel.mockResolvedValue(modelReply());
});

const freshPart = (): string => randomUUID().slice(0, 8);

const dayFromNow = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

// An elevated account is the one fact isPublishTrustSatisfied reads for an institution the account
// runs.
const seedUser = async (tx: Database, label: string, role: "candidate" | "platform_ops") => {
  const suffix = freshPart();
  const now = new Date();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Nama ${label} ${suffix}`,
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role,
      emailVerified: now,
      candidateVerifiedAt: now,
      recruiterVerifiedAt: now,
      recruiterVerificationTier: "elevated" as const,
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

const seedOwnedInstitution = async (tx: Database, ownerId: string): Promise<string> => {
  const [row] = await tx
    .insert(schema.institutions)
    .values({
      displayName: `Himpunan ${freshPart()}`,
      slug: `ruang-${freshPart()}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  if (!row) throw new Error("No institution row");
  await tx
    .insert(schema.institutionMemberships)
    .values({ institutionId: row.id, userId: ownerId, membershipRole: "institution_owner" });
  return row.id;
};

const completeFields = () => ({
  title: `Lomba Uji Penangguhan ${freshPart()}`,
  organizerWebsiteUrl: "https://himpunan.example",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Ketua" }],
  categories: [
    {
      title: "Cabang Olimpiade",
      registrationEnd: { date: dayFromNow(10), time: null },
      audience: ["sma_smk"],
      mode: "individual",
      feeState: "free",
      topics: ["olympiad"],
      registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
      location: "online",
    },
  ],
});

const createDraft = async (
  tx: Database,
  poster: RepostEditor,
  institutionId: string,
): Promise<string> => {
  const input = parseRepostInput(completeFields());
  const draft = await createManualRepostDraft(poster, input, institutionId, tx);
  return draft.id;
};

const createPublished = async (
  tx: Database,
  poster: RepostEditor,
  institutionId: string,
): Promise<string> => {
  const competitionId = await createDraft(tx, poster, institutionId);
  await publishManualRepost(poster, competitionId, tx);
  return competitionId;
};

const storeImage = (competitionId: string): string => {
  const fileKey = `${competitionImageKeyPrefix(competitionId)}${randomUUID()}.png`;
  state.storedObjects.set(fileKey, { sizeBytes: 2000, contentType: "image/png" });
  state.objectBytes.set(fileKey, PNG_BYTES);
  return fileKey;
};

const attachTwoImages = async (
  tx: Database,
  poster: RepostEditor,
  competitionId: string,
): Promise<string[]> => {
  const actor = { kind: "poster", editor: poster } as const;
  const first = await attachCompetitionImage(actor, competitionId, storeImage(competitionId), tx);
  const second = await attachCompetitionImage(actor, competitionId, storeImage(competitionId), tx);
  return [first.id, second.id];
};

// An owner of an institution with three manual reposts posted as it: a draft with two pictures, a
// published one nobody claimed and a claimed one with two pictures. Nothing is suspended yet.
const seedInstitutionReposts = async (tx: Database) => {
  const ownerId = await seedUser(tx, "pemilik", "candidate");
  const poster: RepostEditor = { userId: ownerId, role: "candidate" };
  const actor = { kind: "poster", editor: poster } as const;
  const institutionId = await seedOwnedInstitution(tx, ownerId);

  const draftId = await createDraft(tx, poster, institutionId);
  const draftImageIds = await attachTwoImages(tx, poster, draftId);
  const publishedId = await createPublished(tx, poster, institutionId);
  const claimedId = await createPublished(tx, poster, institutionId);
  const claimedImageIds = await attachTwoImages(tx, poster, claimedId);
  await tx
    .update(schema.competitions)
    .set({ claimedAt: new Date() })
    .where(eq(schema.competitions.id, claimedId));

  return {
    poster,
    actor,
    institutionId,
    draftId,
    draftImageIds,
    publishedId,
    claimedId,
    claimedImageIds,
  };
};

const suspend = async (tx: Database, institutionId: string): Promise<void> => {
  await markInstitutionSuspended(tx as Tx, institutionId, "Laporan penipuan.", new Date());
};

// An owner of an institution whose own draft stands in the house workspace.
const seedOwnerWithHouseDraft = async (tx: Database) => {
  const ownerId = await seedUser(tx, "pemilik", "candidate");
  const poster: RepostEditor = { userId: ownerId, role: "candidate" };
  const institutionId = await seedOwnedInstitution(tx, ownerId);
  const input = parseRepostInput(completeFields());
  const draft = await createManualRepostDraft(poster, input, null, tx);
  return { poster, institutionId, draftId: draft.id };
};

const competitionIdsOfPoster = async (tx: Database, posterUserId: string): Promise<string[]> => {
  const rows = await tx
    .select({ id: schema.competitions.id })
    .from(schema.competitions)
    .where(eq(schema.competitions.createdByUserId, posterUserId));
  return rows.map((row) => row.id);
};

// ── What is read back ────────────────────────────────────────────────────────────────────────

const rowsOf = async (tx: Database, competitionId: string) => ({
  competition: await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId)),
  categories: await tx
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position)),
  images: await tx
    .select()
    .from(schema.competitionImages)
    .where(eq(schema.competitionImages.competitionId, competitionId))
    .orderBy(asc(schema.competitionImages.position)),
  guidebookFiles: await tx
    .select()
    .from(schema.repostGuidebookFiles)
    .where(eq(schema.repostGuidebookFiles.competitionId, competitionId)),
});

const failureOf = (action: Promise<unknown>): Promise<unknown> =>
  action.then(
    () => null,
    (error: unknown) => error,
  );

const expectSuspendedRefusal = (failure: unknown): void => {
  expect(failure).toBeInstanceOf(RepostError);
  expect(failure).toMatchObject({ code: "repost_institution_suspended", httpStatus: 409 });
};

const expectPostAsRefused = (failure: unknown): void => {
  expect(failure).toBeInstanceOf(RepostError);
  expect(failure).toMatchObject({ code: "repost_post_as_refused", httpStatus: 403 });
};

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("a repost under a suspended institution (real database)", () => {
  it("refuses a text change", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedInstitutionReposts(tx);
      await suspend(tx, seeded.institutionId);
      const input = parseRepostInput({ title: "Judul Baru" });

      for (const competitionId of [seeded.publishedId, seeded.claimedId]) {
        const before = await rowsOf(tx, competitionId);

        const failure = await failureOf(
          updateManualRepost(seeded.poster, competitionId, input, tx),
        );

        expectSuspendedRefusal(failure);
        expect(await rowsOf(tx, competitionId)).toEqual(before);
      }
    });
  });

  it("refuses a text change of a taken-down repost by naming the suspension", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedInstitutionReposts(tx);
      await takedownManualRepost(seeded.poster, seeded.publishedId, tx);
      await suspend(tx, seeded.institutionId);
      const input = parseRepostInput({ title: "Judul Baru" });

      const failure = await failureOf(
        updateManualRepost(seeded.poster, seeded.publishedId, input, tx),
      );

      expectSuspendedRefusal(failure);
    });
  });

  it("refuses publishing a draft", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedInstitutionReposts(tx);
      await suspend(tx, seeded.institutionId);
      const before = await rowsOf(tx, seeded.draftId);

      const failure = await failureOf(publishManualRepost(seeded.poster, seeded.draftId, tx));

      expectSuspendedRefusal(failure);
      expect(await rowsOf(tx, seeded.draftId)).toEqual(before);
    });
  });

  it("refuses attaching, removing and reordering a picture", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedInstitutionReposts(tx);
      await suspend(tx, seeded.institutionId);
      const targets = [
        { competitionId: seeded.draftId, imageIds: seeded.draftImageIds },
        { competitionId: seeded.claimedId, imageIds: seeded.claimedImageIds },
      ];

      for (const { competitionId, imageIds } of targets) {
        const before = await rowsOf(tx, competitionId);
        const newKey = storeImage(competitionId);

        const attached = await failureOf(
          attachCompetitionImage(seeded.actor, competitionId, newKey, tx),
        );
        const removed = await failureOf(
          removeCompetitionImage(seeded.actor, competitionId, imageIds[0]!, tx),
        );
        const reordered = await failureOf(
          reorderCompetitionImages(seeded.actor, competitionId, [...imageIds].reverse(), tx),
        );

        expectSuspendedRefusal(attached);
        expectSuspendedRefusal(removed);
        expectSuspendedRefusal(reordered);
        expect(await rowsOf(tx, competitionId)).toEqual(before);
      }
    });
  });

  it("refuses attaching a guidebook file", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedInstitutionReposts(tx);
      await suspend(tx, seeded.institutionId);

      for (const competitionId of [seeded.publishedId, seeded.claimedId]) {
        const fileKey = `${guidebookKeyPrefix(competitionId)}${randomUUID()}.pdf`;
        const bytes = strToU8("%PDF-1.7\n");
        state.storedObjects.set(fileKey, { sizeBytes: bytes.length, contentType: null });
        state.objectBytes.set(fileKey, bytes);
        const before = await rowsOf(tx, competitionId);

        const failure = await failureOf(
          attachGuidebookFile(
            seeded.actor,
            competitionId,
            { fileKey, fileName: "panduan.pdf" },
            tx,
          ),
        );

        expectSuspendedRefusal(failure);
        expect(await rowsOf(tx, competitionId)).toEqual(before);
      }
    });
  });

  it("refuses the three upload addresses", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedInstitutionReposts(tx);
      await suspend(tx, seeded.institutionId);
      const failures: unknown[] = [];

      for (const competitionId of [seeded.publishedId, seeded.claimedId]) {
        const { actor } = seeded;
        failures.push(
          await failureOf(
            createCompetitionImageUploadGrant(actor, competitionId, IMAGE_UPLOAD, tx),
          ),
          await failureOf(createGuidebookUploadGrant(actor, competitionId, PDF_UPLOAD, tx)),
          await failureOf(createReadingDocumentUploadGrant(actor, competitionId, PDF_UPLOAD, tx)),
        );
      }

      expect(state.presignPut).not.toHaveBeenCalled();
      for (const failure of failures) expectSuspendedRefusal(failure);
    });
  });

  it("refuses a reading and deletes its document", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedInstitutionReposts(tx);
      await suspend(tx, seeded.institutionId);

      for (const competitionId of [seeded.publishedId, seeded.claimedId]) {
        const documentKey = `${readingDocumentKeyPrefix(competitionId)}${randomUUID()}.docx`;
        const bytes = zipSync({
          "word/document.xml": strToU8(
            "<w:document><w:body><w:p><w:r><w:t>Biaya pendaftaran gratis</w:t></w:r></w:p></w:body></w:document>",
          ),
        });
        state.storedObjects.set(documentKey, { sizeBytes: bytes.length, contentType: null });
        state.objectBytes.set(documentKey, bytes);
        const body = {
          caption: "Pendaftaran Lomba Uji dibuka",
          documentKey,
          guidebookFiles: [],
          websiteUrl: null,
          sourcePostUrl: null,
        };

        const failure = await failureOf(
          readRepostForProposal(seeded.actor, competitionId, body, tx),
        );

        expect(state.askModel).not.toHaveBeenCalled();
        expectSuspendedRefusal(failure);
        expect(state.deleteObject).toHaveBeenCalledWith(documentKey);
      }
    });
  });

  it("refuses a draft posted as a suspended institution", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedOwnerWithHouseDraft(tx);
      await suspend(tx, seeded.institutionId);
      const input = parseRepostInput(completeFields());

      const failure = await failureOf(
        createManualRepostDraft(seeded.poster, input, seeded.institutionId, tx),
      );

      expectPostAsRefused(failure);
      expect(await competitionIdsOfPoster(tx, seeded.poster.userId)).toEqual([seeded.draftId]);
    });
  });

  it("refuses moving a draft to a suspended institution", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedOwnerWithHouseDraft(tx);
      await suspend(tx, seeded.institutionId);
      const input = parseRepostInput({ title: "Judul Baru" });
      const before = await rowsOf(tx, seeded.draftId);

      const failure = await failureOf(
        updateManualRepost(seeded.poster, seeded.draftId, input, tx, seeded.institutionId),
      );

      expectPostAsRefused(failure);
      expect(await rowsOf(tx, seeded.draftId)).toEqual(before);
    });
  });

  it.each([
    [
      "a text change",
      (tx: Database, poster: RepostEditor, competitionId: string) =>
        updateManualRepost(poster, competitionId, parseRepostInput({ title: "Judul Baru" }), tx),
    ],
    [
      "an upload address of a guidebook",
      (tx: Database, poster: RepostEditor, competitionId: string) =>
        createGuidebookUploadGrant(
          { kind: "poster", editor: poster },
          competitionId,
          PDF_UPLOAD,
          tx,
        ),
    ],
    [
      "an upload address of an image",
      (tx: Database, poster: RepostEditor, competitionId: string) =>
        createCompetitionImageUploadGrant(
          { kind: "poster", editor: poster },
          competitionId,
          IMAGE_UPLOAD,
          tx,
        ),
    ],
    [
      "an upload address of a reading document",
      (tx: Database, poster: RepostEditor, competitionId: string) =>
        createReadingDocumentUploadGrant(
          { kind: "poster", editor: poster },
          competitionId,
          PDF_UPLOAD,
          tx,
        ),
    ],
    [
      "a reading",
      (tx: Database, poster: RepostEditor, competitionId: string) =>
        readRepostForProposal(
          { kind: "poster", editor: poster },
          competitionId,
          {
            caption: "Pendaftaran Lomba Uji dibuka",
            documentKey: null,
            guidebookFiles: [],
            websiteUrl: null,
            sourcePostUrl: null,
          },
          tx,
        ),
    ],
  ])("does not tell an account without edit right of the suspension for %s", async (_, action) => {
    await inRollback(async (tx) => {
      const ownerId = await seedUser(tx, "pemilik", "candidate");
      const institutionId = await seedOwnedInstitution(tx, ownerId);
      const draftId = await createDraft(tx, { userId: ownerId, role: "candidate" }, institutionId);
      await suspend(tx, institutionId);
      const strangerId = await seedUser(tx, "penyusup", "candidate");
      const stranger: RepostEditor = { userId: strangerId, role: "candidate" };

      const failure = await failureOf(action(tx, stranger, draftId));

      expect(failure).toBeInstanceOf(RepostError);
      expect(failure).toMatchObject({ code: "forbidden", httpStatus: 403 });
    });
  });

  it("says in the detail of the form whether the institution is suspended", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedInstitutionReposts(tx);

      const before = await getManualRepostDetail(seeded.poster, seeded.draftId, tx);
      await suspend(tx, seeded.institutionId);
      const after = await getManualRepostDetail(seeded.poster, seeded.draftId, tx);

      expect(before.isWorkspaceSuspended).toBe(false);
      expect(after.isWorkspaceSuspended).toBe(true);
    });
  });

  it("still lets the poster take a repost down and delete a draft", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedInstitutionReposts(tx);
      await suspend(tx, seeded.institutionId);

      await takedownManualRepost(seeded.poster, seeded.publishedId, tx);
      await deleteManualRepostDraft(seeded.poster, seeded.draftId, tx);

      const takenDown = await rowsOf(tx, seeded.publishedId);
      const deleted = await rowsOf(tx, seeded.draftId);
      expect(takenDown.competition[0]?.takenDownAt).toBeInstanceOf(Date);
      expect(deleted.competition[0]?.deletedAt).toBeInstanceOf(Date);
    });
  });

  it("changes nothing for an institution that is not suspended", async () => {
    await inRollback(async (tx) => {
      const seeded = await seedInstitutionReposts(tx);
      const input = parseRepostInput({ title: "Judul Baru" });

      const saved = await updateManualRepost(seeded.poster, seeded.publishedId, input, tx);

      expect(saved.title).toBe("Judul Baru");
    });
  });

  it("leaves staff as they are", async () => {
    await inRollback(async (tx) => {
      const operatorId = await seedUser(tx, "operator", "platform_ops");
      const input = parseRepostInput({ title: `Lomba Uji Staf ${freshPart()}` });
      const draft = await createStaffRepostDraft(operatorId, input, tx);
      await suspend(tx, await loadHouseWorkspaceId(tx));
      const staff = { kind: "staff", userId: operatorId } as const;

      const grant = await createCompetitionImageUploadGrant(staff, draft.id, IMAGE_UPLOAD, tx);

      expect(state.presignPut).toHaveBeenCalledOnce();
      expect(grant.fileKey.startsWith(competitionImageKeyPrefix(draft.id))).toBe(true);
    });
  });
});
