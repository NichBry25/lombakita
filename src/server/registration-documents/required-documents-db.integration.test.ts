// @vitest-environment node

import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionDocumentRequestFiles,
  competitionDocumentRequests,
  competitionRegistrations,
  competitionRequiredDocuments,
  competitions,
  institutionAuditLogs,
  institutionMemberships,
  institutions,
  teamInvitations,
  teamMemberships,
  teams,
  userProfiles,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  copyCompetitionSettingsToCabang,
  plantCabangFromCompetition,
} from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";
import {
  RegistrationDocumentError,
  type DocumentRequestInput,
} from "@/server/registration-documents/registration-document-core";
import {
  CompetitionRequiredDocumentsError,
  type RequiredDocumentInput,
} from "@/server/competitions/competition-required-documents-core";
import {
  getCompetitionRequiredDocumentsForEditor,
  setCompetitionRequiredDocumentsForEditor,
} from "@/server/competitions/competition-required-documents-service";
import { updateCompetitionDraft } from "@/server/competitions/competition-service";
import {
  cancelDocumentRequest,
  createDocumentRequest,
  createDocumentRequestsForRegistrations,
  deleteRequestDocumentFile,
  extendDocumentRequestDeadline,
  finalizeRequestDocumentUpload,
  listDocumentRequestsForCandidate,
  listDocumentRequestsForCompetition,
  listDocumentRequestsForRegistration,
  listUnmetDocumentRegistrations,
  moveTeamDocumentRequestsToCaptain,
  prepareRequestDocumentUpload,
  reviewDocumentRequest,
} from "@/server/registration-documents/registration-document-service";
import {
  cancelRegistration,
  createIndividualRegistration,
} from "@/server/registrations/registration-service";
import { removeParticipant } from "@/server/participants/participant-removal-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";
import { acceptTeamInvitationForUser } from "@/server/teams/team-service";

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
}));

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  ...storage,
}));

const PDF_HEAD = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);

