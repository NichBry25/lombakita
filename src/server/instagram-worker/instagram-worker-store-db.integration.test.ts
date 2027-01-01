// @vitest-environment node

// The daily call count and the claim of a post, against real rows. Every case runs in a transaction
// that is always rolled back, and the transaction is handed to the code as its Database.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import {
  claimInstagramPost,
  finishInstagramPost,
  markInstagramPostReadingFailed,
  releaseInstagramPostClaim,
} from "@/server/instagram-worker/instagram-seen-post-store";
import { reserveWorkerModelCall } from "@/server/instagram-worker/instagram-worker-call-cap";
import { createStaffRepostDraft } from "@/server/reposts/repost-staff-service";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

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

const HOUR_MS = 60 * 60 * 1000;
const T = new Date("2001-02-04T03:00:00Z");
const hoursAfter = (start: Date, hours: number): Date =>
  new Date(start.getTime() + hours * HOUR_MS);

const freshPostId = (): string =>
  Array.from({ length: 17 }, () => Math.floor(Math.random() * 10)).join("");

const postOf = (postId: string) => ({ postId, account: "infolomba", permalink: null });

const seenRowOf = async (tx: Database, postId: string) => {
  const [row] = await tx
    .select()
    .from(schema.instagramSeenPosts)
    .where(eq(schema.instagramSeenPosts.postId, postId));
  return row;
};

const callDayOf = async (tx: Database, wibDate: string) => {
  const [row] = await tx
    .select()
    .from(schema.instagramWorkerCallDays)
    .where(eq(schema.instagramWorkerCallDays.wibDate, wibDate));
  return row;
};

const FINISHED_AS_DRAFT = {
  outcome: "draft_created",
  draftId: null,
  duplicateOfId: null,
  judulKey: "lomba uji",
  organizerKey: "himpunan uji",
  latestCloseAt: null,
  modelCalls: 1,
} as const;

