// @vitest-environment node
//
// A CANDIDATE OPENS THE FILES OF THEIR OWN REGISTRATION, AGAINST A REAL POSTGRES.
//
// Both views are called through the real GET handlers. A document request and its file are created
// through the services the upload routes call, a team through the registration service, and a
// cancellation through the cancel service. A row is planted directly only where no production path
// reaches it, and each such place says so. Every test runs inside a transaction that is always
// rolled back, so nothing it seeds survives it.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionDocumentRequestFiles,
  competitionDocumentRequests,
  competitionSubmissions,
  competitions,
  institutionAuditLogs,
  institutionMemberships,
  institutions,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";
import { buildContentDisposition } from "@/lib/recruiter-verification/verification-document";
import type { RequiredDocumentInput } from "@/server/competitions/competition-required-documents-core";
import { setCompetitionRequiredDocumentsForEditor } from "@/server/competitions/competition-required-documents-service";
import {
  finalizeRequestDocumentUpload,
  prepareRequestDocumentUpload,
} from "@/server/registration-documents/registration-document-service";
import { removeParticipant } from "@/server/participants/participant-removal-service";
import {
  cancelRegistration,
  createIndividualRegistration,
} from "@/server/registrations/registration-service";
import { buildSubmissionRegistrationPrefix } from "@/server/submissions/submission-constants";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";

const spies = vi.hoisted(() => ({
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
  enqueueRegistrationDocumentsRequested: vi.fn(),
  enqueueRegistrationDocumentRequested: vi.fn(),
  enqueueRegistrationDocumentReviewed: vi.fn(),
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionEventStartMoved: vi.fn(),
  enqueueParticipantRemoved: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  ...spies,
}));

const storage = vi.hoisted(() => ({
  isR2Available: vi.fn(),
  headObject: vi.fn(),
  readObjectHead: vi.fn(),
  deleteObject: vi.fn(),
  listObjects: vi.fn(),
  generatePresignedPutUrl: vi.fn(),
  generatePresignedGetUrl: vi.fn(),
}));

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  ...storage,
}));

// Hoisted because the auth adapter calls `getDb()` while this file's own imports are still being
// evaluated, before any module-scope `let` is assigned.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
}));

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
  const stagedUserId = (): string => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return routeState.actorUserId;
  };
  return {
    ...(await importOriginal<typeof import("@/server/auth/session")>()),
    requireSessionRole: async () =>
      ({ user: { id: stagedUserId(), role: "candidate" } }) as unknown as AuthenticatedSession,
  };
});

