// @vitest-environment node
//
// Who may upvote a review, and what the public reads then show, through the real database.
//
// Every test is rollback-wrapped. A review is written by upsertMyReview for a registered
// participant, an upvote is added or removed through the upvote route, and a review is hidden
// through setReviewStatus by a seeded platform_ops account. Only users, the institution, its owner
// and the competition are inserted directly. Every row written in one transaction gets the same
// now(), so a test that needs distinct review times sets created_at after writing.

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionReviewUpvotes,
  competitionReviews,
  competitions,
  institutionAuditLogs,
  institutionMemberships,
  institutions,
  platformOpsAuditLogs,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import {
  DELETE as deleteUpvote,
  PUT as putUpvote,
} from "@/app/api/v1/competitions/[competitionId]/reviews/[reviewId]/upvote/route";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import {
  listPublicReviews,
  listPublicReviewsPage,
  setReviewStatus,
  upsertMyReview,
} from "@/server/competitions/competition-reviews-service";

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueRegistrationConfirmed: vi.fn().mockResolvedValue({}),
}));

// The upvote route reads the pooled connection and the session cookie, and this process has
// neither. Both are staged per request and reset before each test.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: routeState.actorRole },
    } as unknown as AuthenticatedSession;
  },
}));

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  routeState.actorRole = "candidate";
});

const MARKER = "upvote";
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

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

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const daysFromNow = (days: number): Date => new Date(Date.now() + days * DAY_MS);

type Account = { id: string };

const seedAccount = async (
  tx: Tx,
  label: string,
  role: "candidate" | "platform_ops" = "candidate",
): Promise<Account> => {
  const suffix = uniqueSuffix();
  const [row] = await tx
    .insert(users)
    .values({
      email: `${MARKER}-${label}-${suffix}@example.test`,
      username: `${MARKER}_${label}_${suffix}`,
      role,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return { id: row!.id };
};

type World = { competitionId: string };

const seedWorldWithResultsAnnounced = async (tx: Tx): Promise<World> => {
  const suffix = uniqueSuffix();
  const owner = await seedAccount(tx, "own");

  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `${MARKER}-${suffix}`,
      institutionType: "company",
      displayName: `Upvote ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: owner.id,
    membershipRole: "institution_owner",
    status: "active",
  });

  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `${MARKER}-c-${suffix}`,
      title: "Lomba uji",
      status: "published",
      mode: "both",
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationStartAt: daysFromNow(-1),
      registrationEndAt: daysFromNow(30),
      eventStartAt: daysFromNow(60),
      eventEndAt: daysFromNow(61),
      resultAnnouncementAt: new Date(Date.now() - HOUR_MS),
      allowCancellation: true,
      cancellationCutoffDays: 1,
    })
    .returning({ id: competitions.id });
  await plantCabangFromCompetition(tx, competition!.id);

  return { competitionId: competition!.id };
};

type WrittenReview = { writer: Account; reviewId: string };

const writeReview = async (
  tx: Tx,
  world: World,
  label: string,
  stars: number,
): Promise<WrittenReview> => {
  const writer = await seedAccount(tx, label);
  await createIndividualRegistration(writer.id, world.competitionId, tx as never);
  const review = await upsertMyReview(writer.id, world.competitionId, { stars }, tx as never);
  return { writer, reviewId: review.id };
};

const hideReview = async (tx: Tx, reviewId: string): Promise<void> => {
  const ops = await seedAccount(tx, "ops", "platform_ops");
  await setReviewStatus(ops.id, reviewId, "hidden", "uji", tx as never);
};

type UpvoteRequest = {
  method: "PUT" | "DELETE";
  userId: string;
  competitionId: string;
  reviewId: string;
  role?: string;
  expectedUserId?: string;
};

type UpvoteResult = { status: number; code: string | null; upvoted: boolean | null };

const sendUpvoteRequest = async (tx: Tx, request: UpvoteRequest): Promise<UpvoteResult> => {
  routeState.transaction = tx as unknown as Database;
  routeState.actorUserId = request.userId;
  routeState.actorRole = request.role ?? "candidate";
  const { competitionId, reviewId } = request;
  const handler = request.method === "PUT" ? putUpvote : deleteUpvote;
  const response = await handler(
    new Request(
      `http://localhost/api/v1/competitions/${competitionId}/reviews/${reviewId}/upvote`,
      {
        method: request.method,
        headers: { "x-expected-user-id": request.expectedUserId ?? request.userId },
      },
    ),
    { params: Promise.resolve({ competitionId, reviewId }) },
  );
  const payload = (await response.json()) as { error?: { code?: string }; upvoted?: boolean };
  return {
    status: response.status,
    code: payload.error?.code ?? null,
    upvoted: payload.upvoted ?? null,
  };
};