beforeEach(() => {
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
const MINUTE_MS = 60 * 1000;
const KARTU = "Kartu pelajar";
const SURAT = "Surat tugas";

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
      email: `req_docs_${label}_${id}@example.test`,
      username: `req_docs_${label}_${id}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return row!.id;
};

const seedCompetition = async (tx: Tx, institutionId: string, label: string) => {
  const id = uniqueSuffix();
  const eventStartAt = new Date(Date.now() + 60 * DAY_MS);
  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId,
      slug: `req-docs-${label}-${id}`,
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
      slug: `req-docs-inst-${id}`,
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

const storedList = (tx: Tx, competitionId: string) =>
  tx
    .select({
      id: competitionRequiredDocuments.id,
      position: competitionRequiredDocuments.position,
      title: competitionRequiredDocuments.title,
      note: competitionRequiredDocuments.note,
      scope: competitionRequiredDocuments.scope,
    })
    .from(competitionRequiredDocuments)
    .where(eq(competitionRequiredDocuments.competitionId, competitionId))
    .orderBy(asc(competitionRequiredDocuments.position));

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

const ownKey = (competitionId: string, registrationId: string, requestId: string): string =>
  `registration-documents/${competitionId}/${registrationId}/${requestId}/${randomUUID()}`;

const refusalOf = async (
  work: Promise<unknown>,
): Promise<{ code: string; status: number } | null> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof RegistrationDocumentError) {
      return { code: error.code, status: error.httpStatus };
    }
    if (error instanceof CompetitionRequiredDocumentsError) {
      return { code: error.code, status: error.httpStatus };
    }
    throw error;
  }
  return null;
};

type RequestNotice = { requestId: string; userId: string; title: string };
type ListNotice = { registrationId: string; userId: string; titles: string[] };

const requestNotices = (): RequestNotice[] =>
  spies.enqueueRegistrationDocumentRequested.mock.calls.map(
    ([payload]) => payload as RequestNotice,
  );

const listNotices = (): ListNotice[] =>
  spies.enqueueRegistrationDocumentsRequested.mock.calls.map(([payload]) => payload as ListNotice);

type RegisteredTeam = {
  teamId: string;
  captainId: string;
  memberIds: string[];
  removedMemberIds: string[];
  rowByUserId: Map<string, string>;
};

const seedRegisteredTeam = async (
  tx: Tx,
  world: World,
  memberCount: number,
  removedMemberCount = 0,
): Promise<RegisteredTeam> => {
  const captainId = await seedUser(tx, "captain");
  const memberIds: string[] = [];
  for (let index = 1; index < memberCount; index += 1) {
    memberIds.push(await seedUser(tx, `member${index}`));
  }
  const removedMemberIds: string[] = [];
  for (let index = 0; index < removedMemberCount; index += 1) {
    removedMemberIds.push(await seedUser(tx, `removed${index}`));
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
    ...removedMemberIds.map((userId) => ({
      teamId: team!.id,
      userId,
      role: "member" as const,
      status: "removed" as const,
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
    removedMemberIds,
    rowByUserId: new Map(registered.registrations.map((row) => [row.studentId, row.id])),
  };
};

const rowOf = (team: RegisteredTeam, userId: string): string => {
  const row = team.rowByUserId.get(userId);
  if (!row) throw new Error("no registration row for the user");
  return row;
};

const removeParticipantByHost = (
  tx: Tx,
  world: World,
  registrationId: string,
  newCaptainUserId: string | null,
) =>
  removeParticipant(
    {
      actorUserId: world.hostId,
      institutionId: world.institutionId,
      competitionId: world.competitionId,
      registrationId,
      reason: "Data tidak sesuai",
      confirmWholeTeam: false,
      newCaptainUserId,
      now: new Date(),
    },
    asDb(tx),
  );

// Runs `injected` at the start of the next db.transaction call on `tx`, then runs that transaction
// as usual. Returns the function that puts the real method back.
const runBeforeNextTransaction = (tx: Tx, injected: () => Promise<unknown>): (() => void) => {
  const realTransaction = tx.transaction.bind(tx);
  const spy = vi
    .spyOn(tx, "transaction")
    .mockImplementationOnce(((callback: Parameters<Tx["transaction"]>[0]) =>
      injected().then(() => realTransaction(callback))) as Tx["transaction"]);
  return () => spy.mockRestore();
};

type TeamRequest = { id: string; registrationId: string };
type CaptainFile = { id: string };

// The refused caller can neither attach a file to the team request nor remove the captain's file.
const expectRefusedCallerCannotTouchTeamFile = async (
  tx: Tx,
  world: World,
  callerId: string,
  teamRequest: TeamRequest,
  captainFile: CaptainFile,
): Promise<void> => {
  const finalizeRefusal = await refusalOf(
    finalizeRequestDocumentUpload(
      callerId,
      teamRequest.id,
      {
        r2Key: ownKey(world.competitionId, teamRequest.registrationId, teamRequest.id),
        originalFileName: "dokumen.pdf",
      },
      asDb(tx),
    ),
  );
  const deleteRefusal = await refusalOf(
    deleteRequestDocumentFile(callerId, captainFile.id, asDb(tx)),
  );
  const rows = await fileRowsOf(tx, teamRequest.id);

  expect(finalizeRefusal).toEqual({ code: "document_request_not_found", status: 404 });
  expect(deleteRefusal).toEqual({ code: "document_request_file_not_found", status: 404 });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.id).toBe(captainFile.id);
};

const adHocInput = (title: string, dueAt: Date): DocumentRequestInput => ({
  title,
  instructions: null,
  dueAt,
});

describe.skipIf(skipWithoutDatabase)("the host's list of required documents", () => {
  it("an individual is asked every list document at registration", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU), oncePerTeam(SURAT)]);

      const { userId, registrationId } = await registerIndividual(tx, world, "solo");

      const requests = await requestsOf(tx, [registrationId]);
      expect(requests.map((request) => request.title)).toEqual([KARTU, SURAT]);
      for (const request of requests) {
        expect(request.status).toBe("requested");
        expect(request.dueAt.getTime()).toBe(world.eventStartAt.getTime());
        expect(request.requiredDocumentId).not.toBeNull();
        expect(request.requestedByUserId).toBeNull();
      }
      expect(spies.enqueueRegistrationDocumentsRequested).toHaveBeenCalledTimes(1);
      expect(spies.enqueueRegistrationDocumentsRequested).toHaveBeenCalledWith(
        expect.objectContaining({ registrationId, userId, titles: [KARTU, SURAT] }),
      );
    });
  });

  it("a team member is asked each_member documents and the captain once_per_team", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU), oncePerTeam(SURAT)]);

      const team = await seedRegisteredTeam(tx, world, 3);

      const rows = [...team.rowByUserId.values()];
      const requests = await requestsOf(tx, rows);
      const kartu = requests.filter((request) => request.title === KARTU);
      const surat = requests.filter((request) => request.title === SURAT);
      expect(kartu.map((request) => request.registrationId).sort()).toEqual([...rows].sort());
      expect(surat.map((request) => request.registrationId)).toEqual([rowOf(team, team.captainId)]);

      const fourthId = await seedUser(tx, "fourth");
      const [invitation] = await tx
        .insert(teamInvitations)
        .values({
          teamId: team.teamId,
          invitedEmail: `fourth_${uniqueSuffix()}@example.test`,
          invitedByUserId: team.captainId,
          tokenHash: randomUUID(),
          status: "pending",
          targetUserId: fourthId,
          expiresAt: new Date(Date.now() + 5 * DAY_MS),
        })
        .returning({ id: teamInvitations.id });
      await acceptTeamInvitationForUser(invitation!.id, fourthId, asDb(tx));

      const [fourthRow] = await tx
        .select({ id: competitionRegistrations.id })
        .from(competitionRegistrations)
        .where(eq(competitionRegistrations.studentId, fourthId));
      const fourthRequests = await requestsOf(tx, [fourthRow!.id]);
      expect(fourthRequests.map((request) => request.title)).toEqual([KARTU]);
    });
  });

  it("a once_per_team document the host asks is announced to every active member once", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await seedRegisteredTeam(tx, world, 3, 1);
      const activeUserIds = [team.captainId, ...team.memberIds].sort();
      const teamRows = [...team.rowByUserId.values()];
      const due = new Date(world.eventStartAt.getTime() - DAY_MS);

      const teamOutcome = await createDocumentRequestsForRegistrations(
        world.institutionId,
        world.competitionId,
        world.hostId,
        teamRows,
        { ...adHocInput(SURAT, due), teamScope: "once_per_team" },
        asDb(tx),
      );

      expect(teamOutcome.created).toHaveLength(1);
      const teamNotices = requestNotices();
      expect(teamNotices.map((notice) => notice.requestId)).toEqual(
        activeUserIds.map(() => teamOutcome.created[0]!.requestId),
      );
      expect(teamNotices.map((notice) => notice.userId).sort()).toEqual(activeUserIds);
      expect(teamNotices.map((notice) => notice.userId)).not.toContain(team.removedMemberIds[0]);

      spies.enqueueRegistrationDocumentRequested.mockClear();
      const askedMember = team.memberIds[0]!;
      const ownOutcome = await createDocumentRequestsForRegistrations(
        world.institutionId,
        world.competitionId,
        world.hostId,
        [rowOf(team, askedMember)],
        adHocInput(KARTU, due),
        asDb(tx),
      );

      expect(requestNotices()).toEqual([
        expect.objectContaining({
          requestId: ownOutcome.created[0]!.requestId,
          userId: askedMember,
        }),
      ]);
    });
  });

  it("the required documents of a team registering are announced to every active member once", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU), oncePerTeam(SURAT)]);

      const team = await seedRegisteredTeam(tx, world, 3, 1);

      const notices = listNotices();
      const activeUserIds = [team.captainId, ...team.memberIds].sort();
      expect(notices.map((notice) => notice.userId).sort()).toEqual(activeUserIds);
      for (const notice of notices) {
        expect([...notice.titles].sort()).toEqual([KARTU, SURAT].sort());
      }
    });
  });

  it("a document the host adds to the list is announced to every active member once", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU)]);
      const team = await seedRegisteredTeam(tx, world, 3, 1);
      const activeUserIds = [team.captainId, ...team.memberIds].sort();
      const stored = await storedList(tx, world.competitionId);
      const keptDocuments = stored.map(({ id, title, note, scope }) => ({
        id,
        title,
        note,
        scope,
      }));
      spies.enqueueRegistrationDocumentRequested.mockClear();

      await putList(tx, world, [...keptDocuments, oncePerTeam(SURAT), eachMember("Pas foto")]);

      const notices = requestNotices();
      const teamRequest = await requestFor(tx, rowOf(team, team.captainId), SURAT);
      const teamNotices = notices.filter((notice) => notice.requestId === teamRequest.id);
      expect(teamNotices.map((notice) => notice.userId).sort()).toEqual(activeUserIds);
      const photoNotices = notices.filter((notice) => notice.title === "Pas foto");
      expect(photoNotices.map((notice) => notice.userId).sort()).toEqual(activeUserIds);
      expect(new Set(photoNotices.map((notice) => notice.requestId)).size).toBe(
        activeUserIds.length,
      );
      expect(notices).toHaveLength(teamNotices.length + photoNotices.length);
    });
  });

  it("a member uploads the team document", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU), oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const teamRequest = await requestFor(tx, captainRow, SURAT);
      const secondMember = team.memberIds[0]!;

      await uploadDocument(tx, secondMember, teamRequest.id);

      const files = await fileRowsOf(tx, teamRequest.id);
      expect(files).toHaveLength(1);
      expect(files[0]!.uploadedByUserId).toBe(secondMember);
      expect(
        files[0]!.r2Key.startsWith(
          `registration-documents/${world.competitionId}/${captainRow}/${teamRequest.id}/`,
        ),
      ).toBe(true);
      expect((await requestFor(tx, captainRow, SURAT)).status).toBe("submitted");

      const onOwnRow = await listDocumentRequestsForRegistration(
        secondMember,
        rowOf(team, secondMember),
        asDb(tx),
      );
      const onAll = await listDocumentRequestsForCandidate(secondMember, asDb(tx));
      expect(onOwnRow.map((request) => request.id)).toContain(teamRequest.id);
      expect(onAll.map((request) => request.id)).toContain(teamRequest.id);
    });
  });

  it("a member replaces a teammate's team file", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const teamRequest = await requestFor(tx, captainRow, SURAT);
      const secondMember = team.memberIds[0]!;
      const captainFile = await uploadDocument(tx, team.captainId, teamRequest.id);

      await deleteRequestDocumentFile(secondMember, captainFile.id, asDb(tx));
      await uploadDocument(tx, secondMember, teamRequest.id);

      const files = await fileRowsOf(tx, teamRequest.id);
      expect(files).toHaveLength(1);
      expect(files[0]!.uploadedByUserId).toBe(secondMember);
      expect((await requestFor(tx, captainRow, SURAT)).status).toBe("submitted");
    });
  });

  it("a member cannot act on a teammate's each-member request", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const captainRequest = await requestFor(tx, captainRow, KARTU);
      const captainFile = await uploadDocument(tx, team.captainId, captainRequest.id);
      const secondMember = team.memberIds[0]!;

      const prepareRefusal = await refusalOf(
        prepareRequestDocumentUpload(secondMember, captainRequest.id, PDF_DECLARATION, asDb(tx)),
      );
      const finalizeRefusal = await refusalOf(
        finalizeRequestDocumentUpload(
          secondMember,
          captainRequest.id,
          {
            r2Key: ownKey(world.competitionId, captainRow, captainRequest.id),
            originalFileName: "dokumen.pdf",
          },
          asDb(tx),
        ),
      );
      const deleteRefusal = await refusalOf(
        deleteRequestDocumentFile(secondMember, captainFile.id, asDb(tx)),
      );

      expect(prepareRefusal).toEqual({ code: "document_request_not_found", status: 404 });
      expect(finalizeRefusal).toEqual({ code: "document_request_not_found", status: 404 });
      expect(deleteRefusal).toEqual({ code: "document_request_file_not_found", status: 404 });
      expect(await fileRowsOf(tx, captainRequest.id)).toHaveLength(1);

      const ownList = await listDocumentRequestsForRegistration(
        secondMember,
        rowOf(team, secondMember),
        asDb(tx),
      );
      const allList = await listDocumentRequestsForCandidate(secondMember, asDb(tx));
      expect(ownList.map((request) => request.id)).not.toContain(captainRequest.id);
      expect(allList.map((request) => request.id)).not.toContain(captainRequest.id);
    });
  });

  it("a member of another team in the same competition is refused", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 2);
      const otherTeam = await seedRegisteredTeam(tx, world, 2);
      const teamRequest = await requestFor(tx, rowOf(team, team.captainId), SURAT);
      const teamFile = await uploadDocument(tx, team.captainId, teamRequest.id);
      const outsider = otherTeam.memberIds[0]!;

      const prepareRefusal = await refusalOf(
        prepareRequestDocumentUpload(outsider, teamRequest.id, PDF_DECLARATION, asDb(tx)),
      );
      const finalizeRefusal = await refusalOf(
        finalizeRequestDocumentUpload(
          outsider,
          teamRequest.id,
          {
            r2Key: ownKey(world.competitionId, rowOf(team, team.captainId), teamRequest.id),
            originalFileName: "dokumen.pdf",
          },
          asDb(tx),
        ),
      );
      const deleteRefusal = await refusalOf(
        deleteRequestDocumentFile(outsider, teamFile.id, asDb(tx)),
      );

      expect(prepareRefusal).toEqual({ code: "document_request_not_found", status: 404 });
      expect(finalizeRefusal).toEqual({ code: "document_request_not_found", status: 404 });
      expect(deleteRefusal).toEqual({ code: "document_request_file_not_found", status: 404 });
      expect(await fileRowsOf(tx, teamRequest.id)).toHaveLength(1);
      const ownList = await listDocumentRequestsForRegistration(
        outsider,
        rowOf(otherTeam, outsider),
        asDb(tx),
      );
      const allList = await listDocumentRequestsForCandidate(outsider, asDb(tx));
      expect(ownList.map((request) => request.id)).not.toContain(teamRequest.id);
      expect(allList.map((request) => request.id)).not.toContain(teamRequest.id);
    });
  });

  it("a member removed by the host loses the team document", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const teamRequest = await requestFor(tx, rowOf(team, team.captainId), SURAT);
      const secondMember = team.memberIds[0]!;
      const secondRow = rowOf(team, secondMember);
      const captainFile = await uploadDocument(tx, team.captainId, teamRequest.id);

      await removeParticipant(
        {
          actorUserId: world.hostId,
          institutionId: world.institutionId,
          competitionId: world.competitionId,
          registrationId: secondRow,
          reason: "Data tidak sesuai",
          confirmWholeTeam: false,
          newCaptainUserId: null,
          now: new Date(),
        },
        asDb(tx),
      );

      const prepareRefusal = await refusalOf(
        prepareRequestDocumentUpload(secondMember, teamRequest.id, PDF_DECLARATION, asDb(tx)),
      );
      expect(prepareRefusal).toEqual({ code: "document_request_not_found", status: 404 });
      const ownList = await listDocumentRequestsForRegistration(secondMember, secondRow, asDb(tx));
      const allList = await listDocumentRequestsForCandidate(secondMember, asDb(tx));
      expect(ownList.map((request) => request.title)).not.toContain(SURAT);
      expect(allList.map((request) => request.title)).not.toContain(SURAT);
      await expectRefusedCallerCannotTouchTeamFile(
        tx,
        world,
        secondMember,
        teamRequest,
        captainFile,
      );
    });
  });

  it("a team that withdrew and registered again does not reach the old team request", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const oldRequest = await requestFor(tx, rowOf(team, team.captainId), SURAT);
      const secondMember = team.memberIds[0]!;
      const captainFile = await uploadDocument(tx, team.captainId, oldRequest.id);

      await cancelTeamRegistration(
        team.captainId,
        world.competitionId,
        team.teamId,
        "Berubah rencana",
        asDb(tx),
      );
      const registeredAgain = await submitTeamRegistration(
        team.captainId,
        world.competitionId,
        team.teamId,
        asDb(tx),
      );
      const newRows = new Map(registeredAgain.registrations.map((row) => [row.studentId, row.id]));
      const newCaptainRow = newRows.get(team.captainId)!;
      const newMemberRow = newRows.get(secondMember)!;

      const prepareRefusal = await refusalOf(
        prepareRequestDocumentUpload(secondMember, oldRequest.id, PDF_DECLARATION, asDb(tx)),
      );
      expect(prepareRefusal).toEqual({ code: "document_request_not_found", status: 404 });
      await expectRefusedCallerCannotTouchTeamFile(
        tx,
        world,
        secondMember,
        oldRequest,
        captainFile,
      );

      const ownList = await listDocumentRequestsForRegistration(
        secondMember,
        newMemberRow,
        asDb(tx),
      );
      const newRequest = await requestFor(tx, newCaptainRow, SURAT);
      expect(ownList.map((request) => request.id)).not.toContain(oldRequest.id);
      expect(ownList.map((request) => request.id)).toContain(newRequest.id);
    });
  });

  it("a member whose own row is cancelled while the membership stays active is refused", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const teamRequest = await requestFor(tx, rowOf(team, team.captainId), SURAT);
      const secondMember = team.memberIds[0]!;
      const captainFile = await uploadDocument(tx, team.captainId, teamRequest.id);
      await tx
        .update(competitionRegistrations)
        .set({ status: "cancelled" })
        .where(eq(competitionRegistrations.id, rowOf(team, secondMember)));

      const refusal = await refusalOf(
        prepareRequestDocumentUpload(secondMember, teamRequest.id, PDF_DECLARATION, asDb(tx)),
      );

      expect(refusal).toEqual({ code: "document_request_not_found", status: 404 });
      await expectRefusedCallerCannotTouchTeamFile(
        tx,
        world,
        secondMember,
        teamRequest,
        captainFile,
      );
    });
  });

  it("a caller with a membership on the team and a live row on another team is refused", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 2);
      const otherTeam = await seedRegisteredTeam(tx, world, 2);
      const teamRequest = await requestFor(tx, rowOf(team, team.captainId), SURAT);
      const outsider = otherTeam.memberIds[0]!;
      const captainFile = await uploadDocument(tx, team.captainId, teamRequest.id);
      await tx
        .insert(teamMemberships)
        .values({ teamId: team.teamId, userId: outsider, role: "member", status: "active" });

      const refusal = await refusalOf(
        prepareRequestDocumentUpload(outsider, teamRequest.id, PDF_DECLARATION, asDb(tx)),
      );

      expect(refusal).toEqual({ code: "document_request_not_found", status: 404 });
      await expectRefusedCallerCannotTouchTeamFile(tx, world, outsider, teamRequest, captainFile);
    });
  });

  it("a caller with a live row of the team and a removed membership is refused", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const teamRequest = await requestFor(tx, rowOf(team, team.captainId), SURAT);
      const secondMember = team.memberIds[0]!;
      const captainFile = await uploadDocument(tx, team.captainId, teamRequest.id);
      await tx
        .update(teamMemberships)
        .set({ status: "removed" })
        .where(
          and(eq(teamMemberships.teamId, team.teamId), eq(teamMemberships.userId, secondMember)),
        );

      const refusal = await refusalOf(
        prepareRequestDocumentUpload(secondMember, teamRequest.id, PDF_DECLARATION, asDb(tx)),
      );

      expect(refusal).toEqual({ code: "document_request_not_found", status: 404 });
      await expectRefusedCallerCannotTouchTeamFile(
        tx,
        world,
        secondMember,
        teamRequest,
        captainFile,
      );
    });
  });

  it("a reverted team's new invitee does not see the old team request", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 2);
      const oldRequest = await requestFor(tx, rowOf(team, team.captainId), SURAT);
      await cancelTeamRegistration(
        team.captainId,
        world.competitionId,
        team.teamId,
        "Berubah rencana",
        asDb(tx),
      );
      const newcomerId = await seedUser(tx, "newcomer");
      const [invitation] = await tx
        .insert(teamInvitations)
        .values({
          teamId: team.teamId,
          invitedEmail: `newcomer_${uniqueSuffix()}@example.test`,
          invitedByUserId: team.captainId,
          tokenHash: randomUUID(),
          status: "pending",
          targetUserId: newcomerId,
          expiresAt: new Date(Date.now() + 5 * DAY_MS),
        })
        .returning({ id: teamInvitations.id });
      await acceptTeamInvitationForUser(invitation!.id, newcomerId, asDb(tx));

      const seen = await listDocumentRequestsForCandidate(newcomerId, asDb(tx));
      const refusal = await refusalOf(
        prepareRequestDocumentUpload(newcomerId, oldRequest.id, PDF_DECLARATION, asDb(tx)),
      );

      expect(seen.map((request) => request.title)).not.toContain(SURAT);
      expect(refusal).toEqual({ code: "document_request_not_found", status: 404 });
    });
  });

  it("uploads to a request asked before the start close at the start", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU), eachMember(SURAT)]);
      const { userId, registrationId } = await registerIndividual(tx, world, "solo");
      const kartu = await requestFor(tx, registrationId, KARTU);
      const surat = await requestFor(tx, registrationId, SURAT);
      const keptFile = await uploadDocument(tx, userId, kartu.id);
      const afterStart = new Date(world.eventStartAt.getTime() + MINUTE_MS);
      storage.deleteObject.mockClear();

      const prepareRefusal = await refusalOf(
        prepareRequestDocumentUpload(userId, surat.id, PDF_DECLARATION, asDb(tx), afterStart),
      );
      const declaredKey = ownKey(world.competitionId, registrationId, surat.id);
      const finalizeRefusal = await refusalOf(
        finalizeRequestDocumentUpload(
          userId,
          surat.id,
          { r2Key: declaredKey, originalFileName: "dokumen.pdf" },
          asDb(tx),
          afterStart,
        ),
      );
      const deleteRefusal = await refusalOf(
        deleteRequestDocumentFile(userId, keptFile.id, asDb(tx), afterStart),
      );

      expect(prepareRefusal).toEqual({ code: "document_uploads_closed", status: 409 });
      expect(finalizeRefusal).toEqual({ code: "document_uploads_closed", status: 409 });
      expect(deleteRefusal).toEqual({ code: "document_uploads_closed", status: 409 });
      expect(await fileRowsOf(tx, surat.id)).toHaveLength(0);
      expect((await requestFor(tx, registrationId, SURAT)).status).toBe("requested");
      expect(storage.deleteObject).toHaveBeenCalledWith(declaredKey);
      expect(await fileRowsOf(tx, kartu.id)).toHaveLength(1);
    });
  });

  it("a request created after the start with a due date tomorrow still takes a finalize", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const { userId, registrationId } = await registerIndividual(tx, world, "solo");
      await tx
        .update(competitions)
        .set({
          registrationEndAt: new Date(Date.now() - 120 * MINUTE_MS),
          eventStartAt: new Date(Date.now() - 60 * MINUTE_MS),
        })
        .where(eq(competitions.id, world.competitionId));
      await copyCompetitionSettingsToCabang(tx, world.competitionId);

      await createDocumentRequest(
        world.institutionId,
        world.competitionId,
        world.hostId,
        registrationId,
        adHocInput("Sertifikat", new Date(Date.now() + DAY_MS)),
        asDb(tx),
      );
      const request = await requestFor(tx, registrationId, "Sertifikat");
      const file = await uploadDocument(tx, userId, request.id);

      expect(file.requestId).toBe(request.id);
      expect((await requestFor(tx, registrationId, "Sertifikat")).status).toBe("submitted");
    });
  });

  it("a cancelled registration's request takes no upload", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU)]);
      const { userId, registrationId } = await registerIndividual(tx, world, "solo");
      const request = await requestFor(tx, registrationId, KARTU);
      await cancelRegistration(
        userId,
        world.competitionId,
        registrationId,
        "Berhalangan",
        asDb(tx),
      );

      const refusal = await refusalOf(
        prepareRequestDocumentUpload(userId, request.id, PDF_DECLARATION, asDb(tx)),
      );

      expect(refusal).toEqual({ code: "document_registration_cancelled", status: 409 });
    });
  });

  it("a locked list row cannot change", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU), oncePerTeam(SURAT)]);
      const first = await registerIndividual(tx, world, "first");
      const second = await registerIndividual(tx, world, "second");
      const cancelled = await registerIndividual(tx, world, "cancelled");
      await cancelRegistration(
        cancelled.userId,
        world.competitionId,
        cancelled.registrationId,
        "Berhalangan",
        asDb(tx),
      );
      await createDocumentRequest(
        world.institutionId,
        world.competitionId,
        world.hostId,
        second.registrationId,
        adHocInput("Pas foto", new Date(Date.now() + 7 * DAY_MS)),
        asDb(tx),
      );
      const before = await storedList(tx, world.competitionId);
      const kartuRow = before.find((row) => row.title === KARTU)!;
      const suratRow = before.find((row) => row.title === SURAT)!;
      const keep = (row: typeof kartuRow): RequiredDocumentInput => ({
        id: row.id,
        title: row.title,
        note: row.note,
        scope: row.scope,
      });

      const renameRefusal = await refusalOf(
        putList(tx, world, [{ ...keep(kartuRow), title: "Kartu pelajar baru" }, keep(suratRow)]),
      );
      const omitRefusal = await refusalOf(putList(tx, world, [keep(suratRow)]));
      expect(renameRefusal).toEqual({ code: "competition_document_locked", status: 409 });
      expect(omitRefusal).toEqual({ code: "competition_document_locked", status: 409 });
      expect(await storedList(tx, world.competitionId)).toEqual(before);

      spies.enqueueRegistrationDocumentRequested.mockClear();
      const added = await putList(tx, world, [
        keep(kartuRow),
        keep(suratRow),
        { id: null, title: "Pas foto", note: null, scope: "each_member" },
      ]);

      expect(added.skippedRegistrations).toBe(1);
      const firstPhoto = await requestFor(tx, first.registrationId, "Pas foto");
      expect(firstPhoto.status).toBe("requested");
      expect(firstPhoto.dueAt.getTime()).toBe(world.eventStartAt.getTime());
      expect(firstPhoto.requestedByUserId).toBe(world.hostId);
      expect(firstPhoto.requiredDocumentId).not.toBeNull();
      const secondPhotos = (await requestsOf(tx, [second.registrationId])).filter(
        (request) => request.title === "Pas foto",
      );
      expect(secondPhotos).toHaveLength(1);
      expect(secondPhotos[0]!.requiredDocumentId).toBeNull();
      const cancelledPhotos = (await requestsOf(tx, [cancelled.registrationId])).filter(
        (request) => request.title === "Pas foto",
      );
      expect(cancelledPhotos).toHaveLength(0);
      expect(spies.enqueueRegistrationDocumentRequested).toHaveBeenCalledTimes(1);

      const afterStart = new Date(world.eventStartAt.getTime() + MINUTE_MS);
      const listBeforeClose = await storedList(tx, world.competitionId);
      const closedRefusal = await refusalOf(
        putList(
          tx,
          world,
          [
            ...listBeforeClose.map(keep),
            { id: null, title: "Surat izin", note: null, scope: "each_member" },
          ],
          afterStart,
        ),
      );
      expect(closedRefusal).toEqual({ code: "competition_document_list_closed", status: 409 });
      expect(await storedList(tx, world.competitionId)).toEqual(listBeforeClose);

      const resent = await refusalOf(putList(tx, world, listBeforeClose.map(keep), afterStart));
      expect(resent).toBeNull();
    });
  });

  it("a PUT cannot touch another competition's row", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const other = await seedCompetition(tx, world.institutionId, "other");
      const otherWorld: World = { ...world, ...other };
      await putList(tx, otherWorld, [eachMember("Dokumen lain")]);
      const [otherRow] = await storedList(tx, other.competitionId);

      const refusal = await refusalOf(
        putList(tx, world, [
          { id: otherRow!.id, title: "Diambil alih", note: "x", scope: "once_per_team" },
        ]),
      );

      expect(refusal).toEqual({ code: "competition_document_not_found", status: 404 });
      expect(await storedList(tx, other.competitionId)).toEqual([otherRow]);
      expect(await storedList(tx, world.competitionId)).toEqual([]);
    });
  });

  it("one open request per registration and title", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU)]);
      const { registrationId } = await registerIndividual(tx, world, "solo");
      const due = new Date(Date.now() + 7 * DAY_MS);

      const duplicate = await refusalOf(
        createDocumentRequest(
          world.institutionId,
          world.competitionId,
          world.hostId,
          registrationId,
          adHocInput(KARTU, due),
          asDb(tx),
        ),
      );
      await createDocumentRequest(
        world.institutionId,
        world.competitionId,
        world.hostId,
        registrationId,
        adHocInput("Sertifikat", due),
        asDb(tx),
      );

      expect(duplicate).toEqual({ code: "document_request_already_open", status: 409 });
      const open = await requestsOf(tx, [registrationId]);
      expect(open.map((request) => request.title)).toEqual([KARTU, "Sertifikat"]);
    });
  });

  it("a pre-start request takes no due date after the start", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU)]);
      const { registrationId } = await registerIndividual(tx, world, "solo");
      const request = await requestFor(tx, registrationId, KARTU);
      const pastTheStart = new Date(world.eventStartAt.getTime() + DAY_MS);
      const expected = { code: "document_due_after_event_start", status: 422 };

      const createRefusal = await refusalOf(
        createDocumentRequest(
          world.institutionId,
          world.competitionId,
          world.hostId,
          registrationId,
          adHocInput("Sertifikat", pastTheStart),
          asDb(tx),
        ),
      );
      const extendRefusal = await refusalOf(
        extendDocumentRequestDeadline(
          world.institutionId,
          world.hostId,
          request.id,
          pastTheStart,
          asDb(tx),
        ),
      );
      const reopenRefusal = await refusalOf(
        reviewDocumentRequest(
          world.institutionId,
          world.hostId,
          request.id,
          { verdict: "reject", note: "Buram", allowReupload: true, dueAt: pastTheStart },
          asDb(tx),
        ),
      );
      const afterStart = new Date(world.eventStartAt.getTime() + MINUTE_MS);
      const reopenAfterStart = await refusalOf(
        reviewDocumentRequest(
          world.institutionId,
          world.hostId,
          request.id,
          {
            verdict: "reject",
            note: "Buram",
            allowReupload: true,
            dueAt: new Date(afterStart.getTime() + DAY_MS),
          },
          asDb(tx),
          afterStart,
        ),
      );

      expect(createRefusal).toEqual(expected);
      expect(extendRefusal).toEqual(expected);
      expect(reopenRefusal).toEqual(expected);
      expect(reopenAfterStart).toEqual({ code: "document_uploads_closed", status: 409 });
    });
  });

  it("a moved event start moves every open due date that sat at the old start", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU)]);
      const { registrationId } = await registerIndividual(tx, world, "solo");
      await createDocumentRequest(
        world.institutionId,
        world.competitionId,
        world.hostId,
        registrationId,
        adHocInput("Sertifikat", world.eventStartAt),
        asDb(tx),
      );
      const dayBeforeStart = new Date(world.eventStartAt.getTime() - DAY_MS);
      await createDocumentRequest(
        world.institutionId,
        world.competitionId,
        world.hostId,
        registrationId,
        adHocInput("Surat pernyataan", dayBeforeStart),
        asDb(tx),
      );
      const newStart = new Date(world.eventStartAt.getTime() + DAY_MS);

      await updateCompetitionDraft(
        world.hostId,
        world.competitionId,
        { eventStartAt: newStart },
        asDb(tx),
      );

      const listRequest = await requestFor(tx, registrationId, KARTU);
      const adHocAtOldStart = await requestFor(tx, registrationId, "Sertifikat");
      const adHocEarlier = await requestFor(tx, registrationId, "Surat pernyataan");
      expect(listRequest.dueAt.getTime()).toBe(newStart.getTime());
      expect(adHocAtOldStart.dueAt.getTime()).toBe(newStart.getTime());
      expect(adHocEarlier.dueAt.getTime()).toBe(dayBeforeStart.getTime());
    });
  });

  it("a refused finalize never deletes an attached file", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU)]);
      const { userId, registrationId } = await registerIndividual(tx, world, "solo");
      const kartu = await requestFor(tx, registrationId, KARTU);
      await uploadDocument(tx, userId, kartu.id);
      const [attached] = await fileRowsOf(tx, kartu.id);
      const attachedKey = attached!.r2Key;
      const afterStart = new Date(world.eventStartAt.getTime() + MINUTE_MS);
      storage.deleteObject.mockClear();

      const refusal = await refusalOf(
        finalizeRequestDocumentUpload(
          userId,
          kartu.id,
          { r2Key: attachedKey, originalFileName: "dokumen.pdf" },
          asDb(tx),
          afterStart,
        ),
      );

      expect(refusal).toEqual({ code: "document_uploads_closed", status: 409 });
      expect(storage.deleteObject).not.toHaveBeenCalledWith(attachedKey);
      expect(await fileRowsOf(tx, kartu.id)).toHaveLength(1);
    });
  });

  it("a mismatched finalize never deletes an attached file", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU)]);
      const { userId, registrationId } = await registerIndividual(tx, world, "solo");
      const kartu = await requestFor(tx, registrationId, KARTU);
      await uploadDocument(tx, userId, kartu.id);
      const [attached] = await fileRowsOf(tx, kartu.id);
      const attachedKey = attached!.r2Key;
      storage.deleteObject.mockClear();

      const refusal = await refusalOf(
        finalizeRequestDocumentUpload(
          userId,
          kartu.id,
          { r2Key: attachedKey, originalFileName: "berkas.exe" },
          asDb(tx),
        ),
      );

      expect(refusal).toEqual({ code: "document_request_file_invalid", status: 422 });
      expect(storage.deleteObject).not.toHaveBeenCalledWith(attachedKey);
      expect(await fileRowsOf(tx, kartu.id)).toHaveLength(1);
    });
  });

  it("a finalize refuses a place cancelled after its first read", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU)]);
      const { userId, registrationId } = await registerIndividual(tx, world, "solo");
      const kartu = await requestFor(tx, registrationId, KARTU);
      const { r2Key } = await prepareRequestDocumentUpload(
        userId,
        kartu.id,
        PDF_DECLARATION,
        asDb(tx),
      );
      storage.readObjectHead.mockImplementationOnce(async () => {
        await removeParticipant(
          {
            actorUserId: world.hostId,
            institutionId: world.institutionId,
            competitionId: world.competitionId,
            registrationId,
            reason: "Data tidak sesuai",
            confirmWholeTeam: false,
            newCaptainUserId: null,
            now: new Date(),
          },
          asDb(tx),
        );
        return PDF_HEAD;
      });

      const refusal = await refusalOf(
        finalizeRequestDocumentUpload(
          userId,
          kartu.id,
          { r2Key, originalFileName: "dokumen.pdf" },
          asDb(tx),
        ),
      );

      expect(refusal).toEqual({ code: "document_registration_cancelled", status: 409 });
      expect(await fileRowsOf(tx, kartu.id)).toHaveLength(0);
      expect((await requestFor(tx, registrationId, KARTU)).status).toBe("requested");
      expect(storage.deleteObject).toHaveBeenCalledWith(r2Key);
    });
  });

  it("a finalize refuses a request withdrawn after its first read and discards the upload", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU)]);
      const { userId, registrationId } = await registerIndividual(tx, world, "solo");
      const kartu = await requestFor(tx, registrationId, KARTU);
      const { r2Key } = await prepareRequestDocumentUpload(
        userId,
        kartu.id,
        PDF_DECLARATION,
        asDb(tx),
      );
      storage.readObjectHead.mockImplementationOnce(async () => {
        await cancelDocumentRequest(world.institutionId, world.hostId, kartu.id, asDb(tx));
        return PDF_HEAD;
      });

      const refusal = await refusalOf(
        finalizeRequestDocumentUpload(
          userId,
          kartu.id,
          { r2Key, originalFileName: "dokumen.pdf" },
          asDb(tx),
        ),
      );

      expect(refusal).toEqual({ code: "document_request_wrong_status", status: 409 });
      expect(await fileRowsOf(tx, kartu.id)).toHaveLength(0);
      expect(storage.deleteObject).toHaveBeenCalledWith(r2Key);
    });
  });

  it("a single request without a team choice asks only that member", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await seedRegisteredTeam(tx, world, 3);
      const memberRow = rowOf(team, team.memberIds[0]!);

      await createDocumentRequest(
        world.institutionId,
        world.competitionId,
        world.hostId,
        memberRow,
        adHocInput("Foto diri", new Date(Date.now() + 7 * DAY_MS)),
        asDb(tx),
      );

      const requests = await requestsOf(tx, [...team.rowByUserId.values()]);
      expect(requests.map((request) => request.registrationId)).toEqual([memberRow]);
    });
  });

  it("the unmet list", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU)]);
      const approved = await registerIndividual(tx, world, "approved");
      const rejected = await registerIndividual(tx, world, "rejected");
      const cancelled = await registerIndividual(tx, world, "cancelled");

      const approvedRequest = await requestFor(tx, approved.registrationId, KARTU);
      await uploadDocument(tx, approved.userId, approvedRequest.id);
      await reviewDocumentRequest(
        world.institutionId,
        world.hostId,
        approvedRequest.id,
        { verdict: "accept", note: null },
        asDb(tx),
      );
      const rejectedRequest = await requestFor(tx, rejected.registrationId, KARTU);
      await uploadDocument(tx, rejected.userId, rejectedRequest.id);
      await reviewDocumentRequest(
        world.institutionId,
        world.hostId,
        rejectedRequest.id,
        { verdict: "reject", note: "Tidak terbaca", allowReupload: false },
        asDb(tx),
      );
      await cancelRegistration(
        cancelled.userId,
        world.competitionId,
        cancelled.registrationId,
        "Berhalangan",
        asDb(tx),
      );

      const unmet = await listUnmetDocumentRegistrations(
        world.institutionId,
        world.hostId,
        world.competitionId,
        asDb(tx),
      );

      expect(unmet).toHaveLength(1);
      expect(unmet[0]!.teamName).toBeNull();
      expect(unmet[0]!.members).toHaveLength(1);
      expect(unmet[0]!.members[0]!.registrationId).toBe(rejected.registrationId);
      expect(unmet[0]!.members[0]!.documents).toEqual([{ title: KARTU, status: "rejected" }]);
    });
  });

  it("the captain move helper moves every once-per-team request and no each-member one", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU), oncePerTeam(SURAT), oncePerTeam("Surat izin")]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const newCaptainRow = rowOf(team, team.memberIds[0]!);
      const approvedByHost = await requestFor(tx, captainRow, "Surat izin");
      await uploadDocument(tx, team.captainId, approvedByHost.id);
      await reviewDocumentRequest(
        world.institutionId,
        world.hostId,
        approvedByHost.id,
        { verdict: "accept", note: null },
        asDb(tx),
      );

      const outcome = await moveTeamDocumentRequestsToCaptain(tx, team.teamId, newCaptainRow);

      expect(outcome).toEqual({ moved: 2, skipped: 0 });
      expect((await requestFor(tx, newCaptainRow, SURAT)).registrationId).toBe(newCaptainRow);
      const decided = await requestFor(tx, newCaptainRow, "Surat izin");
      expect(decided.registrationId).toBe(newCaptainRow);
      expect(decided.status).toBe("accepted");
      const kartuRows = (await requestsOf(tx, [...team.rowByUserId.values()]))
        .filter((request) => request.title === KARTU)
        .map((request) => request.registrationId);
      expect(kartuRows.sort()).toEqual([...team.rowByUserId.values()].sort());
    });
  });

  it("the captain move leaves a request in place when the new captain already holds that title open", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 2);
      const captainRow = rowOf(team, team.captainId);
      const newCaptainRow = rowOf(team, team.memberIds[0]!);
      await createDocumentRequest(
        world.institutionId,
        world.competitionId,
        world.hostId,
        newCaptainRow,
        adHocInput(SURAT, new Date(Date.now() + 7 * DAY_MS)),
        asDb(tx),
      );

      const outcome = await moveTeamDocumentRequestsToCaptain(tx, team.teamId, newCaptainRow);

      expect(outcome).toEqual({ moved: 0, skipped: 1 });
      expect((await requestFor(tx, captainRow, SURAT)).registrationId).toBe(captainRow);
    });
  });

  it("asks a team's captain row once or every member row by the host's choice", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const due = new Date(Date.now() + 7 * DAY_MS);
      const rows = [...team.rowByUserId.values()];

      await createDocumentRequest(
        world.institutionId,
        world.competitionId,
        world.hostId,
        captainRow,
        { ...adHocInput("Surat tim", due), teamScope: "once_per_team" },
        asDb(tx),
      );
      await createDocumentRequest(
        world.institutionId,
        world.competitionId,
        world.hostId,
        captainRow,
        { ...adHocInput("Foto anggota", due), teamScope: "each_member" },
        asDb(tx),
      );

      const requests = await requestsOf(tx, rows);
      expect(
        requests.filter((request) => request.title === "Surat tim").map((r) => r.registrationId),
      ).toEqual([captainRow]);
      expect(
        requests
          .filter((request) => request.title === "Foto anggota")
          .map((r) => r.registrationId)
          .sort(),
      ).toEqual([...rows].sort());
    });
  });

  it("a finalize refuses a member removed after its first read", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const teamRequest = await requestFor(tx, captainRow, SURAT);
      const secondMember = team.memberIds[0]!;
      const { r2Key } = await prepareRequestDocumentUpload(
        secondMember,
        teamRequest.id,
        PDF_DECLARATION,
        asDb(tx),
      );
      storage.readObjectHead.mockImplementationOnce(async () => {
        await removeParticipant(
          {
            actorUserId: world.hostId,
            institutionId: world.institutionId,
            competitionId: world.competitionId,
            registrationId: rowOf(team, secondMember),
            reason: "Data tidak sesuai",
            confirmWholeTeam: false,
            newCaptainUserId: null,
            now: new Date(),
          },
          asDb(tx),
        );
        return PDF_HEAD;
      });

      const refusal = await refusalOf(
        finalizeRequestDocumentUpload(
          secondMember,
          teamRequest.id,
          { r2Key, originalFileName: "dokumen.pdf" },
          asDb(tx),
        ),
      );

      expect(refusal).toEqual({ code: "document_registration_cancelled", status: 409 });
      expect(await fileRowsOf(tx, teamRequest.id)).toHaveLength(0);
      expect((await requestFor(tx, captainRow, SURAT)).status).toBe("requested");
      expect(storage.deleteObject).toHaveBeenCalledWith(r2Key);
    });
  });

  it("a finalize refuses a captain removed after its first read", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const teamRequest = await requestFor(tx, captainRow, SURAT);
      const secondMember = team.memberIds[0]!;
      const { r2Key } = await prepareRequestDocumentUpload(
        team.captainId,
        teamRequest.id,
        PDF_DECLARATION,
        asDb(tx),
      );
      storage.readObjectHead.mockImplementationOnce(async () => {
        await removeParticipant(
          {
            actorUserId: world.hostId,
            institutionId: world.institutionId,
            competitionId: world.competitionId,
            registrationId: captainRow,
            reason: "Data tidak sesuai",
            confirmWholeTeam: false,
            newCaptainUserId: secondMember,
            now: new Date(),
          },
          asDb(tx),
        );
        return PDF_HEAD;
      });

      const refusal = await refusalOf(
        finalizeRequestDocumentUpload(
          team.captainId,
          teamRequest.id,
          { r2Key, originalFileName: "dokumen.pdf" },
          asDb(tx),
        ),
      );

      expect(refusal).toEqual({ code: "document_registration_cancelled", status: 409 });
      expect(await fileRowsOf(tx, teamRequest.id)).toHaveLength(0);
      const [moved] = await tx
        .select({ registrationId: competitionDocumentRequests.registrationId })
        .from(competitionDocumentRequests)
        .where(eq(competitionDocumentRequests.id, teamRequest.id));
      expect(moved!.registrationId).toBe(rowOf(team, secondMember));
      expect(storage.deleteObject).toHaveBeenCalledWith(r2Key);
    });
  });

  it("a captain of a team that withdrew no longer reads the team's requests", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU), oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const teamRequest = await requestFor(tx, captainRow, SURAT);
      const captainKartu = await requestFor(tx, captainRow, KARTU);
      await uploadDocument(tx, team.captainId, teamRequest.id);
      await reviewDocumentRequest(
        world.institutionId,
        world.hostId,
        teamRequest.id,
        { verdict: "accept", note: null },
        asDb(tx),
      );

      await cancelTeamRegistration(
        team.captainId,
        world.competitionId,
        team.teamId,
        "Berubah rencana",
        asDb(tx),
      );

      const allList = await listDocumentRequestsForCandidate(team.captainId, asDb(tx));
      const ownList = await listDocumentRequestsForRegistration(
        team.captainId,
        captainRow,
        asDb(tx),
      );
      const prepareRefusal = await refusalOf(
        prepareRequestDocumentUpload(team.captainId, teamRequest.id, PDF_DECLARATION, asDb(tx)),
      );
      for (const list of [allList, ownList]) {
        const ids = list.map((request) => request.id);
        expect(ids).not.toContain(teamRequest.id);
        expect(ids).toContain(captainKartu.id);
      }
      expect(prepareRefusal).toEqual({ code: "document_request_not_found", status: 404 });
    });
  });

  it("a captain removal moves the team's decided requests to the new captain", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT), oncePerTeam("Surat izin")]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const secondMember = team.memberIds[0]!;
      const thirdMember = team.memberIds[1]!;
      const secondRow = rowOf(team, secondMember);
      const decided = await requestFor(tx, captainRow, "Surat izin");
      await uploadDocument(tx, team.captainId, decided.id);
      await reviewDocumentRequest(
        world.institutionId,
        world.hostId,
        decided.id,
        { verdict: "accept", note: null },
        asDb(tx),
      );

      await removeParticipant(
        {
          actorUserId: world.hostId,
          institutionId: world.institutionId,
          competitionId: world.competitionId,
          registrationId: captainRow,
          reason: "Data tidak sesuai",
          confirmWholeTeam: false,
          newCaptainUserId: secondMember,
          now: new Date(),
        },
        asDb(tx),
      );

      const movedRows = await requestsOf(tx, [secondRow]);
      expect(movedRows.map((request) => request.title).sort()).toEqual(["Surat izin", SURAT]);
      expect(movedRows.find((request) => request.title === "Surat izin")!.status).toBe("accepted");
      for (const memberId of [secondMember, thirdMember]) {
        const seen = await listDocumentRequestsForCandidate(memberId, asDb(tx));
        const seenDecided = seen.find((request) => request.title === "Surat izin");
        expect(seenDecided?.status).toBe("accepted");
      }
      const removedCaptainSees = await listDocumentRequestsForCandidate(team.captainId, asDb(tx));
      const removedCaptainTitles = removedCaptainSees.map((request) => request.title);
      expect(removedCaptainTitles).not.toContain(SURAT);
      expect(removedCaptainTitles).not.toContain("Surat izin");
    });
  });

  it("a delete refuses a member removed after its access read", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const teamRequest = await requestFor(tx, captainRow, SURAT);
      const secondMember = team.memberIds[0]!;
      const captainFile = await uploadDocument(tx, team.captainId, teamRequest.id);
      storage.deleteObject.mockClear();
      const restoreTransaction = runBeforeNextTransaction(tx, () =>
        removeParticipantByHost(tx, world, rowOf(team, secondMember), null),
      );

      const refusal = await refusalOf(
        deleteRequestDocumentFile(secondMember, captainFile.id, asDb(tx)),
      ).finally(restoreTransaction);

      expect(refusal).toEqual({ code: "document_registration_cancelled", status: 409 });
      expect(await fileRowsOf(tx, teamRequest.id)).toHaveLength(1);
      expect(storage.deleteObject).not.toHaveBeenCalledWith(captainFile.r2Key);
      expect((await requestFor(tx, captainRow, SURAT)).status).toBe("submitted");
    });
  });

  it("a delete refuses a captain removed after its access read", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const teamRequest = await requestFor(tx, captainRow, SURAT);
      const secondMember = team.memberIds[0]!;
      const captainFile = await uploadDocument(tx, team.captainId, teamRequest.id);
      storage.deleteObject.mockClear();
      const restoreTransaction = runBeforeNextTransaction(tx, () =>
        removeParticipantByHost(tx, world, captainRow, secondMember),
      );

      const refusal = await refusalOf(
        deleteRequestDocumentFile(team.captainId, captainFile.id, asDb(tx)),
      ).finally(restoreTransaction);

      expect(refusal).toEqual({ code: "document_registration_cancelled", status: 409 });
      expect(await fileRowsOf(tx, teamRequest.id)).toHaveLength(1);
      expect(storage.deleteObject).not.toHaveBeenCalledWith(captainFile.r2Key);
      const [moved] = await tx
        .select({ registrationId: competitionDocumentRequests.registrationId })
        .from(competitionDocumentRequests)
        .where(eq(competitionDocumentRequests.id, teamRequest.id));
      expect(moved!.registrationId).toBe(rowOf(team, secondMember));
    });
  });

  it("a host's one-off team request is marked once per team and moves with the captain", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await seedRegisteredTeam(tx, world, 3);
      const solo = await registerIndividual(tx, world, "solo");
      const captainRow = rowOf(team, team.captainId);
      const newCaptainRow = rowOf(team, team.memberIds[0]!);
      const due = new Date(Date.now() + 7 * DAY_MS);

      await createDocumentRequest(
        world.institutionId,
        world.competitionId,
        world.hostId,
        captainRow,
        { ...adHocInput("Surat tim", due), teamScope: "once_per_team" },
        asDb(tx),
      );
      await createDocumentRequest(
        world.institutionId,
        world.competitionId,
        world.hostId,
        solo.registrationId,
        { ...adHocInput("Surat tim", due), teamScope: "once_per_team" },
        asDb(tx),
      );

      expect((await requestFor(tx, captainRow, "Surat tim")).scope).toBe("once_per_team");
      expect((await requestFor(tx, solo.registrationId, "Surat tim")).scope).toBe("each_member");
      const outcome = await moveTeamDocumentRequestsToCaptain(tx, team.teamId, newCaptainRow);
      expect(outcome).toEqual({ moved: 1, skipped: 0 });
    });
  });

  it("list asking marks only the team's captain request once per team", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [eachMember(KARTU), oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const solo = await registerIndividual(tx, world, "solo");

      const teamRequests = await requestsOf(tx, [...team.rowByUserId.values()]);
      const soloRequests = await requestsOf(tx, [solo.registrationId]);

      const suratOfCaptain = teamRequests.filter((request) => request.title === SURAT);
      expect(suratOfCaptain).toHaveLength(1);
      expect(suratOfCaptain[0]!.registrationId).toBe(rowOf(team, team.captainId));
      expect(suratOfCaptain[0]!.scope).toBe("once_per_team");
      const kartuScopes = [...teamRequests, ...soloRequests]
        .filter((request) => request.title === KARTU)
        .map((request) => request.scope);
      expect(kartuScopes).toHaveLength(4);
      expect(new Set(kartuScopes)).toEqual(new Set(["each_member"]));
      expect(soloRequests.find((request) => request.title === SURAT)!.scope).toBe("each_member");
    });
  });

  it("the host file view names the uploader", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const teamRequest = await requestFor(tx, rowOf(team, team.captainId), SURAT);
      const [namedMember, unnamedMember] = team.memberIds as [string, string];
      await tx.insert(userProfiles).values({ userId: namedMember, displayName: "Citra Dewi" });
      const namedFile = await uploadDocument(tx, namedMember, teamRequest.id);
      const unnamedFile = await uploadDocument(tx, unnamedMember, teamRequest.id);
      const [orphanFile] = await tx
        .insert(competitionDocumentRequestFiles)
        .values({
          requestId: teamRequest.id,
          r2Key: ownKey(world.competitionId, teamRequest.registrationId, teamRequest.id),
          originalFileName: "lama.pdf",
          fileSizeBytes: 100,
          contentType: "application/pdf",
        })
        .returning({ id: competitionDocumentRequestFiles.id });
      const [unnamedAccount] = await tx
        .select({ username: users.username })
        .from(users)
        .where(eq(users.id, unnamedMember));

      const hostView = await listDocumentRequestsForCompetition(
        world.institutionId,
        world.hostId,
        world.competitionId,
        {},
        asDb(tx),
      );

      const files = hostView.find((request) => request.id === teamRequest.id)!.files;
      const nameOf = (fileId: string) => files.find((file) => file.id === fileId)!.uploaderName;
      expect(nameOf(namedFile.id)).toBe("Citra Dewi");
      expect(nameOf(unnamedFile.id)).toBe(unnamedAccount!.username);
      expect(nameOf(orphanFile!.id)).toBeNull();
    });
  });

  it("the host view reads the requests of the listed registrations only", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const otherTeam = await seedRegisteredTeam(tx, world, 3);
      const captainRow = rowOf(team, team.captainId);
      const readFor = (registrationIds: string[]) =>
        listDocumentRequestsForCompetition(
          world.institutionId,
          world.hostId,
          world.competitionId,
          { registrationIds },
          asDb(tx),
        );

      const ofOneRow = await readFor([captainRow]);
      const ofBoth = await readFor([captainRow, rowOf(otherTeam, otherTeam.captainId)]);
      const ofNone = await readFor([]);

      expect(ofOneRow.map((request) => request.registrationId)).toEqual([captainRow]);
      expect(ofBoth).toHaveLength(2);
      expect(ofNone).toEqual([]);
    });
  });

  it("the candidate views carry no uploader name", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      await putList(tx, world, [oncePerTeam(SURAT)]);
      const team = await seedRegisteredTeam(tx, world, 3);
      const teamRequest = await requestFor(tx, rowOf(team, team.captainId), SURAT);
      const secondMember = team.memberIds[0]!;
      await uploadDocument(tx, secondMember, teamRequest.id);

      const onOwnRow = await listDocumentRequestsForRegistration(
        secondMember,
        rowOf(team, secondMember),
        asDb(tx),
      );
      const onAll = await listDocumentRequestsForCandidate(secondMember, asDb(tx));

      for (const result of [onOwnRow, onAll]) {
        const files = result.flatMap((request) => request.files);
        expect(files).toHaveLength(1);
        for (const file of files) expect(file).not.toHaveProperty("uploaderName");
        expect(JSON.stringify(result)).not.toContain("uploaderName");
      }
    });
  });
});

const SURAT_IZIN = "Surat izin";
const PAUSE_MESSAGE =
  "Dokumen baru tidak dapat diminta sejak pendaftaran ditutup sampai acara dimulai.";
const ADD_PAUSE_MESSAGE =
  "Dokumen baru tidak dapat ditambahkan sejak pendaftaran ditutup sampai acara dimulai.";

const registrationCloseOf = async (tx: Tx, competitionId: string): Promise<Date> => {
  const [row] = await tx
    .select({ registrationEndAt: competitions.registrationEndAt })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  if (!row?.registrationEndAt) throw new Error("the seeded competition has no registration close");
  return row.registrationEndAt;
};

const errorOf = async <ErrorType extends Error>(
  work: Promise<unknown>,
  errorClass: new (...args: never[]) => ErrorType,
): Promise<ErrorType> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof errorClass) return error;
    throw error;
  }
  throw new Error("expected the work to be refused");
};

const requestsTitled = (tx: Tx, registrationIds: string[], title: string) =>
  tx
    .select({ id: competitionDocumentRequests.id })
    .from(competitionDocumentRequests)
    .where(
      and(
        inArray(competitionDocumentRequests.registrationId, registrationIds),
        eq(competitionDocumentRequests.title, title),
      ),
    );

const createdAuditRowsOf = (tx: Tx, institutionId: string) =>
  tx
    .select({ id: institutionAuditLogs.id })
    .from(institutionAuditLogs)
    .where(
      and(
        eq(institutionAuditLogs.institutionId, institutionId),
        eq(institutionAuditLogs.action, "document_request.created"),
      ),
    );

describe.skipIf(skipWithoutDatabase)(
  "asking for a new document between the registration close and the event start",
  () => {
    it("a one-person ask between the close and the start is refused", async () => {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx);
        const { registrationId } = await registerIndividual(tx, world, "solo");
        const close = await registrationCloseOf(tx, world.competitionId);

        const refusal = await errorOf(
          createDocumentRequest(
            world.institutionId,
            world.competitionId,
            world.hostId,
            registrationId,
            adHocInput(SURAT_IZIN, new Date(world.eventStartAt.getTime() - 60 * MINUTE_MS)),
            asDb(tx),
            new Date(close.getTime() + MINUTE_MS),
          ),
          RegistrationDocumentError,
        );

        expect(refusal.code).toBe("document_request_closed_until_start");
        expect(refusal.httpStatus).toBe(409);
        expect(refusal.message).toBe(PAUSE_MESSAGE);
        expect(await requestsTitled(tx, [registrationId], SURAT_IZIN)).toHaveLength(0);
        expect(await createdAuditRowsOf(tx, world.institutionId)).toHaveLength(0);
      });
    });

    it("a batch ask on a team between the close and the start is refused", async () => {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx);
        const team = await seedRegisteredTeam(tx, world, 3);
        const close = await registrationCloseOf(tx, world.competitionId);
        const memberRows = [...team.rowByUserId.values()];

        const refusal = await errorOf(
          createDocumentRequestsForRegistrations(
            world.institutionId,
            world.competitionId,
            world.hostId,
            [rowOf(team, team.captainId)],
            {
              ...adHocInput(SURAT_IZIN, new Date(world.eventStartAt.getTime() - 60 * MINUTE_MS)),
              teamScope: "each_member",
            },
            asDb(tx),
            new Date(close.getTime() + MINUTE_MS),
          ),
          RegistrationDocumentError,
        );

        expect(refusal.code).toBe("document_request_closed_until_start");
        expect(refusal.httpStatus).toBe(409);
        expect(refusal.message).toBe(PAUSE_MESSAGE);
        expect(await requestsTitled(tx, memberRows, SURAT_IZIN)).toHaveLength(0);
      });
    });

    it("asking is open until the close and again from the start", async () => {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx);
        const { registrationId } = await registerIndividual(tx, world, "solo");
        const close = await registrationCloseOf(tx, world.competitionId);
        const beforeStart = new Date(world.eventStartAt.getTime() - 60 * MINUTE_MS);
        const ask = (title: string, now: Date, dueAt: Date) =>
          createDocumentRequest(
            world.institutionId,
            world.competitionId,
            world.hostId,
            registrationId,
            adHocInput(title, dueAt),
            asDb(tx),
            now,
          );

        const beforeClose = await ask("A", new Date(close.getTime() - 1), beforeStart);
        const atClose = await refusalOf(ask("B", close, beforeStart));
        const justBeforeStart = await refusalOf(
          ask("C", new Date(world.eventStartAt.getTime() - 1), beforeStart),
        );
        const atStart = await ask(
          "D",
          world.eventStartAt,
          new Date(world.eventStartAt.getTime() + DAY_MS),
        );

        expect(beforeClose.requestId).toEqual(expect.any(String));
        expect(atClose).toEqual({ code: "document_request_closed_until_start", status: 409 });
        expect(justBeforeStart).toEqual({
          code: "document_request_closed_until_start",
          status: 409,
        });
        expect(atStart.requestId).toEqual(expect.any(String));
      });
    });

    // Hand-built: the start date is cleared by a direct update after the registration.
    it("a competition with no start date is never paused", async () => {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx);
        const { registrationId } = await registerIndividual(tx, world, "solo");
        const close = await registrationCloseOf(tx, world.competitionId);
        await tx
          .update(competitions)
          .set({ eventStartAt: null })
          .where(eq(competitions.id, world.competitionId));

        const asked = await createDocumentRequest(
          world.institutionId,
          world.competitionId,
          world.hostId,
          registrationId,
          adHocInput(SURAT_IZIN, new Date(close.getTime() + 10 * DAY_MS)),
          asDb(tx),
          new Date(close.getTime() + MINUTE_MS),
        );

        expect(asked.requestId).toEqual(expect.any(String));
      });
    });

    it("adding a list document between the close and the start is refused", async () => {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx);
        const close = await registrationCloseOf(tx, world.competitionId);
        await putList(tx, world, [eachMember(KARTU)], new Date(close.getTime() - DAY_MS));
        const { registrationId } = await registerIndividual(tx, world, "solo");
        const [stored] = await storedList(tx, world.competitionId);

        const refusal = await errorOf(
          putList(
            tx,
            world,
            [
              { id: stored!.id, title: KARTU, note: null, scope: "each_member" },
              eachMember(SURAT_IZIN),
            ],
            new Date(close.getTime() + MINUTE_MS),
          ),
          CompetitionRequiredDocumentsError,
        );

        expect(refusal.code).toBe("competition_document_add_closed_until_start");
        expect(refusal.httpStatus).toBe(409);
        expect(refusal.message).toBe(ADD_PAUSE_MESSAGE);
        const rows = await storedList(tx, world.competitionId);
        expect(rows.filter((row) => row.title === SURAT_IZIN)).toHaveLength(0);
        expect(await requestsTitled(tx, [registrationId], SURAT_IZIN)).toHaveLength(0);
      });
    });

    it("editing or removing an unlocked list document in the window is allowed", async () => {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx);
        const close = await registrationCloseOf(tx, world.competitionId);
        await putList(tx, world, [eachMember(KARTU)], new Date(close.getTime() - DAY_MS));
        const [stored] = await storedList(tx, world.competitionId);
        const inTheWindow = new Date(close.getTime() + MINUTE_MS);

        await putList(
          tx,
          world,
          [{ id: stored!.id, title: "Kartu pelajar baru", note: null, scope: "each_member" }],
          inTheWindow,
        );
        const renamed = await storedList(tx, world.competitionId);
        await putList(tx, world, [], inTheWindow);
        const afterRemoval = await storedList(tx, world.competitionId);

        expect(renamed.map((row) => row.title)).toEqual(["Kartu pelajar baru"]);
        expect(afterRemoval).toHaveLength(0);
      });
    });

    // Hand-built: the status is set to draft by a direct update.
    it("a draft competition is never paused", async () => {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx);
        const close = await registrationCloseOf(tx, world.competitionId);
        await tx
          .update(competitions)
          .set({ status: "draft" })
          .where(eq(competitions.id, world.competitionId));

        await putList(tx, world, [eachMember(SURAT_IZIN)], new Date(close.getTime() + MINUTE_MS));

        const rows = await storedList(tx, world.competitionId);
        expect(rows.map((row) => row.title)).toEqual([SURAT_IZIN]);
      });
    });

    it("the editor view says adding is paused only in the window of a published competition", async () => {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx);
        const close = await registrationCloseOf(tx, world.competitionId);
        const viewAt = (now: Date) =>
          getCompetitionRequiredDocumentsForEditor(
            world.hostId,
            world.competitionId,
            asDb(tx),
            now,
          );

        const inTheWindow = await viewAt(new Date(close.getTime() + MINUTE_MS));
        const beforeClose = await viewAt(new Date(close.getTime() - 1));
        const atStart = await viewAt(world.eventStartAt);
        await tx
          .update(competitions)
          .set({ status: "draft" })
          .where(eq(competitions.id, world.competitionId));
        const asDraft = await viewAt(new Date(close.getTime() + MINUTE_MS));

        expect(inTheWindow.addingPausedUntilStart).toBe(true);
        expect(beforeClose.addingPausedUntilStart).toBe(false);
        expect(atStart.addingPausedUntilStart).toBe(false);
        expect(atStart.listClosed).toBe(true);
        expect(asDraft.addingPausedUntilStart).toBe(false);
      });
    });

    // Hand-built: the status is set to archived by a direct update.
    it("an archived competition is not paused by the window, in the editor view and the save", async () => {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx);
        const close = await registrationCloseOf(tx, world.competitionId);
        const inTheWindow = new Date(close.getTime() + MINUTE_MS);
        await tx
          .update(competitions)
          .set({ status: "archived" })
          .where(eq(competitions.id, world.competitionId));

        const view = await getCompetitionRequiredDocumentsForEditor(
          world.hostId,
          world.competitionId,
          asDb(tx),
          inTheWindow,
        );
        await putList(tx, world, [eachMember(SURAT_IZIN)], inTheWindow);

        const rows = await storedList(tx, world.competitionId);
        expect({
          paused: view.addingPausedUntilStart,
          stored: rows.map((row) => row.title),
        }).toEqual({ paused: false, stored: [SURAT_IZIN] });
      });
    });

    it("a participant uploads a request asked before the close, in the window", async () => {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx);
        const { userId, registrationId } = await registerIndividual(tx, world, "solo");
        const close = await registrationCloseOf(tx, world.competitionId);
        const asked = await createDocumentRequest(
          world.institutionId,
          world.competitionId,
          world.hostId,
          registrationId,
          adHocInput(SURAT_IZIN, world.eventStartAt),
          asDb(tx),
          new Date(close.getTime() - DAY_MS),
        );

        await uploadDocument(tx, userId, asked.requestId, new Date(close.getTime() + MINUTE_MS));

        const files = await fileRowsOf(tx, asked.requestId);
        const request = await requestFor(tx, registrationId, SURAT_IZIN);
        expect(files).toHaveLength(1);
        expect(request.status).toBe("submitted");
      });
    });
  },
);
