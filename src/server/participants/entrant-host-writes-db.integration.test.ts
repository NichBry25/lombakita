// @vitest-environment node
//
// A host who holds an entry in a competition writes nothing that judges a rival: no review, no
// document request, no verdict, no new deadline and no cancellation. Each write goes through its
// route handler against real rows in a rollback-wrapped transaction. A refusal test reads the
// database first and the answer second: a guard that runs after the write still refuses, so only the
// rows can tell a guard in place from a guard moved.

import { asc, eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  competitionDocumentRequests,
  competitionRegistrations,
  competitions,
  institutionAuditLogs,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase } from "@/server/testing/database-url";
import {
  ALLOWED_HOSTS,
  REFUSED_HOSTS,
  openEntrantDatabase,
  seedEntrantWorld,
  seedRivalWork,
  type EntrantWorld,
  type RivalWork,
} from "@/server/testing/entrant-host-seed";

const staged = vi.hoisted(() => ({ transaction: null as unknown, actorUserId: "" }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => staged.transaction ?? actual.getDb() };
});
vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => ({
    user: { id: staged.actorUserId, role: "recruiter" },
  }),
}));
vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const enqueueNames = Object.keys(actual).filter((name) => name.startsWith("enqueue"));
  const spies = Object.fromEntries(enqueueNames.map((name) => [name, vi.fn(async () => ({}))]));
  return { ...actual, ...spies };
});