import { GET as getDocumentFileRoute } from "@/app/api/v1/me/document-requests/[requestId]/files/[fileId]/route";
import { GET as getSubmissionFileRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/[registrationId]/submission/file/route";

const PDF_HEAD = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  for (const spy of Object.values(spies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
  storage.isR2Available.mockReset().mockReturnValue(true);
  storage.headObject.mockReset().mockResolvedValue({ sizeBytes: 100 });
  storage.readObjectHead.mockReset().mockResolvedValue(PDF_HEAD);
  storage.deleteObject.mockReset().mockResolvedValue(undefined);
  storage.listObjects.mockReset().mockResolvedValue([]);
  storage.generatePresignedPutUrl.mockReset().mockResolvedValue("https://r2.test/put");
  storage.generatePresignedGetUrl
    .mockReset()
    .mockImplementation(async (key: string) => `https://r2.test/get/${key}`);
});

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

const asDb = (tx: Tx): Database => tx as unknown as Database;

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}-${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const KARTU = "Kartu pelajar";
const SURAT = "Surat tugas";

// The served types, as the submission file service holds them.
const PDF_TYPE = "application/pdf";
const OPAQUE_TYPE = "application/octet-stream";
const HTML_TYPE = "text/html";
const SVG_TYPE = "image/svg+xml";

const PRESIGN_EXPIRY_SECONDS = 300;

const eachMember = (title: string): RequiredDocumentInput => ({
  id: null,
  title,
  note: null,
  scope: "each_member",
});
const oncePerTeam = (title: string): RequiredDocumentInput => ({
  id: null,
  title,
  note: null,
  scope: "once_per_team",
});

type World = {
  institutionId: string;
  competitionId: string;
  cabangId: string;
  hostId: string;
  eventStartAt: Date;
};

const seedUser = async (tx: Tx, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [row] = await tx
    .insert(users)
    .values({
      email: `file_view_${label}_${id}@example.test`,
      username: `file_view_${label}_${id}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return row!.id;
};

const usernameOf = async (tx: Tx, userId: string): Promise<string> => {
  const [row] = await tx
    .select({ username: users.username })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row!.username;
};

const seedCompetition = async (tx: Tx, institutionId: string, label: string) => {
  const id = uniqueSuffix();
  const eventStartAt = new Date(Date.now() + 60 * DAY_MS);
  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId,
      slug: `file-view-${label}-${id}`,
      title: `Lomba ${label} ${id}`,
      description: "Deskripsi lomba",
      status: "published",
      mode: "both",
      location: "online",
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationStartAt: new Date(Date.now() - 10 * DAY_MS),
      registrationEndAt: new Date(Date.now() + 30 * DAY_MS),
      eventStartAt,
      eventEndAt: new Date(Date.now() + 65 * DAY_MS),
      resultAnnouncementAt: new Date(Date.now() + 70 * DAY_MS),
      allowCancellation: true,
      cancellationCutoffDays: 1,
    })
    .returning({ id: competitions.id });
  await tx.insert(schema.competitionContacts).values({
    competitionId: competition!.id,
    name: "Panitia Uji",
    phone: "6281234567890",
    roleLabel: "Panitia",
  });
  const cabangId = await plantCabangFromCompetition(tx, competition!.id);
  return { competitionId: competition!.id, cabangId, eventStartAt };
};

const seedWorld = async (tx: Tx): Promise<World> => {
  const id = uniqueSuffix();
  const hostId = await seedUser(tx, "host");
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `file-view-inst-${id}`,
      institutionType: "company",
      displayName: `Penyelenggara ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: hostId,
    membershipRole: "institution_owner",
    status: "active",
  });
  const { competitionId, cabangId, eventStartAt } = await seedCompetition(
    tx,
    institution!.id,
    "docs",
  );
  return { institutionId: institution!.id, competitionId, cabangId, hostId, eventStartAt };
};

const putList = (tx: Tx, world: World, documents: RequiredDocumentInput[], now?: Date) =>
  setCompetitionRequiredDocumentsForEditor(
    world.hostId,
    world.competitionId,
    { documents },
    asDb(tx),
    now,
  );

const requestsOf = (tx: Tx, registrationIds: string[]) =>
  tx
    .select()
    .from(competitionDocumentRequests)
    .where(inArray(competitionDocumentRequests.registrationId, registrationIds))
    .orderBy(asc(competitionDocumentRequests.title), asc(competitionDocumentRequests.createdAt));

const requestFor = async (tx: Tx, registrationId: string, title: string) => {
  const rows = await requestsOf(tx, [registrationId]);
  const request = rows.find((row) => row.title === title);
  if (!request) throw new Error(`no request titled ${title}`);
  return request;
};

const fileRowsOf = (tx: Tx, requestId: string) =>
  tx
    .select()
    .from(competitionDocumentRequestFiles)
    .where(eq(competitionDocumentRequestFiles.requestId, requestId));

const registerIndividual = async (tx: Tx, world: World, label: string) => {
  const userId = await seedUser(tx, label);
  const registration = await createIndividualRegistration(userId, world.competitionId, asDb(tx));
  return { userId, registrationId: registration.id };
};

const PDF_DECLARATION = {
  originalFileName: "dokumen.pdf",
  contentType: "application/pdf",
  fileSizeBytes: 100,
};

const uploadDocument = async (tx: Tx, userId: string, requestId: string, now?: Date) => {
  const { r2Key } = await prepareRequestDocumentUpload(
    userId,
    requestId,
    PDF_DECLARATION,
    asDb(tx),
    now,
  );
  return finalizeRequestDocumentUpload(
    userId,
    requestId,
    { r2Key, originalFileName: PDF_DECLARATION.originalFileName },
    asDb(tx),
    now,
  );
};

type RegisteredTeam = {
  teamId: string;
  captainId: string;
  memberIds: string[];
  rowByUserId: Map<string, string>;
};

const seedRegisteredTeam = async (
  tx: Tx,
  world: World,
  memberCount: number,
): Promise<RegisteredTeam> => {
  const captainId = await seedUser(tx, "captain");
  const memberIds: string[] = [];
  for (let index = 1; index < memberCount; index += 1) {
    memberIds.push(await seedUser(tx, `member${index}`));
  }
  const [team] = await tx
    .insert(teams)
    .values({
      competitionId: world.competitionId,
      categoryId: world.cabangId,
      captainId,
      name: `Tim ${uniqueSuffix()}`,
      status: "forming",
    })
    .returning({ id: teams.id });
  await tx.insert(teamMemberships).values([
    { teamId: team!.id, userId: captainId, role: "captain", status: "active" },
    ...memberIds.map((userId) => ({
      teamId: team!.id,
      userId,
      role: "member" as const,
      status: "active" as const,
    })),
  ]);
  const registered = await submitTeamRegistration(
    captainId,
    world.competitionId,
    team!.id,
    asDb(tx),
  );
  return {
    teamId: team!.id,
    captainId,
    memberIds,
    rowByUserId: new Map(registered.registrations.map((row) => [row.studentId, row.id])),
  };
};

const rowOf = (team: RegisteredTeam, userId: string): string => {
  const row = team.rowByUserId.get(userId);
  if (!row) throw new Error("no registration row for the user");
  return row;
};

// ── Scene ────────────────────────────────────────────────────────────────────────────────────

type Scene = {
  world: World;
  team: RegisteredTeam;
  captainId: string;
  firstMemberId: string;
  secondMemberId: string;
  outsider: { userId: string; registrationId: string };
};

// A team of three (captain C, members M1 and M2) and an outsider O, under a competition that
// asks every member for a Kartu pelajar and the team once for a Surat tugas.
const buildScene = async (tx: Tx): Promise<Scene> => {
  const world = await seedWorld(tx);
  await putList(tx, world, [eachMember(KARTU), oncePerTeam(SURAT)]);
  const team = await seedRegisteredTeam(tx, world, 3);
  const outsider = await registerIndividual(tx, world, "outsider");
  return {
    world,
    team,
    captainId: team.captainId,
    firstMemberId: team.memberIds[0]!,
    secondMemberId: team.memberIds[1]!,
    outsider,
  };
};

// The request a person holds on their own registration row, with the one file they uploaded to it.
const uploadToOwnRequest = async (
  tx: Tx,
  team: RegisteredTeam,
  userId: string,
  title: string,
): Promise<{ requestId: string; fileId: string; r2Key: string }> => {
  const request = await requestFor(tx, rowOf(team, userId), title);
  await uploadDocument(tx, userId, request.id);
  const [file] = await fileRowsOf(tx, request.id);
  return { requestId: request.id, fileId: file!.id, r2Key: file!.r2Key };
};

// Planted directly: an upload needs an open submission window, which the file view never reads,
// and no upload path stores an HTML or SVG type.
const plantSubmission = async (
  tx: Tx,
  competitionId: string,
  registrationId: string,
  submittedById: string,
  fileMimeType: string = PDF_TYPE,
): Promise<string> => {
  const fileKey = `${buildSubmissionRegistrationPrefix(competitionId, registrationId)}${crypto.randomUUID()}`;
  await tx.insert(competitionSubmissions).values({
    registrationId,
    submittedById,
    fileKey,
    fileName: "karya.pdf",
    fileMimeType,
    fileSizeBytes: 100,
  });
  return fileKey;
};

const auditRowCountOf = async (tx: Tx, institutionId: string): Promise<number> => {
  const rows = await tx
    .select({ id: institutionAuditLogs.id })
    .from(institutionAuditLogs)
    .where(eq(institutionAuditLogs.institutionId, institutionId));
  return rows.length;
};

// ── Routes ───────────────────────────────────────────────────────────────────────────────────

type Answer = {
  status: number;
  text: string;
  body: { url?: string; disposition?: string; error?: { code?: string } };
};

const answerOf = async (response: Response): Promise<Answer> => {
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) };
};

