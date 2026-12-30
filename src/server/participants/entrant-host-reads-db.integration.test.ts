// @vitest-environment node
//
// A host who holds an entry in a competition reads nothing that would let them judge the work of a
// rival: not the result, not the requested documents, not the files, not the exports, and not the
// judging fields of the participant list. The reads go through their route handlers against real
// rows in a rollback-wrapped transaction. Object storage is mocked as available, so a file address
// would be made for any reader the guard lets through.

import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { institutionAuditLogs, institutions } from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase } from "@/server/testing/database-url";
import {
  ALLOWED_HOSTS,
  REFUSED_HOSTS,
  RIVAL_INTERNAL_NOTE,
  openEntrantDatabase,
  seedEntrantWorld,
  seedRivalWork,
  seedUser,
  type EntrantWorld,
  type RivalWork,
} from "@/server/testing/entrant-host-seed";
import { listCompetitionParticipants } from "@/server/participants/participant-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";

const staged = vi.hoisted(() => ({
  transaction: null as unknown,
  actorUserId: "",
  presign: vi.fn(async (key: string) => `https://r2.test/${key}`),
}));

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
vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  isR2Available: () => true,
  generatePresignedGetUrl: staged.presign,
}));
vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const enqueueNames = Object.keys(actual).filter((name) => name.startsWith("enqueue"));
  const spies = Object.fromEntries(enqueueNames.map((name) => [name, vi.fn(async () => ({}))]));
  return { ...actual, ...spies };
});

