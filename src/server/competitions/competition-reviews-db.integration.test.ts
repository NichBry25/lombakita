// @vitest-environment node
//
// Who may rate a competition, and from when, read through the real database.
//
// Every test is rollback-wrapped and seeds through the product's own services: registrations, teams
// and result rows are written by createIndividualRegistration, cancelRegistration, createTeam,
// inviteTeamMember, acceptTeamInvitationForUser, submitTeamRegistration, upsertResultDraft and
// publishResult. Only users, the institution, its owner and the competition are inserted directly.
// The clock is passed in: a test moves it to the time it needs and never waits.

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionRegistrations,
  competitionReviews,
  competitions,
  institutionMemberships,
  institutions,
  users,
} from "@/server/db/schema";
import {
  TEST_DATABASE_URL,
  TEST_DDL_DATABASE_URL,
  skipWithoutDatabase,
} from "@/server/testing/database-url";
import {
  copyCompetitionSettingsToCabang,
  plantCabangFromCompetition,
} from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import { PUT as putMyReview } from "@/app/api/v1/competitions/[competitionId]/reviews/me/route";
import { cancelActiveRegistrationsOfCancelledCompetition } from "@/server/competitions/competition-participation-service";
import {
  cancelRegistration,
  createIndividualRegistration,
} from "@/server/registrations/registration-service";
import {
  acceptTeamInvitationForUser,
  createTeam,
  inviteTeamMember,
} from "@/server/teams/team-service";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";
import { publishResult, upsertResultDraft } from "@/server/participants/result-service";
import {
  getReviewSummary,
  resolveReviewEligibility,
  setReviewStatus,
  upsertMyReview,
} from "@/server/competitions/competition-reviews-service";
import { CompetitionReviewError } from "@/server/competitions/competition-reviews-core";

const enqueueSpies = vi.hoisted(() => ({
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
  enqueueTeamInvitationDispatch: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  ...enqueueSpies,
}));

// The rating route reads the pooled connection and the session cookie, and this process has
// neither. Both are staged per request and reset before each test.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSessionRole: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "candidate" },
    } as unknown as AuthenticatedSession;
  },
}));

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

const MARKER = "rating";
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
// The table owner's connection, so a reading can recreate the rating trigger inside a test.
const ddlClient = TEST_DDL_DATABASE_URL ? postgres(TEST_DDL_DATABASE_URL, { max: 1 }) : null;
const ddlDb = ddlClient ? drizzle(ddlClient, { schema }) : null;

