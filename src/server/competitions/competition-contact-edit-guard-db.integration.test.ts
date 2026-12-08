// @vitest-environment node
//
// A published hosted competition that has lost its contact persons refuses every organizer edit save
// until one is added, against a real Postgres, through the real routes: the competition PATCH, the
// cabang save and the contacts save. The competition and its cabang are planted the way the other
// suites plant a published competition, then its contacts are deleted as an account deletion would.
// The cabang request is built by the editor's own conversion from the route's own answer.
//
// Every test runs inside a transaction that is always rolled back.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionContacts,
  competitions,
  institutionMemberships,
  institutions,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";
import { NEW_INSTITUTION_DEFAULT_STATUS } from "@/server/institution-workspace/institution-service";
import {
  fromHostedCategoryResponse,
  toHostedCategoriesRequestBody,
} from "@/components/institution/competition-cabang-values";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";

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
  testRunStarted: false,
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

vi.mock("@/server/auth/session", async (importOriginal) => {
  const stagedSession = (): AuthenticatedSession => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  };
  return {
    ...(await importOriginal<typeof import("@/server/auth/session")>()),
    requireAuthenticatedSession: async () => stagedSession(),
    requireSessionRole: async () => stagedSession(),
  };
});

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueCompetitionEdited: vi.fn(async () => ({})),
  enqueueCompetitionSearchSync: vi.fn(async () => ({})),
}));

import { PATCH as patchCompetitionRoute } from "@/app/api/v1/competitions/[competitionId]/route";
import {
  GET as getCategoriesRoute,
  PUT as putCategoriesRoute,
} from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { PUT as putContactsRoute } from "@/app/api/v1/competitions/[competitionId]/contacts/route";
import { insertHostedCategory } from "@/server/competitions/hosted-cabang-store";
import { dateAndTimeOf } from "@/server/reposts/repost-category-store";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}-${seq++}`;

const DAY = 24 * 60 * 60 * 1000;

const validTimeline = () => {
  const now = Date.now();
  return {
    registrationStartAt: new Date(now - 7 * DAY),
    registrationEndAt: new Date(now + 14 * DAY),
    eventStartAt: new Date(now + 30 * DAY),
    eventEndAt: new Date(now + 31 * DAY),
    resultAnnouncementAt: new Date(now + 40 * DAY),
  };
};

const seedOwnerOfNewInstitution = async (tx: Tx) => {
  const suffix = uniqueSuffix();
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `edit-guard-inst-${suffix}`,
      institutionType: "company",
      displayName: `Edit Guard Fixture ${suffix}`,
      status: NEW_INSTITUTION_DEFAULT_STATUS,
      verificationStatus: "pending_verification",
    })
    .returning({ id: institutions.id });
  const [owner] = await tx
    .insert(users)
    .values({
      email: `edit_guard_${suffix}@seed.lombakita.local`,
      username: `edit_guard_${suffix}`,
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: owner!.id,
    membershipRole: "institution_owner",
    status: "active",
  });
  return { institutionId: institution!.id, ownerId: owner!.id };
};

// A hosted competition with its one complete free cabang, carrying the row's own dates, mode and
// audience, and no contact person.
const seedCompetitionWithoutContacts = async (
  tx: Tx,
  institutionId: string,
  status: "draft" | "published",
): Promise<string> => {
  const suffix = uniqueSuffix();
  const [row] = await tx
    .insert(competitions)
    .values({
      institutionId,
      slug: `edit-guard-comp-${suffix}`,
      title: `Edit Guard Fixture ${suffix}`,
      description: "Deskripsi kompetisi untuk pengujian.",
      mode: "individual",
      location: "online",
      audience: ["umum"],
      status,
      publishedAt: status === "published" ? new Date() : null,
      ...validTimeline(),
    })
    .returning({ id: competitions.id });
  const [competition] = await tx.select().from(competitions).where(eq(competitions.id, row!.id));
  await tx
    .insert(schema.competitionTopics)
    .values({ competitionId: row!.id, topic: "hackathon", position: 0 });
  await insertHostedCategory(
    tx,
    row!.id,
    {
      id: null,
      title: competition!.title,
      registrationEnd: dateAndTimeOf(competition!.registrationEndAt, true),
      submissionDeadline: dateAndTimeOf(competition!.eventEndAt, true),
      audience: competition!.audience ?? [],
      mode: competition!.mode,
      minTeamSize: null,
      maxTeamSize: null,
      feeState: "free",
      feeBasis: null,
      feeWaves: [],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: ["hackathon"],
      description: null,
      minimumParticipantEntries: competition!.minimumParticipantEntries,
      groupLink: null,
      resultAnnouncement: dateAndTimeOf(competition!.resultAnnouncementAt, true),
    },
    0,
  );
  return row!.id;
};

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

const stage = (tx: Tx, actorUserId: string): void => {
  routeState.transaction = tx as unknown as Database;
  routeState.actorUserId = actorUserId;
};

const jsonRequest = (url: string, method: string, actorUserId: string, body?: unknown): Request =>
  new Request(`https://lombakita.test${url}`, {
    method,
    headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const patchCompetition = async (
  tx: Tx,
  actorUserId: string,
  competitionId: string,
  body: Record<string, unknown>,
): Promise<Answer> => {
  stage(tx, actorUserId);
  return answerOf(
    await patchCompetitionRoute(
      jsonRequest(`/api/v1/competitions/${competitionId}`, "PATCH", actorUserId, body),
      { params: Promise.resolve({ competitionId }) },
    ),
  );
};