import { PATCH as reviewRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/review/route";
import { POST as singleRequestRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/document-requests/route";
import { POST as batchRequestRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/document-requests/route";
import { PATCH as requestRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/document-requests/[requestId]/route";

const database = openEntrantDatabase();
afterAll(database.close);

type Scene = { tx: Database; world: EntrantWorld; rival: RivalWork };

type BuildHost = (typeof REFUSED_HOSTS)[number]["build"];

const inScene = (build: BuildHost, body: (scene: Scene) => Promise<void>): Promise<void> =>
  database.inRollback(async (tx) => {
    staged.transaction = tx;
    const world = await seedEntrantWorld(tx);
    const host = await build(tx, world);
    const rival = await seedRivalWork(tx, world);
    staged.actorUserId = host.userId;
    await body({ tx, world, rival });
  });

const jsonRequest = (method: "PATCH" | "POST", body: unknown): Request =>
  new Request("http://localhost/write", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const paramsOf = <Params>(params: Params) => ({ params: Promise.resolve(params) });

const competitionParams = ({ world }: Scene, competitionId = world.competition.id) => ({
  institutionSlug: world.institutionSlug,
  competitionId,
});

const inDays = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString();

const NEW_REQUEST = { title: "Surat izin", instructions: null, dueAt: inDays(12) };

const reviewRival = (scene: Scene, registrationId = scene.rival.registrationId) =>
  reviewRoute(
    jsonRequest("PATCH", { internalReviewStatus: "rejected", internalNotes: "Diubah" }),
    paramsOf({ ...competitionParams(scene), registrationId }),
  );

const changeRequest = (scene: Scene, requestId: string, body: unknown, competitionId?: string) =>
  requestRoute(
    jsonRequest("PATCH", body),
    paramsOf({ ...competitionParams(scene, competitionId), requestId }),
  );

const WRITES = [
  { name: "a review of a rival", attempt: (scene: Scene) => reviewRival(scene), done: 200 },
  {
    name: "a document request to one rival",
    attempt: (scene: Scene) =>
      singleRequestRoute(
        jsonRequest("POST", NEW_REQUEST),
        paramsOf({
          ...competitionParams(scene),
          registrationId: scene.rival.registrationId,
        }),
      ),
    done: 201,
  },
  {
    name: "a document request to several rivals",
    attempt: (scene: Scene) =>
      batchRequestRoute(
        jsonRequest("POST", {
          ...NEW_REQUEST,
          registrationIds: [scene.rival.registrationId],
        }),
        paramsOf(competitionParams(scene)),
      ),
    done: 201,
  },
  {
    name: "a verdict on a rival's document",
    attempt: (scene: Scene) =>
      changeRequest(scene, scene.rival.submittedRequestId, {
        action: "review",
        verdict: "accept",
      }),
    done: 200,
  },
  {
    name: "a new deadline for a rival's document",
    attempt: (scene: Scene) =>
      changeRequest(scene, scene.rival.openRequestId, { action: "extend", dueAt: inDays(20) }),
    done: 200,
  },
  {
    name: "a cancellation of a rival's document request",
    attempt: (scene: Scene) =>
      changeRequest(scene, scene.rival.openRequestId, { action: "cancel" }),
    done: 200,
  },
];

const FROZEN_DOCUMENT_WRITES = WRITES.filter(({ name }) =>
  [
    "a verdict on a rival's document",
    "a new deadline for a rival's document",
    "a cancellation of a rival's document request",
  ].includes(name),
);

const readStoredState = async ({ tx, world }: Scene) => ({
  reviews: await tx
    .select({
      id: competitionRegistrations.id,
      status: competitionRegistrations.internalReviewStatus,
      notes: competitionRegistrations.internalNotes,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.competitionId, world.competition.id))
    .orderBy(asc(competitionRegistrations.id)),
  requests: await tx
    .select({
      id: competitionDocumentRequests.id,
      status: competitionDocumentRequests.status,
      dueAt: competitionDocumentRequests.dueAt,
    })
    .from(competitionDocumentRequests)
    .orderBy(asc(competitionDocumentRequests.id)),
  auditRows: await tx
    .select({ id: institutionAuditLogs.id })
    .from(institutionAuditLogs)
    .where(eq(institutionAuditLogs.institutionId, world.institutionId))
    .orderBy(asc(institutionAuditLogs.id)),
});

const refusalOf = async (response: Response) => {
  const body = (await response.json()) as { error?: { code?: string } };
  return { status: response.status, code: body.error?.code };
};

const REFUSED = { status: 403, code: "host_is_entrant" };

const POST_STATE = "entrant-host-post-state";

const freezeCompetition = async ({ tx, world }: Scene): Promise<void> => {
  await tx
    .update(competitions)
    .set({ frozenAt: new Date(), frozenReason: "uji" })
    .where(eq(competitions.id, world.competition.id));
};

describe.skipIf(skipWithoutDatabase)("what a host with an entry writes about a rival", () => {
  describe.each(REFUSED_HOSTS)("refuses a host who $host", ({ build }) => {
    it.each(WRITES)("$name, and leaves the rows as they were", async ({ attempt }) => {
      await inScene(build, async (scene) => {
        const before = await readStoredState(scene);

        const answer = await attempt(scene);

        const after = await readStoredState(scene);
        await expect(refusalOf(answer)).resolves.toEqual(REFUSED);
        expect(after, POST_STATE).toEqual(before);
      });
    });

    it("a verdict sent through the address of another lomba", async () => {
      await inScene(build, async (scene) => {
        const before = await readStoredState(scene);

        const answer = await changeRequest(
          scene,
          scene.rival.submittedRequestId,
          { action: "review", verdict: "accept" },
          scene.world.otherCompetition.id,
        );

        const after = await readStoredState(scene);
        await expect(refusalOf(answer)).resolves.toEqual(REFUSED);
        expect(after, POST_STATE).toEqual(before);
      });
    });

    it("a review in a frozen lomba, ahead of the frozen refusal", async () => {
      await inScene(build, async (scene) => {
        await freezeCompetition(scene);

        const answer = await reviewRival(scene);

        await expect(refusalOf(answer)).resolves.toEqual(REFUSED);
      });
    });

    it.each(FROZEN_DOCUMENT_WRITES)(
      "$name in a frozen lomba, ahead of the frozen refusal",
      async ({ attempt }) => {
        await inScene(build, async (scene) => {
          await freezeCompetition(scene);

          const answer = await attempt(scene);

          await expect(refusalOf(answer)).resolves.toEqual(REFUSED);
        });
      },
    );

    it("answers not found for a registration that does not exist in a frozen lomba", async () => {
      await inScene(build, async (scene) => {
        await freezeCompetition(scene);

        const answer = await reviewRival(scene, "no-such-registration");

        expect(answer.status).toBe(404);
      });
    });
  });

  describe.each(ALLOWED_HOSTS)("allows a host who $host", ({ build }) => {
    it.each(WRITES)("$name", async ({ attempt, done }) => {
      await inScene(build, async (scene) => {
        const before = await readStoredState(scene);

        const answer = await attempt(scene);

        const after = await readStoredState(scene);
        expect(answer.status).toBe(done);
        expect(after).not.toEqual(before);
      });
    });
  });
});