afterAll(async () => {
  await client?.end();
  await ddlClient?.end();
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

const inDdlRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!ddlDb) throw new Error("no ddl database");
  try {
    await ddlDb.transaction(async (tx) => {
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

type Candidate = { id: string; username: string };

const seedCandidate = async (tx: Tx, label: string): Promise<Candidate> => {
  const suffix = uniqueSuffix();
  const username = `${MARKER}_${label}_${suffix}`;
  const [row] = await tx
    .insert(users)
    .values({
      email: `${MARKER}-${label}-${suffix}@example.test`,
      username,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return { id: row!.id, username };
};

type World = {
  institutionId: string;
  ownerId: string;
  ownerMembershipId: string;
  competitionId: string;
};

const seedWorld = async (tx: Tx, resultAnnouncementAt: Date | null): Promise<World> => {
  const suffix = uniqueSuffix();
  const owner = await seedCandidate(tx, "own");

  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `${MARKER}-${suffix}`,
      institutionType: "company",
      displayName: `Rating ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  const institutionId = institution!.id;

  const [membership] = await tx
    .insert(institutionMemberships)
    .values({
      institutionId,
      userId: owner.id,
      membershipRole: "institution_owner",
      status: "active",
    })
    .returning({ id: institutionMemberships.id });

  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId,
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
      resultAnnouncementAt,
      allowCancellation: true,
      cancellationCutoffDays: 1,
    })
    .returning({ id: competitions.id });
  await plantCabangFromCompetition(tx, competition!.id);

  return {
    institutionId,
    ownerId: owner.id,
    ownerMembershipId: membership!.id,
    competitionId: competition!.id,
  };
};

const registerIndividual = async (tx: Tx, world: World, label: string) => {
  const candidate = await seedCandidate(tx, label);
  const registration = await createIndividualRegistration(
    candidate.id,
    world.competitionId,
    tx as never,
  );
  return { candidate, registrationId: registration.id };
};

type RegisteredTeam = { captain: Candidate; mate: Candidate; captainRegistrationId: string };

const registerTeamOfTwo = async (tx: Tx, world: World): Promise<RegisteredTeam> => {
  const captain = await seedCandidate(tx, "cap");
  const mate = await seedCandidate(tx, "mate");
  const team = await createTeam(
    captain.id,
    world.competitionId,
    { name: `Tim ${uniqueSuffix()}` },
    tx as never,
  );
  const invitation = await inviteTeamMember(
    captain.id,
    team.id,
    { invitedIdentifier: mate.username },
    tx as never,
  );
  await acceptTeamInvitationForUser(invitation.id, mate.id, tx as never);
  const submitted = await submitTeamRegistration(
    captain.id,
    world.competitionId,
    team.id,
    tx as never,
  );
  const captainRow = submitted.registrations.find((row) => row.studentId === captain.id);
  return { captain, mate, captainRegistrationId: captainRow!.id };
};

// Drafts and publishes through the product, and returns the publish moment the product wrote.
const publishResultOf = async (tx: Tx, world: World, registrationId: string): Promise<Date> => {
  await upsertResultDraft(
    world.institutionId,
    world.competitionId,
    registrationId,
    world.ownerId,
    { resultLabel: "Juara 1", resultNotes: null },
    tx as never,
  );
  const published = await publishResult(
    world.institutionId,
    world.competitionId,
    registrationId,
    world.ownerId,
    world.ownerMembershipId,
    tx as never,
  );
  return published.publishedAt;
};

// A cancelled competition keeps no live registration, so the registrations are cancelled by the
// same function the cancellation services call.
const cancelCompetitionForFraud = async (tx: Tx, world: World): Promise<void> => {
  const cancelledAt = new Date();
  await tx
    .update(competitions)
    .set({ cancelledAt, cancellationReason: "fraud" })
    .where(eq(competitions.id, world.competitionId));
  await copyCompetitionSettingsToCabang(tx, world.competitionId);
  await cancelActiveRegistrationsOfCancelledCompetition(tx, world.competitionId, cancelledAt);
};

const putRatingThroughRoute = async (
  tx: Tx,
  userId: string,
  competitionId: string,
): Promise<{ status: number; code: string | null }> => {
  routeState.transaction = tx as unknown as Database;
  routeState.actorUserId = userId;
  const response = await putMyReview(
    new Request(`http://localhost/api/v1/competitions/${competitionId}/reviews/me`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-expected-user-id": userId },
      body: JSON.stringify(RATING),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  const payload = (await response.json()) as { error?: { code?: string } };
  return { status: response.status, code: payload.error?.code ?? null };
};

const countReviews = async (tx: Tx, world: World): Promise<number> => {
  const rows = await tx
    .select({ id: competitionReviews.id })
    .from(competitionReviews)
    .where(eq(competitionReviews.competitionId, world.competitionId));
  return rows.length;
};

const refusalCodeOf = async (work: Promise<unknown>): Promise<string | null> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof CompetitionReviewError) return error.code;
    throw error;
  }
  return null;
};

const RATING = { stars: 4, body: "Seru" };

type PutResult = {
  status: number;
  body: {
    review?: { stars: number };
    error?: { code?: string; details?: { fields?: string[] } };
  };
};

const putPayloadThroughRoute = async (
  tx: Tx,
  userId: string,
  competitionId: string,
  payload: unknown,
): Promise<PutResult> => {
  routeState.transaction = tx as unknown as Database;
  routeState.actorUserId = userId;
  const response = await putMyReview(
    new Request(`http://localhost/api/v1/competitions/${competitionId}/reviews/me`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-expected-user-id": userId },
      body: JSON.stringify(payload),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return { status: response.status, body: (await response.json()) as PutResult["body"] };
};

const storedRatingColumns = async (
  tx: Tx,
  competitionId: string,
  authorUserId: string,
): Promise<{ rating: number | null; ratingHalves: number }[]> =>
  tx
    .select({ rating: competitionReviews.rating, ratingHalves: competitionReviews.ratingHalves })
    .from(competitionReviews)
    .where(
      and(
        eq(competitionReviews.competitionId, competitionId),
        eq(competitionReviews.authorUserId, authorUserId),
      ),
    );

const seedPlatformOpsUser = async (tx: Tx): Promise<string> => {
  const suffix = uniqueSuffix();
  const [row] = await tx
    .insert(users)
    .values({
      email: `${MARKER}-ops-${suffix}@example.test`,
      username: `${MARKER}_ops_${suffix}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return row!.id;
};

describe.skipIf(skipWithoutDatabase)("who may rate a competition (real database)", () => {
  it("a participant with no published result cannot rate before the announced date", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, daysFromNow(1));
      const { candidate } = await registerIndividual(tx, world, "solo");
      const now = new Date();

      const eligibility = await resolveReviewEligibility(
        candidate.id,
        world.competitionId,
        now,
        tx as never,
      );
      const refusal = await refusalCodeOf(
        upsertMyReview(candidate.id, world.competitionId, RATING, tx as never, now),
      );

      expect({
        eligibility,
        refusal,
        reviewRows: await countReviews(tx, world),
      }).toEqual({ eligibility: "not_open_yet", refusal: "review_not_open", reviewRows: 0 });
    });
  });

  it("a participant whose own result is published rates before the announced date", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, daysFromNow(1));
      const { candidate, registrationId } = await registerIndividual(tx, world, "solo");
      const publishedAt = await publishResultOf(tx, world, registrationId);
      const anHourAfterPublishing = new Date(publishedAt.getTime() + HOUR_MS);

      const eligibility = await resolveReviewEligibility(
        candidate.id,
        world.competitionId,
        anHourAfterPublishing,
        tx as never,
      );
      const written = await upsertMyReview(
        candidate.id,
        world.competitionId,
        RATING,
        tx as never,
        anHourAfterPublishing,
      );

      expect({
        eligibility,
        stars: written.stars,
        reviewRows: await countReviews(tx, world),
      }).toEqual({ eligibility: "eligible", stars: 4, reviewRows: 1 });
    });
  });

  it("the announced date opens rating with no published result", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, new Date(Date.now() - HOUR_MS));
      const { candidate } = await registerIndividual(tx, world, "solo");

      const eligibility = await resolveReviewEligibility(
        candidate.id,
        world.competitionId,
        new Date(),
        tx as never,
      );

      expect(eligibility).toBe("eligible");
    });
  });

  it("a cancelled competition takes no rating", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, daysFromNow(1));
      const { candidate, registrationId } = await registerIndividual(tx, world, "solo");
      const publishedAt = await publishResultOf(tx, world, registrationId);
      await cancelCompetitionForFraud(tx, world);
      const now = new Date(publishedAt.getTime() + HOUR_MS);

      const eligibility = await resolveReviewEligibility(
        candidate.id,
        world.competitionId,
        now,
        tx as never,
      );
      const refusal = await refusalCodeOf(
        upsertMyReview(candidate.id, world.competitionId, RATING, tx as never, now),
      );

      expect({
        eligibility,
        refusal,
        reviewRows: await countReviews(tx, world),
      }).toEqual({
        eligibility: "competition_cancelled",
        refusal: "review_competition_cancelled",
        reviewRows: 0,
      });
    });
  });

  it("a former participant and a person who never registered both hear the competition was cancelled", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, new Date(Date.now() - HOUR_MS));
      const { candidate: former } = await registerIndividual(tx, world, "former");
      const stranger = await seedCandidate(tx, "stranger");
      await cancelCompetitionForFraud(tx, world);
      const now = new Date();

      const registrationStatuses = (
        await tx
          .select({ status: competitionRegistrations.status })
          .from(competitionRegistrations)
          .where(eq(competitionRegistrations.competitionId, world.competitionId))
      ).map((row) => row.status);
      const seen = {
        registrationStatuses,
        formerEligibility: await resolveReviewEligibility(
          former.id,
          world.competitionId,
          now,
          tx as never,
        ),
        strangerEligibility: await resolveReviewEligibility(
          stranger.id,
          world.competitionId,
          now,
          tx as never,
        ),
        formerRoute: await putRatingThroughRoute(tx, former.id, world.competitionId),
        strangerRoute: await putRatingThroughRoute(tx, stranger.id, world.competitionId),
        reviewRows: await countReviews(tx, world),
      };

      expect(seen).toEqual({
        registrationStatuses: ["cancelled"],
        formerEligibility: "competition_cancelled",
        strangerEligibility: "competition_cancelled",
        formerRoute: { status: 403, code: "review_competition_cancelled" },
        strangerRoute: { status: 403, code: "review_competition_cancelled" },
        reviewRows: 0,
      });
    });
  });

  it("a cancelled registration cannot rate", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, new Date(Date.now() - HOUR_MS));
      const { candidate, registrationId } = await registerIndividual(tx, world, "solo");
      await cancelRegistration(
        candidate.id,
        world.competitionId,
        registrationId,
        "uji",
        tx as never,
      );

      const row = await tx
        .select({ status: competitionRegistrations.status })
        .from(competitionRegistrations)
        .where(
          and(
            eq(competitionRegistrations.competitionId, world.competitionId),
            eq(competitionRegistrations.studentId, candidate.id),
          ),
        );
      const eligibility = await resolveReviewEligibility(
        candidate.id,
        world.competitionId,
        new Date(),
        tx as never,
      );

      expect({ rowStatuses: row.map((r) => r.status), eligibility }).toEqual({
        rowStatuses: ["cancelled"],
        eligibility: "not_participant",
      });
    });
  });

  it("a team member rates on their own row", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, daysFromNow(1));
      const team = await registerTeamOfTwo(tx, world);
      const publishedAt = await publishResultOf(tx, world, team.captainRegistrationId);
      const now = new Date(publishedAt.getTime() + HOUR_MS);

      const mateEligibility = await resolveReviewEligibility(
        team.mate.id,
        world.competitionId,
        now,
        tx as never,
      );

      expect(mateEligibility).toBe("eligible");
    });
  });
});

describe.skipIf(skipWithoutDatabase)("half stars through the route (real database)", () => {
  it("a participant rates 3.5 stars through the route", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, new Date(Date.now() - HOUR_MS));
      const { candidate } = await registerIndividual(tx, world, "solo");

      const result = await putPayloadThroughRoute(tx, candidate.id, world.competitionId, {
        stars: 3.5,
        body: "Seru",
      });
      const stored = await storedRatingColumns(tx, world.competitionId, candidate.id);

      expect({ status: result.status, stars: result.body.review?.stars, stored }).toEqual({
        status: 200,
        stars: 3.5,
        stored: [{ rating: null, ratingHalves: 7 }],
      });
    });
  });

  it("a rating that is not a half step is refused through the route", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, new Date(Date.now() - HOUR_MS));
      const { candidate } = await registerIndividual(tx, world, "solo");

      const result = await putPayloadThroughRoute(tx, candidate.id, world.competitionId, {
        stars: 3.3,
      });

      expect({
        status: result.status,
        code: result.body.error?.code,
        details: result.body.error?.details,
        reviewRows: await countReviews(tx, world),
      }).toEqual({
        status: 400,
        code: "review_invalid_value",
        details: { fields: ["stars"] },
        reviewRows: 0,
      });
    });
  });

  it("a rating of 0 stars is refused through the route", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, new Date(Date.now() - HOUR_MS));
      const { candidate } = await registerIndividual(tx, world, "solo");

      const result = await putPayloadThroughRoute(tx, candidate.id, world.competitionId, {
        stars: 0,
      });

      expect({
        status: result.status,
        code: result.body.error?.code,
        details: result.body.error?.details,
      }).toEqual({
        status: 400,
        code: "review_invalid_value",
        details: { fields: ["stars"] },
      });
      expect(await countReviews(tx, world)).toBe(0);
    });
  });

  it("a rating above 5 stars is refused through the route", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, new Date(Date.now() - HOUR_MS));
      const { candidate } = await registerIndividual(tx, world, "solo");

      const result = await putPayloadThroughRoute(tx, candidate.id, world.competitionId, {
        stars: 5.5,
      });

      expect({
        status: result.status,
        code: result.body.error?.code,
        details: result.body.error?.details,
      }).toEqual({
        status: 400,
        code: "review_invalid_value",
        details: { fields: ["stars"] },
      });
      expect(await countReviews(tx, world)).toBe(0);
    });
  });

  it("a new star value on a review that still carries the old rating stores the new half stars", async () => {
    await inDdlRollback(async (tx) => {
      const world = await seedWorld(tx, new Date(Date.now() - HOUR_MS));
      const { candidate } = await registerIndividual(tx, world, "solo");
      await upsertMyReview(
        candidate.id,
        world.competitionId,
        { stars: 4, body: "Seru" },
        tx as unknown as Database,
      );
      await tx
        .update(competitionReviews)
        .set({ rating: 4 })
        .where(
          and(
            eq(competitionReviews.competitionId, world.competitionId),
            eq(competitionReviews.authorUserId, candidate.id),
          ),
        );
      const beforeEdit = await storedRatingColumns(tx, world.competitionId, candidate.id);

      await upsertMyReview(
        candidate.id,
        world.competitionId,
        { stars: 3.5, body: "Seru" },
        tx as unknown as Database,
      );
      const afterEdit = await storedRatingColumns(tx, world.competitionId, candidate.id);

      expect({ beforeEdit, afterEdit }).toEqual({
        beforeEdit: [{ rating: 4, ratingHalves: 8 }],
        afterEdit: [{ rating: 4, ratingHalves: 7 }],
      });
    });
  });

  it("the average is the mean of half stars divided by 2, rounded to one decimal", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, new Date(Date.now() - HOUR_MS));
      for (const [label, stars] of [
        ["a", 3.5],
        ["b", 4],
        ["c", 4],
      ] as const) {
        const { candidate } = await registerIndividual(tx, world, label);
        await upsertMyReview(candidate.id, world.competitionId, { stars }, tx as never);
      }
      const hiddenWriter = await registerIndividual(tx, world, "d");
      const hidden = await upsertMyReview(
        hiddenWriter.candidate.id,
        world.competitionId,
        { stars: 0.5 },
        tx as never,
      );
      const opsUserId = await seedPlatformOpsUser(tx);
      await setReviewStatus(opsUserId, hidden.id, "hidden", "uji", tx as never);

      const first = await getReviewSummary(world.competitionId, tx as never);

      const secondWorld = await seedWorld(tx, new Date(Date.now() - HOUR_MS));
      for (const [label, stars] of [
        ["e", 5],
        ["f", 4.5],
        ["g", 4.5],
      ] as const) {
        const { candidate } = await registerIndividual(tx, secondWorld, label);
        await upsertMyReview(candidate.id, secondWorld.competitionId, { stars }, tx as never);
      }
      const second = await getReviewSummary(secondWorld.competitionId, tx as never);

      const emptyWorld = await seedWorld(tx, new Date(Date.now() - HOUR_MS));
      const empty = await getReviewSummary(emptyWorld.competitionId, tx as never);

      expect({ first, second, empty }).toEqual({
        first: { count: 3, averageStars: 3.8 },
        second: { count: 3, averageStars: 4.7 },
        empty: { count: 0, averageStars: null },
      });
    });
  });
});