const upvote = (
  tx: Tx,
  voter: Account,
  world: World,
  reviewId: string,
  method: "PUT" | "DELETE" = "PUT",
) =>
  sendUpvoteRequest(tx, { method, userId: voter.id, competitionId: world.competitionId, reviewId });

const upvoteRowsOf = async (tx: Tx, reviewIds: string[]) =>
  tx
    .select({
      reviewId: competitionReviewUpvotes.reviewId,
      userId: competitionReviewUpvotes.userId,
    })
    .from(competitionReviewUpvotes)
    .where(inArray(competitionReviewUpvotes.reviewId, reviewIds));

const setCreatedAt = async (tx: Tx, reviewId: string, createdAt: Date): Promise<void> => {
  await tx.update(competitionReviews).set({ createdAt }).where(eq(competitionReviews.id, reviewId));
};

describe.skipIf(skipWithoutDatabase)("review upvotes (real database)", () => {
  it("a signed-in user upvotes another person's review", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const { reviewId } = await writeReview(tx, world, "writer", 4);
      const voter = await seedAccount(tx, "voter");

      const result = await upvote(tx, voter, world, reviewId);
      const rows = await upvoteRowsOf(tx, [reviewId]);
      const asVoter = await listPublicReviews(world.competitionId, voter.id, 3, tx as never);
      const asVisitor = await listPublicReviews(world.competitionId, null, 3, tx as never);

      expect(result).toEqual({ status: 200, code: null, upvoted: true });
      expect(rows).toEqual([{ reviewId, userId: voter.id }]);
      expect(asVoter.map((review) => [review.upvoteCount, review.upvotedByMe])).toEqual([
        [1, true],
      ]);
      expect(asVisitor.map((review) => [review.upvoteCount, review.upvotedByMe])).toEqual([
        [1, false],
      ]);
    });
  });

  it("the public read marks the review the viewer wrote", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const { writer } = await writeReview(tx, world, "writer", 4);
      const reader = await seedAccount(tx, "reader");

      const asWriter = await listPublicReviews(world.competitionId, writer.id, 3, tx as never);
      const asReader = await listPublicReviews(world.competitionId, reader.id, 3, tx as never);
      const asVisitor = await listPublicReviews(world.competitionId, null, 3, tx as never);

      expect(asWriter.map((review) => review.writtenByMe)).toEqual([true]);
      expect(asReader.map((review) => review.writtenByMe)).toEqual([false]);
      expect(asVisitor.map((review) => review.writtenByMe)).toEqual([false]);
    });
  });

  it("adding an upvote twice keeps one", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const { reviewId } = await writeReview(tx, world, "writer", 4);
      const voter = await seedAccount(tx, "voter");

      const first = await upvote(tx, voter, world, reviewId);
      const second = await upvote(tx, voter, world, reviewId);
      const listed = await listPublicReviews(world.competitionId, voter.id, 3, tx as never);

      expect([first.status, second.status]).toEqual([200, 200]);
      expect(await upvoteRowsOf(tx, [reviewId])).toHaveLength(1);
      expect(listed[0]!.upvoteCount).toBe(1);
    });
  });

  it("taking an upvote back removes it", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const { reviewId } = await writeReview(tx, world, "writer", 4);
      const voter = await seedAccount(tx, "voter");

      await upvote(tx, voter, world, reviewId);
      const removal = await upvote(tx, voter, world, reviewId, "DELETE");
      const listed = await listPublicReviews(world.competitionId, voter.id, 3, tx as never);

      expect(removal).toEqual({ status: 200, code: null, upvoted: false });
      expect(await upvoteRowsOf(tx, [reviewId])).toEqual([]);
      expect(listed[0]!.upvoteCount).toBe(0);
    });
  });

  it("removing an absent upvote changes nothing", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const { reviewId } = await writeReview(tx, world, "writer", 4);
      const voter = await seedAccount(tx, "voter");

      const removal = await upvote(tx, voter, world, reviewId, "DELETE");

      expect(removal).toEqual({ status: 200, code: null, upvoted: false });
      expect(await upvoteRowsOf(tx, [reviewId])).toEqual([]);
    });
  });

  it("the writer's own upvote is refused", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const { writer, reviewId } = await writeReview(tx, world, "writer", 4);

      const result = await upvote(tx, writer, world, reviewId);

      expect(result).toEqual({ status: 403, code: "review_upvote_own", upvoted: null });
      expect(await upvoteRowsOf(tx, [reviewId])).toEqual([]);
    });
  });

  it("a review of another competition answers not found", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const otherWorld = await seedWorldWithResultsAnnounced(tx);
      const { reviewId } = await writeReview(tx, world, "writer", 4);
      const voter = await seedAccount(tx, "voter");

      const added = await upvote(tx, voter, otherWorld, reviewId);
      const removed = await upvote(tx, voter, otherWorld, reviewId, "DELETE");

      expect([added, removed]).toEqual([
        { status: 404, code: "review_not_found", upvoted: null },
        { status: 404, code: "review_not_found", upvoted: null },
      ]);
      expect(await upvoteRowsOf(tx, [reviewId])).toEqual([]);
    });
  });

  it("a hidden review answers not found", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const { reviewId } = await writeReview(tx, world, "writer", 4);
      const firstVoter = await seedAccount(tx, "first");
      const secondVoter = await seedAccount(tx, "second");
      await upvote(tx, firstVoter, world, reviewId);
      await hideReview(tx, reviewId);

      const added = await upvote(tx, secondVoter, world, reviewId);
      const removed = await upvote(tx, firstVoter, world, reviewId, "DELETE");

      expect([added, removed]).toEqual([
        { status: 404, code: "review_not_found", upvoted: null },
        { status: 404, code: "review_not_found", upvoted: null },
      ]);
      expect(await upvoteRowsOf(tx, [reviewId])).toEqual([{ reviewId, userId: firstVoter.id }]);
    });
  });

  it("a review of a competition off the public page answers not found", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const { reviewId } = await writeReview(tx, world, "writer", 4);
      const voter = await seedAccount(tx, "voter");
      await tx
        .update(competitions)
        .set({ deletedAt: new Date() })
        .where(eq(competitions.id, world.competitionId));

      const result = await upvote(tx, voter, world, reviewId);

      expect(result).toEqual({ status: 404, code: "review_not_found", upvoted: null });
      expect(await upvoteRowsOf(tx, [reviewId])).toEqual([]);
    });
  });

  it("a mismatched session header answers 409 and writes nothing", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const { reviewId } = await writeReview(tx, world, "writer", 4);
      const voter = await seedAccount(tx, "voter");
      const someoneElse = await seedAccount(tx, "else");
      const base = { competitionId: world.competitionId, reviewId, userId: voter.id };

      const refusedAdd = await sendUpvoteRequest(tx, {
        ...base,
        method: "PUT",
        expectedUserId: someoneElse.id,
      });
      const rowsAfterRefusedAdd = await upvoteRowsOf(tx, [reviewId]);
      await upvote(tx, voter, world, reviewId);
      const refusedRemoval = await sendUpvoteRequest(tx, {
        ...base,
        method: "DELETE",
        expectedUserId: someoneElse.id,
      });
      const rowsAfterRefusedRemoval = await upvoteRowsOf(tx, [reviewId]);

      expect([refusedAdd, refusedRemoval]).toEqual([
        { status: 409, code: "session_user_mismatch", upvoted: null },
        { status: 409, code: "session_user_mismatch", upvoted: null },
      ]);
      expect(rowsAfterRefusedAdd).toEqual([]);
      expect(rowsAfterRefusedRemoval).toEqual([{ reviewId, userId: voter.id }]);
    });
  });

  it("an operational role upvotes and nothing is audited", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const { reviewId } = await writeReview(tx, world, "writer", 4);
      const ops = await seedAccount(tx, "ops", "platform_ops");
      const countAuditRows = async () => ({
        platformOps: (await tx.select({ id: platformOpsAuditLogs.id }).from(platformOpsAuditLogs))
          .length,
        institution: (await tx.select({ id: institutionAuditLogs.id }).from(institutionAuditLogs))
          .length,
      });
      const auditRowsBefore = await countAuditRows();

      const result = await sendUpvoteRequest(tx, {
        method: "PUT",
        userId: ops.id,
        competitionId: world.competitionId,
        reviewId,
        role: "platform_ops",
      });
      const auditRowsAfter = await countAuditRows();

      expect(result.status).toBe(200);
      expect(await upvoteRowsOf(tx, [reviewId])).toEqual([{ reviewId, userId: ops.id }]);
      expect(auditRowsAfter).toEqual(auditRowsBefore);
    });
  });

  it("the detail page read returns the three most upvoted, ties by newest", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const reviews = {
        a: await writeReview(tx, world, "a", 5),
        b: await writeReview(tx, world, "b", 4.5),
        c: await writeReview(tx, world, "c", 3.5),
        d: await writeReview(tx, world, "d", 2),
        e: await writeReview(tx, world, "e", 1),
      };
      const oldest = Date.now() - 10 * DAY_MS;
      for (const [index, review] of Object.values(reviews).entries()) {
        await setCreatedAt(tx, review.reviewId, new Date(oldest + index * HOUR_MS));
      }
      const onlyVotesForA = await seedAccount(tx, "only-a");
      const second = await seedAccount(tx, "second");
      const third = await seedAccount(tx, "third");
      const fourth = await seedAccount(tx, "fourth");
      const votes: [Account, WrittenReview][] = [
        [onlyVotesForA, reviews.a],
        [second, reviews.a],
        [third, reviews.b],
        [third, reviews.c],
        [second, reviews.e],
        [third, reviews.e],
        [fourth, reviews.e],
      ];
      for (const [voter, review] of votes) {
        await upvote(tx, voter, world, review.reviewId);
      }
      await hideReview(tx, reviews.e.reviewId);

      const listed = await listPublicReviews(world.competitionId, onlyVotesForA.id, 3, tx as never);

      expect(listed.map((review) => review.id)).toEqual([
        reviews.a.reviewId,
        reviews.c.reviewId,
        reviews.b.reviewId,
      ]);
      expect(listed.map((review) => review.upvoteCount)).toEqual([2, 1, 1]);
      expect(listed.map((review) => review.stars)).toEqual([5, 3.5, 4.5]);
      expect(listed.map((review) => review.upvotedByMe)).toEqual([true, false, false]);
    });
  });

  it("the full read pages 20 by upvotes then newest, with the total", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorldWithResultsAnnounced(tx);
      const reviews: WrittenReview[] = [];
      for (let number = 1; number <= 21; number++) {
        reviews.push(await writeReview(tx, world, `r${number}`, 4));
      }
      const hidden = await writeReview(tx, world, "hidden", 1);
      const oldest = Date.now() - 10 * DAY_MS;
      for (const [index, review] of [...reviews, hidden].entries()) {
        await setCreatedAt(tx, review.reviewId, new Date(oldest + index * HOUR_MS));
      }
      await hideReview(tx, hidden.reviewId);
      const voter = await seedAccount(tx, "voter");
      await upvote(tx, voter, world, reviews[0]!.reviewId);

      const firstPage = await listPublicReviewsPage(world.competitionId, null, 1, tx as never);
      const secondPage = await listPublicReviewsPage(world.competitionId, null, 2, tx as never);

      const expectedFirstPage = [reviews[0]!, ...reviews.slice(2).reverse()].map(
        (review) => review.reviewId,
      );
      expect(firstPage.reviews.map((review) => review.id)).toEqual(expectedFirstPage);
      expect(firstPage.total).toBe(21);
      expect(secondPage.reviews.map((review) => review.id)).toEqual([reviews[1]!.reviewId]);
      expect(secondPage.total).toBe(21);
    });
  });
});