const stageActor = (tx: Tx, actorUserId: string): void => {
  routeState.transaction = asDb(tx);
  routeState.actorUserId = actorUserId;
};

const openDocumentFile = async (
  tx: Tx,
  actorUserId: string,
  requestId: string,
  fileId: string,
  query = "",
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await getDocumentFileRoute(
    new Request(
      `http://localhost/api/v1/me/document-requests/${requestId}/files/${fileId}${query}`,
    ),
    { params: Promise.resolve({ requestId, fileId }) },
  );
  return answerOf(response);
};

const openSubmissionFile = async (
  tx: Tx,
  actorUserId: string,
  competitionId: string,
  registrationId: string,
  query = "",
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await getSubmissionFileRoute(
    new Request(
      `http://localhost/api/v1/competitions/${competitionId}/registrations/${registrationId}/submission/file${query}`,
    ),
    { params: Promise.resolve({ competitionId, registrationId }) },
  );
  return answerOf(response);
};

// ── Tests ────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)(
  "a candidate opens the files of their own registration",
  () => {
    it("a candidate opens the file of their own document request", async () => {
      await inRollback(async (tx) => {
        const scene = await buildScene(tx);
        const file = await uploadToOwnRequest(tx, scene.team, scene.firstMemberId, KARTU);
        const auditBefore = await auditRowCountOf(tx, scene.world.institutionId);

        const answer = await openDocumentFile(tx, scene.firstMemberId, file.requestId, file.fileId);

        expect(answer.status).toBe(200);
        expect(answer.body).toEqual({ url: `https://r2.test/get/${file.r2Key}` });
        expect(storage.generatePresignedGetUrl).toHaveBeenCalledTimes(1);
        expect(storage.generatePresignedGetUrl).toHaveBeenCalledWith(
          file.r2Key,
          PRESIGN_EXPIRY_SECONDS,
          {
            responseContentType: PDF_TYPE,
            responseContentDisposition: buildContentDisposition("inline", "dokumen.pdf"),
          },
        );
        expect(answer.text).not.toContain(await usernameOf(tx, scene.firstMemberId));
        expect(await auditRowCountOf(tx, scene.world.institutionId)).toBe(auditBefore);

        await openDocumentFile(
          tx,
          scene.firstMemberId,
          file.requestId,
          file.fileId,
          "?disposition=attachment",
        );
        expect(storage.generatePresignedGetUrl).toHaveBeenLastCalledWith(
          file.r2Key,
          PRESIGN_EXPIRY_SECONDS,
          {
            responseContentType: PDF_TYPE,
            responseContentDisposition: buildContentDisposition("attachment", "dokumen.pdf"),
          },
        );
      });
    });

    it("a teammate cannot open a member's each-member document", async () => {
      await inRollback(async (tx) => {
        const scene = await buildScene(tx);
        const file = await uploadToOwnRequest(tx, scene.team, scene.firstMemberId, KARTU);

        for (const teammateId of [scene.captainId, scene.secondMemberId]) {
          const answer = await openDocumentFile(tx, teammateId, file.requestId, file.fileId);

          expect(answer.status).toBe(404);
          expect(answer.body.error?.code).toBe("document_request_not_found");
        }
        expect(storage.generatePresignedGetUrl).not.toHaveBeenCalled();
      });
    });

    it("every active member opens the team's once-per-team document", async () => {
      await inRollback(async (tx) => {
        const scene = await buildScene(tx);
        const file = await uploadToOwnRequest(tx, scene.team, scene.captainId, SURAT);

        const answer = await openDocumentFile(
          tx,
          scene.secondMemberId,
          file.requestId,
          file.fileId,
        );

        expect(answer.status).toBe(200);
        expect(storage.generatePresignedGetUrl).toHaveBeenCalledTimes(1);
        expect(storage.generatePresignedGetUrl.mock.calls[0]![0]).toBe(file.r2Key);
      });
    });

    it("a member the host removes can no longer open the team's once-per-team document", async () => {
      await inRollback(async (tx) => {
        const scene = await buildScene(tx);
        const file = await uploadToOwnRequest(tx, scene.team, scene.captainId, SURAT);

        const beforeRemoval = await openDocumentFile(
          tx,
          scene.secondMemberId,
          file.requestId,
          file.fileId,
        );
        expect(beforeRemoval.status).toBe(200);
        storage.generatePresignedGetUrl.mockClear();

        await removeParticipant(
          {
            actorUserId: scene.world.hostId,
            institutionId: scene.world.institutionId,
            competitionId: scene.world.competitionId,
            registrationId: rowOf(scene.team, scene.secondMemberId),
            reason: "Tidak memenuhi syarat peserta",
            confirmWholeTeam: false,
            newCaptainUserId: null,
            now: new Date(),
          },
          asDb(tx),
        );

        const afterRemoval = await openDocumentFile(
          tx,
          scene.secondMemberId,
          file.requestId,
          file.fileId,
        );
        expect(afterRemoval.status).toBe(404);
        expect(afterRemoval.body.error?.code).toBe("document_request_not_found");
        expect(storage.generatePresignedGetUrl).not.toHaveBeenCalled();

        const captainView = await openDocumentFile(
          tx,
          scene.captainId,
          file.requestId,
          file.fileId,
        );
        expect(captainView.status).toBe(200);
        expect(storage.generatePresignedGetUrl).toHaveBeenCalledTimes(1);
        expect(storage.generatePresignedGetUrl.mock.calls[0]![0]).toBe(file.r2Key);
      });
    });

    it("a file of another request is refused under a request the caller may open", async () => {
      await inRollback(async (tx) => {
        const scene = await buildScene(tx);
        const captainKartu = await uploadToOwnRequest(tx, scene.team, scene.captainId, KARTU);
        const captainSurat = await uploadToOwnRequest(tx, scene.team, scene.captainId, SURAT);
        const ownKartuRequest = await requestFor(tx, rowOf(scene.team, scene.firstMemberId), KARTU);

        for (const foreignFileId of [captainKartu.fileId, captainSurat.fileId]) {
          const answer = await openDocumentFile(
            tx,
            scene.firstMemberId,
            ownKartuRequest.id,
            foreignFileId,
          );

          expect(answer.status).toBe(404);
          expect(answer.body.error?.code).toBe("document_request_file_not_found");
        }
        expect(storage.generatePresignedGetUrl).not.toHaveBeenCalled();
      });
    });

    it("a candidate of another registration cannot open the file", async () => {
      await inRollback(async (tx) => {
        const scene = await buildScene(tx);
        const file = await uploadToOwnRequest(tx, scene.team, scene.firstMemberId, KARTU);

        const answer = await openDocumentFile(
          tx,
          scene.outsider.userId,
          file.requestId,
          file.fileId,
        );

        expect(answer.status).toBe(404);
        expect(answer.body.error?.code).toBe("document_request_not_found");
        expect(storage.generatePresignedGetUrl).not.toHaveBeenCalled();
      });
    });

    it("a candidate opens their submission, inline only for a type the app renders", async () => {
      await inRollback(async (tx) => {
        const scene = await buildScene(tx);
        const { outsider, world } = scene;
        const fileKey = await plantSubmission(
          tx,
          world.competitionId,
          outsider.registrationId,
          outsider.userId,
        );
        const auditBefore = await auditRowCountOf(tx, world.institutionId);

        const inline = await openSubmissionFile(
          tx,
          outsider.userId,
          world.competitionId,
          outsider.registrationId,
        );

        expect(inline.status).toBe(200);
        expect(inline.body).toEqual({
          url: `https://r2.test/get/${fileKey}`,
          disposition: "inline",
        });
        expect(storage.generatePresignedGetUrl).toHaveBeenLastCalledWith(
          fileKey,
          PRESIGN_EXPIRY_SECONDS,
          {
            responseContentType: PDF_TYPE,
            responseContentDisposition: buildContentDisposition("inline", "karya.pdf"),
          },
        );

        for (const scriptableType of [HTML_TYPE, SVG_TYPE]) {
          await tx
            .update(competitionSubmissions)
            .set({ fileMimeType: scriptableType })
            .where(eq(competitionSubmissions.registrationId, outsider.registrationId));

          const served = await openSubmissionFile(
            tx,
            outsider.userId,
            world.competitionId,
            outsider.registrationId,
          );

          expect(served.body.disposition).toBe("attachment");
          expect(storage.generatePresignedGetUrl).toHaveBeenLastCalledWith(
            fileKey,
            PRESIGN_EXPIRY_SECONDS,
            {
              responseContentType: OPAQUE_TYPE,
              responseContentDisposition: buildContentDisposition("attachment", "karya.pdf"),
            },
          );
        }

        await tx
          .update(competitionSubmissions)
          .set({ fileMimeType: PDF_TYPE })
          .where(eq(competitionSubmissions.registrationId, outsider.registrationId));

        const asked = await openSubmissionFile(
          tx,
          outsider.userId,
          world.competitionId,
          outsider.registrationId,
          "?disposition=attachment",
        );

        expect(asked.body.disposition).toBe("attachment");
        expect(storage.generatePresignedGetUrl).toHaveBeenLastCalledWith(
          fileKey,
          PRESIGN_EXPIRY_SECONDS,
          {
            responseContentType: OPAQUE_TYPE,
            responseContentDisposition: buildContentDisposition("attachment", "karya.pdf"),
          },
        );
        expect(await auditRowCountOf(tx, world.institutionId)).toBe(auditBefore);
      });
    });

    it("a teammate opens the team's submission and an outsider cannot", async () => {
      await inRollback(async (tx) => {
        const scene = await buildScene(tx);
        const { world, team, outsider } = scene;
        const teamRegistrationId = rowOf(team, scene.captainId);
        await plantSubmission(tx, world.competitionId, teamRegistrationId, scene.firstMemberId);
        const otherCompetition = await seedCompetition(tx, world.institutionId, "lain");

        const teammate = await openSubmissionFile(
          tx,
          scene.secondMemberId,
          world.competitionId,
          teamRegistrationId,
        );

        expect(teammate.status).toBe(200);
        expect(Object.keys(teammate.body).sort()).toEqual(["disposition", "url"]);
        expect(teammate.text).not.toContain(await usernameOf(tx, scene.firstMemberId));

        // The file lies on the captain's row, and the second member asks through their own.
        const throughOwnRow = await openSubmissionFile(
          tx,
          scene.secondMemberId,
          world.competitionId,
          rowOf(team, scene.secondMemberId),
        );

        expect(throughOwnRow.status).toBe(200);
        expect(throughOwnRow.body).toEqual(teammate.body);

        const stranger = await openSubmissionFile(
          tx,
          outsider.userId,
          world.competitionId,
          teamRegistrationId,
        );

        expect(stranger.status).toBe(404);
        expect(stranger.body.error?.code).toBe("submission_registration_not_found");

        const wrongCompetition = await openSubmissionFile(
          tx,
          scene.captainId,
          otherCompetition.competitionId,
          teamRegistrationId,
        );

        expect(wrongCompetition.status).toBe(404);
        expect(wrongCompetition.body.error?.code).toBe("submission_registration_not_found");
        expect(storage.generatePresignedGetUrl).toHaveBeenCalledTimes(2);
      });
    });

    it("a cancelled registration's submission is refused", async () => {
      await inRollback(async (tx) => {
        const scene = await buildScene(tx);
        const fourth = await registerIndividual(tx, scene.world, "fourth");
        await plantSubmission(tx, scene.world.competitionId, fourth.registrationId, fourth.userId);
        await cancelRegistration(
          fourth.userId,
          scene.world.competitionId,
          fourth.registrationId,
          "Berhalangan hadir",
          asDb(tx),
        );

        const answer = await openSubmissionFile(
          tx,
          fourth.userId,
          scene.world.competitionId,
          fourth.registrationId,
        );

        expect(answer.status).toBe(409);
        expect(answer.body.error?.code).toBe("submission_registration_cancelled");
        expect(storage.generatePresignedGetUrl).not.toHaveBeenCalled();
      });
    });

    it("a registration with no submission answers not found", async () => {
      await inRollback(async (tx) => {
        const scene = await buildScene(tx);

        const answer = await openSubmissionFile(
          tx,
          scene.outsider.userId,
          scene.world.competitionId,
          scene.outsider.registrationId,
        );

        expect(answer.status).toBe(404);
        expect(answer.body.error?.code).toBe("submission_not_found");
      });
    });
  },
);