import { GET as resultRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/route";
import { GET as requestsRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/document-requests/route";
import { GET as documentFileRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/document-requests/[requestId]/files/[fileId]/route";
import { GET as submissionFileRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/submission/file/route";
import { GET as registrantsExportRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/export/registrants/route";
import { GET as submissionsExportRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/export/submissions/route";
import { GET as resultsExportRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/export/results/route";
import { GET as participantsRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/participants/route";

const database = openEntrantDatabase();
afterAll(database.close);
beforeEach(() => vi.clearAllMocks());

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

const request = (path: string): Request => new Request(`http://localhost${path}`);

const paramsOf = <Params>(params: Params) => ({ params: Promise.resolve(params) });

const competitionParams = ({ world }: Scene, competitionId = world.competition.id) => ({
  institutionSlug: world.institutionSlug,
  competitionId,
});

const readResult = (scene: Scene, registrationId = scene.rival.registrationId) =>
  resultRoute(request("/result"), paramsOf({ ...competitionParams(scene), registrationId }));

const readRequests = (scene: Scene) =>
  requestsRoute(request("/document-requests"), paramsOf(competitionParams(scene)));

const readDocumentFile = (scene: Scene, competitionId?: string) =>
  documentFileRoute(
    request("/file"),
    paramsOf({
      ...competitionParams(scene, competitionId),
      requestId: scene.rival.submittedRequestId,
      fileId: scene.rival.fileId,
    }),
  );

const readSubmissionFile = (scene: Scene, registrationId = scene.rival.registrationId) =>
  submissionFileRoute(request("/file"), paramsOf({ ...competitionParams(scene), registrationId }));

const seedRivalWithoutWork = async ({ tx, world }: Scene): Promise<string> => {
  const rival = await seedUser(tx, "idle");
  const competitionId = world.competition.id;
  const registration = await createIndividualRegistration(rival.id, competitionId, tx as never);
  return registration.id;
};

const answerOf = async (response: Response) => ({
  status: response.status,
  body: (await response.json()) as { error?: { code?: string } },
});

const EXPORTS = [
  { name: "registrants", route: registrantsExportRoute },
  { name: "submissions", route: submissionsExportRoute },
  { name: "results", route: resultsExportRoute },
];

const readExport = (scene: Scene, route: typeof registrantsExportRoute) =>
  route(request("/export"), paramsOf(competitionParams(scene)));

const refusalOf = async (response: Response) => {
  // An export that is not refused answers CSV, which holds no code.
  const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
  return { status: response.status, code: body?.error?.code };
};

const REFUSED = { status: 403, code: "host_is_entrant" };

const countFileAccessRows = async ({ tx, world }: Scene): Promise<number> => {
  const rows = await tx
    .select({ id: institutionAuditLogs.id })
    .from(institutionAuditLogs)
    .where(
      and(
        eq(institutionAuditLogs.institutionId, world.institutionId),
        inArray(institutionAuditLogs.action, [
          "submission.file_accessed",
          "document_request.file_accessed",
        ]),
      ),
    );
  return rows.length;
};

const listedBy = async (scene: Scene, filters: Parameters<typeof listCompetitionParticipants>[3]) =>
  listCompetitionParticipants(
    scene.world.institutionId,
    staged.actorUserId,
    scene.world.competition.id,
    filters,
    scene.tx,
  );

const JUDGING_FIELDS = ["submission", "internalReviewStatus", "internalNotes"];

describe.skipIf(skipWithoutDatabase)("what a host with an entry reads of a rival", () => {
  describe.each(REFUSED_HOSTS)("refuses a host who $host", ({ build }) => {
    it("the result of a rival", async () => {
      await inScene(build, async (scene) => {
        const answer = await readResult(scene);

        await expect(refusalOf(answer)).resolves.toEqual(REFUSED);
      });
    });

    it("the list of requested documents", async () => {
      await inScene(build, async (scene) => {
        const answer = await readRequests(scene);

        await expect(refusalOf(answer)).resolves.toEqual(REFUSED);
      });
    });

    it.each(EXPORTS)("the export of $name", async ({ route }) => {
      await inScene(build, async (scene) => {
        const answer = await readExport(scene, route);

        await expect(refusalOf(answer)).resolves.toEqual(REFUSED);
      });
    });

    it("the address of a rival's work, with no address made and no access recorded", async () => {
      await inScene(build, async (scene) => {
        const answer = await readSubmissionFile(scene);

        await expect(refusalOf(answer)).resolves.toEqual(REFUSED);
        expect(staged.presign).not.toHaveBeenCalled();
        expect(await countFileAccessRows(scene)).toBe(0);
      });
    });

    it("the address of work, with one answer for a rival who handed it in and one who did not", async () => {
      await inScene(build, async (scene) => {
        const idleRegistrationId = await seedRivalWithoutWork(scene);

        const withWork = await answerOf(await readSubmissionFile(scene));
        const withoutWork = await answerOf(await readSubmissionFile(scene, idleRegistrationId));
        const missing = await readSubmissionFile(scene, "no-such-registration");

        expect(withWork.body.error?.code).toBe("host_is_entrant");
        expect(withoutWork.body.error?.code).toBe("host_is_entrant");
        expect([withWork.status, withoutWork.status]).toEqual([403, 403]);
        expect(withoutWork.body).toEqual(withWork.body);
        expect(missing.status).toBe(404);
      });
    });

    it("the address of a rival's document, with no address made and no access recorded", async () => {
      await inScene(build, async (scene) => {
        const answer = await readDocumentFile(scene);

        await expect(refusalOf(answer)).resolves.toEqual(REFUSED);
        expect(staged.presign).not.toHaveBeenCalled();
        expect(await countFileAccessRows(scene)).toBe(0);
      });
    });

    it("the address of a rival's document through the address of another lomba", async () => {
      await inScene(build, async (scene) => {
        const answer = await readDocumentFile(scene, scene.world.otherCompetition.id);

        await expect(refusalOf(answer)).resolves.toEqual(REFUSED);
        expect(staged.presign).not.toHaveBeenCalled();
      });
    });

    it("the judging fields of the participant list", async () => {
      await inScene(build, async (scene) => {
        const answer = await participantsRoute(
          request("/participants"),
          paramsOf(competitionParams(scene)),
        );
        const text = await answer.text();
        const listed = JSON.parse(text) as { participants: Array<Record<string, unknown>> };

        expect(answer.status).toBe(200);
        expect(listed.participants.length).toBeGreaterThan(0);
        for (const participant of listed.participants) {
          for (const field of JUDGING_FIELDS) expect(participant).not.toHaveProperty(field);
        }
        expect(text).not.toContain(RIVAL_INTERNAL_NOTE);
      });
    });

    it("the counts have no key withSubmissions", async () => {
      await inScene(build, async (scene) => {
        const answer = await participantsRoute(
          request("/participants"),
          paramsOf(competitionParams(scene)),
        );
        const listed = (await answer.json()) as { counts: Record<string, unknown> };

        expect(answer.status).toBe(200);
        expect(listed.counts).not.toHaveProperty("withSubmissions");
        expect(listed.counts).toHaveProperty("total");
      });
    });

    it("the same participant total with and without the two judging filters", async () => {
      await inScene(build, async (scene) => {
        const unfiltered = await listedBy(scene, {});

        const byReviewStatus = await listedBy(scene, { reviewStatus: "rejected" });
        const byDocuments = await listedBy(scene, { documents: "missing" });

        expect(byReviewStatus.pagination.totalCount).toBe(unfiltered.pagination.totalCount);
        expect(byDocuments.pagination.totalCount).toBe(unfiltered.pagination.totalCount);
      });
    });

    it.each(EXPORTS)(
      "the export of $name in a suspended institution, ahead of the suspended refusal",
      async ({ route }) => {
        await inScene(build, async (scene) => {
          await scene.tx
            .update(institutions)
            .set({ suspendedAt: new Date() })
            .where(eq(institutions.id, scene.world.institutionId));

          const answer = await readExport(scene, route);

          await expect(refusalOf(answer)).resolves.toEqual(REFUSED);
        });
      },
    );

    it("answers not found, ahead of the refusal, for a registration that does not exist", async () => {
      await inScene(build, async (scene) => {
        const answer = await readResult(scene, "no-such-registration");

        expect(answer.status).toBe(404);
      });
    });
  });

  describe.each(ALLOWED_HOSTS)("reads for a host who $host", ({ build }) => {
    it("the result, the requests, both file addresses and the three exports", async () => {
      await inScene(build, async (scene) => {
        const answers = [
          await readResult(scene),
          await readRequests(scene),
          await readSubmissionFile(scene),
          await readDocumentFile(scene),
        ];
        for (const { route } of EXPORTS) answers.push(await readExport(scene, route));

        expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200, 200, 200]);
      });
    });

    it("not found for the address of work a rival has not handed in", async () => {
      await inScene(build, async (scene) => {
        const idleRegistrationId = await seedRivalWithoutWork(scene);

        const answer = await readSubmissionFile(scene, idleRegistrationId);

        expect(answer.status).toBe(404);
      });
    });

    it("the counts have the number of entries with a submission", async () => {
      await inScene(build, async (scene) => {
        const listed = await listedBy(scene, {});

        expect(listed.counts).toHaveProperty("withSubmissions", 1);
      });
    });

    it("the judging fields of the participant list, narrowed by the review filter", async () => {
      await inScene(build, async (scene) => {
        const unfiltered = await listedBy(scene, {});

        const rejected = await listedBy(scene, { reviewStatus: "rejected" });

        const rivalRow = unfiltered.participants.find(
          (participant) => participant.registrationId === scene.rival.registrationId,
        );
        expect(rivalRow?.internalNotes).toBe(RIVAL_INTERNAL_NOTE);
        expect(rejected.pagination.totalCount).toBe(0);
      });
    });
  });
});