describe.skipIf(skipWithoutDatabase)("the Instagram worker's daily call count", () => {
  it("counts the first request of a WIB day and every next one up to 100, and refuses the 101st", async () => {
    await inRollback(async (tx) => {
      const now = new Date("2001-02-03T20:00:00Z");

      for (let request = 1; request <= 100; request += 1) {
        expect(await reserveWorkerModelCall(tx, now)).toBe(true);
      }
      expect((await callDayOf(tx, "2001-02-04"))?.calls).toBe(100);

      expect(await reserveWorkerModelCall(tx, now)).toBe(false);
      expect((await callDayOf(tx, "2001-02-04"))?.calls).toBe(100);
    });
  });

  it("starts a new count at WIB midnight", async () => {
    await inRollback(async (tx) => {
      await reserveWorkerModelCall(tx, new Date("2001-02-04T16:59:59Z"));
      await reserveWorkerModelCall(tx, new Date("2001-02-04T17:00:00Z"));

      expect((await callDayOf(tx, "2001-02-04"))?.calls).toBe(1);
      expect((await callDayOf(tx, "2001-02-05"))?.calls).toBe(1);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the claim of an Instagram post", () => {
  it("claims a new post once", async () => {
    await inRollback(async (tx) => {
      const postId = freshPostId();

      expect(await claimInstagramPost(tx, postOf(postId), T)).toBe(true);
      const claimed = await seenRowOf(tx, postId);
      expect(claimed).toMatchObject({
        outcome: "in_progress",
        attempts: 0,
        modelCalls: 0,
        claimedAt: T,
        seenAt: T,
      });

      expect(await claimInstagramPost(tx, postOf(postId), T)).toBe(false);
      expect(await seenRowOf(tx, postId)).toEqual(claimed);
    });
  });

  it("never claims a finished post again", async () => {
    await inRollback(async (tx) => {
      const postId = freshPostId();
      await claimInstagramPost(tx, postOf(postId), T);
      await finishInstagramPost(tx, postId, FINISHED_AS_DRAFT);

      expect(await claimInstagramPost(tx, postOf(postId), hoursAfter(T, 3))).toBe(false);
    });
  });

  it("claims a stale in-progress post again after 4 hours, and not before", async () => {
    await inRollback(async (tx) => {
      const postId = freshPostId();
      await claimInstagramPost(tx, postOf(postId), T);

      expect(await claimInstagramPost(tx, postOf(postId), hoursAfter(T, 3))).toBe(false);
      expect(await claimInstagramPost(tx, postOf(postId), hoursAfter(T, 5))).toBe(true);
      expect((await seenRowOf(tx, postId))?.claimedAt).toEqual(hoursAfter(T, 5));
    });
  });

  it("claims a failed post again while it has fewer than 3 attempts, and never with 3", async () => {
    await inRollback(async (tx) => {
      const postId = freshPostId();
      await claimInstagramPost(tx, postOf(postId), T);
      await markInstagramPostReadingFailed(tx, postId, { spendAttempt: true, modelCalls: 1 });
      expect(await seenRowOf(tx, postId)).toMatchObject({
        outcome: "reading_failed",
        attempts: 1,
        modelCalls: 1,
      });

      for (let round = 0; round < 2; round += 1) {
        expect(await claimInstagramPost(tx, postOf(postId), T)).toBe(true);
        await markInstagramPostReadingFailed(tx, postId, { spendAttempt: true, modelCalls: 1 });
      }

      expect(await seenRowOf(tx, postId)).toMatchObject({
        outcome: "reading_failed",
        attempts: 3,
        modelCalls: 3,
      });
      expect(await claimInstagramPost(tx, postOf(postId), T)).toBe(false);
    });
  });

  it("a stop that is not the post's fault marks it failed without spending an attempt", async () => {
    await inRollback(async (tx) => {
      const postId = freshPostId();
      await claimInstagramPost(tx, postOf(postId), T);

      await markInstagramPostReadingFailed(tx, postId, { spendAttempt: false, modelCalls: 1 });

      expect(await seenRowOf(tx, postId)).toMatchObject({
        outcome: "reading_failed",
        attempts: 0,
        modelCalls: 1,
      });
      expect(await claimInstagramPost(tx, postOf(postId), T)).toBe(true);
    });
  });

  it("releasing a claim removes a first claim and returns a retried one to failed", async () => {
    await inRollback(async (tx) => {
      const firstPostId = freshPostId();
      await claimInstagramPost(tx, postOf(firstPostId), T);
      await releaseInstagramPostClaim(tx, firstPostId, 0);
      expect(await seenRowOf(tx, firstPostId)).toBeUndefined();

      const retriedPostId = freshPostId();
      await claimInstagramPost(tx, postOf(retriedPostId), T);
      await markInstagramPostReadingFailed(tx, retriedPostId, {
        spendAttempt: true,
        modelCalls: 1,
      });
      await claimInstagramPost(tx, postOf(retriedPostId), T);
      await releaseInstagramPostClaim(tx, retriedPostId, 1);

      expect(await seenRowOf(tx, retriedPostId)).toMatchObject({
        outcome: "reading_failed",
        attempts: 1,
        modelCalls: 2,
      });
    });
  });

  it("finishing writes the outcome, the links, the keys and the close and adds the calls, only on a claim in progress", async () => {
    await inRollback(async (tx) => {
      const suffix = randomUUID();
      const [operator] = await tx
        .insert(schema.users)
        .values({
          email: `${suffix}@example.test`,
          username: `ops-${suffix}`,
          role: "platform_ops",
          candidateVerifiedAt: new Date(),
        })
        .returning({ id: schema.users.id });
      if (!operator) throw new Error("Operator fixture was not inserted");
      const draft = await createStaffRepostDraft(operator.id, { title: "Lomba Uji" }, tx);
      const postId = freshPostId();
      await claimInstagramPost(tx, postOf(postId), T);
      await markInstagramPostReadingFailed(tx, postId, { spendAttempt: true, modelCalls: 1 });
      await claimInstagramPost(tx, postOf(postId), T);
      const latestCloseAt = new Date("2001-02-10T16:59:00Z");

      const finished = await finishInstagramPost(tx, postId, {
        outcome: "borderline_draft",
        draftId: draft.id,
        duplicateOfId: null,
        judulKey: "lomba uji",
        organizerKey: "",
        latestCloseAt,
        modelCalls: 2,
      });

      expect(finished).toBe(true);
      const finishedRow = await seenRowOf(tx, postId);
      expect(finishedRow).toMatchObject({
        outcome: "borderline_draft",
        draftId: draft.id,
        duplicateOfId: null,
        judulKey: "lomba uji",
        organizerKey: "",
        latestCloseAt,
        modelCalls: 3,
        attempts: 1,
      });

      const finishedAgain = await finishInstagramPost(tx, postId, FINISHED_AS_DRAFT);

      expect(finishedAgain).toBe(false);
      expect(await seenRowOf(tx, postId)).toEqual(finishedRow);
    });
  });
});