const readCategoriesAnswer = async (
  tx: Tx,
  actorUserId: string,
  competitionId: string,
): Promise<HostedCategoryResponse[]> => {
  stage(tx, actorUserId);
  const answer = await answerOf(
    await getCategoriesRoute(
      jsonRequest(`/api/v1/competitions/${competitionId}/categories`, "GET", actorUserId),
      { params: Promise.resolve({ competitionId }) },
    ),
  );
  return answer.body.categories as HostedCategoryResponse[];
};

const putCategoriesLikeTheEditor = async (
  tx: Tx,
  actorUserId: string,
  competitionId: string,
  stored: HostedCategoryResponse[],
): Promise<Answer> => {
  stage(tx, actorUserId);
  const body = toHostedCategoriesRequestBody(stored.map(fromHostedCategoryResponse));
  return answerOf(
    await putCategoriesRoute(
      jsonRequest(`/api/v1/competitions/${competitionId}/categories`, "PUT", actorUserId, body),
      { params: Promise.resolve({ competitionId }) },
    ),
  );
};

const putContacts = async (
  tx: Tx,
  actorUserId: string,
  competitionId: string,
  contacts: unknown[],
): Promise<Answer> => {
  stage(tx, actorUserId);
  return answerOf(
    await putContactsRoute(
      jsonRequest(`/api/v1/competitions/${competitionId}/contacts`, "PUT", actorUserId, {
        contacts,
      }),
      { params: Promise.resolve({ competitionId }) },
    ),
  );
};

const errorCodeOf = (answer: Answer): string | undefined =>
  (answer.body.error as { code?: string } | undefined)?.code;

const descriptionOf = async (tx: Tx, competitionId: string): Promise<string> => {
  const [row] = await tx
    .select({ description: competitions.description })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!.description;
};

const CONTACT = { name: "Budi Santoso", phone: "0812 3456 7890", roleLabel: "Ketua panitia" };
const NEW_DESCRIPTION = "Deskripsi baru setelah ada kontak panitia.";

describe.skipIf(skipWithoutDatabase)(
  "the edit save of a hosted competition with no contact",
  () => {
    it("a published hosted competition with no contact refuses an edit save until one is added", async () => {
      await inRollback(async (tx) => {
        const { institutionId, ownerId } = await seedOwnerOfNewInstitution(tx);
        const competitionId = await seedCompetitionWithoutContacts(tx, institutionId, "published");
        const storedBefore = await readCategoriesAnswer(tx, ownerId, competitionId);
        const descriptionBefore = await descriptionOf(tx, competitionId);
        expect(
          await tx
            .select({ id: competitionContacts.id })
            .from(competitionContacts)
            .where(eq(competitionContacts.competitionId, competitionId)),
        ).toEqual([]);

        const patchRefused = await patchCompetition(tx, ownerId, competitionId, {
          description: NEW_DESCRIPTION,
        });
        const cabangRefused = await putCategoriesLikeTheEditor(
          tx,
          ownerId,
          competitionId,
          storedBefore,
        );

        expect(patchRefused.status).toBe(422);
        expect(errorCodeOf(patchRefused)).toBe("competition_organizer_contact_missing");
        expect(cabangRefused.status).toBe(422);
        expect(errorCodeOf(cabangRefused)).toBe("competition_organizer_contact_missing");
        expect(await descriptionOf(tx, competitionId)).toBe(descriptionBefore);
        expect(await readCategoriesAnswer(tx, ownerId, competitionId)).toEqual(storedBefore);

        const contactsSaved = await putContacts(tx, ownerId, competitionId, [CONTACT]);
        const patchAccepted = await patchCompetition(tx, ownerId, competitionId, {
          description: NEW_DESCRIPTION,
        });

        expect(contactsSaved.status).toBe(200);
        expect(patchAccepted.status).toBe(200);
        expect(await descriptionOf(tx, competitionId)).toBe(NEW_DESCRIPTION);
      });
    });

    it("a draft with no contact saves a PATCH", async () => {
      await inRollback(async (tx) => {
        const { institutionId, ownerId } = await seedOwnerOfNewInstitution(tx);
        const competitionId = await seedCompetitionWithoutContacts(tx, institutionId, "draft");

        const patched = await patchCompetition(tx, ownerId, competitionId, {
          description: NEW_DESCRIPTION,
        });

        expect(patched.status).toBe(200);
        expect(await descriptionOf(tx, competitionId)).toBe(NEW_DESCRIPTION);
      });
    });
  },
);
