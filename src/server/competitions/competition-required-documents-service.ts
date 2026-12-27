import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-required-documents-service");

import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionDocumentRequests,
  competitionRegistrations,
  competitions,
  competitionRequiredDocuments,
  type CompetitionDocumentScope,
} from "@/server/db/schema";
import {
  assertCompetitionAccess,
  assertCompetitionIsHosted,
  assertCompetitionNotFrozenForOrganizer,
  assertPublishedHostedHasContact,
  competitionNotHostedError,
  type CompetitionRow,
} from "@/server/competitions/competition-access";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import { CompetitionError } from "@/server/competitions/competition-core";
import {
  readSeenEditedAt,
  saveUnlessColleagueChangedPart,
  type CompetitionPartSave,
} from "@/server/competitions/competition-part-edits";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
import {
  CompetitionRequiredDocumentsError,
  parseCompetitionRequiredDocumentsInput,
  type RequiredDocumentInput,
} from "@/server/competitions/competition-required-documents-core";
import {
  isDocumentAskingPausedUntilStart,
  type DocumentAskingPauseInput,
} from "@/server/registration-documents/registration-document-core";
import {
  askRequiredDocumentsForRegistrations,
  isAnyRegistrationInAskingPause,
  notifyParticipantsOfAddedDocuments,
} from "@/server/registration-documents/registration-document-service";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type RequiredDocumentView = {
  id: string;
  title: string;
  note: string | null;
  scope: CompetitionDocumentScope;
  // True once any participant was asked for this document: it can no longer change or go.
  isLocked: boolean;
};

export type RequiredDocumentsEditorView = {
  documents: RequiredDocumentView[];
  takesTeams: boolean;
  // True from the event start on, when the list stops changing.
  listClosed: boolean;
  // True while no document can be added: from the competition's close, or the close of the cabang of
  // any registration not cancelled, until the event start of a published competition.
  addingPausedUntilStart: boolean;
};

type StoredRequiredDocument = {
  id: string;
  title: string;
  note: string | null;
  scope: CompetitionDocumentScope;
};

const eventHasStarted = (competition: CompetitionRow, now: Date): boolean =>
  competition.eventStartAt !== null && now.getTime() >= competition.eventStartAt.getTime();

const competitionTakesTeams = (competition: CompetitionRow): boolean =>
  competition.mode === "team" || competition.mode === "both";

const selectStoredDocuments = async (
  competitionId: string,
  executor: Pick<Database, "select">,
): Promise<StoredRequiredDocument[]> =>
  executor
    .select({
      id: competitionRequiredDocuments.id,
      title: competitionRequiredDocuments.title,
      note: competitionRequiredDocuments.note,
      scope: competitionRequiredDocuments.scope,
    })
    .from(competitionRequiredDocuments)
    .where(eq(competitionRequiredDocuments.competitionId, competitionId))
    .orderBy(asc(competitionRequiredDocuments.position));

// A document is locked once any request references it, whoever asked and whatever its status.
const selectLockedDocumentIds = async (
  documentIds: string[],
  executor: Pick<Database, "selectDistinct">,
): Promise<Set<string>> => {
  if (documentIds.length === 0) return new Set();
  const rows = await executor
    .selectDistinct({ id: competitionDocumentRequests.requiredDocumentId })
    .from(competitionDocumentRequests)
    .where(inArray(competitionDocumentRequests.requiredDocumentId, documentIds));
  return new Set(rows.flatMap((row) => (row.id === null ? [] : [row.id])));
};

// Adding a document asks every registration not cancelled, so adding pauses while the competition,
// or the cabang of any of those registrations, is between its close and the event start.
const isDocumentAddingPaused = async (
  db: Database | TransactionClient,
  competitionId: string,
  competition: DocumentAskingPauseInput,
  now: Date,
): Promise<boolean> => {
  if (isDocumentAskingPausedUntilStart(competition, now)) return true;

  const liveRegistrations = await db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );
  const registrationIds = liveRegistrations.map((registration) => registration.id);
  return isAnyRegistrationInAskingPause(db, competitionId, competition, registrationIds, now);
};

const toEditorView = async (
  competition: CompetitionRow,
  now: Date,
  db: Database,
): Promise<RequiredDocumentsEditorView> => {
  const stored = await selectStoredDocuments(competition.id, db);
  const lockedIds = await selectLockedDocumentIds(
    stored.map((document) => document.id),
    db,
  );
  return {
    documents: stored.map((document) => ({ ...document, isLocked: lockedIds.has(document.id) })),
    takesTeams: competitionTakesTeams(competition),
    listClosed: eventHasStarted(competition, now),
    addingPausedUntilStart: await isDocumentAddingPaused(db, competition.id, competition, now),
  };
};

export const getCompetitionRequiredDocumentsForEditor = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RequiredDocumentsEditorView> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  return toEditorView(competition, now, db);
};

// A row that carries an id must be a row of this competition: an id of another competition's row
// reads the same as an id that does not exist.
const assertEveryIdBelongsToCompetition = (
  stored: StoredRequiredDocument[],
  documents: RequiredDocumentInput[],
): void => {
  const storedIds = new Set(stored.map((document) => document.id));
  for (const document of documents) {
    if (document.id !== null && !storedIds.has(document.id)) {
      throw new CompetitionRequiredDocumentsError(
        "competition_document_not_found",
        "Document not found",
        undefined,
        404,
      );
    }
  }
};

const listIsUnchanged = (
  stored: StoredRequiredDocument[],
  documents: RequiredDocumentInput[],
): boolean =>
  stored.length === documents.length &&
  stored.every((row, index) => {
    const next = documents[index];
    return (
      next !== undefined &&
      next.id === row.id &&
      next.title === row.title &&
      next.note === row.note &&
      next.scope === row.scope
    );
  });

// A locked row must come back as it is: same title, note and scope. Its place in the list is free.
const assertLockedDocumentsUnchanged = (
  stored: StoredRequiredDocument[],
  lockedIds: Set<string>,
  documents: RequiredDocumentInput[],
): void => {
  for (const row of stored) {
    if (!lockedIds.has(row.id)) continue;
    const next = documents.find((document) => document.id === row.id);
    const unchanged =
      next !== undefined &&
      next.title === row.title &&
      next.note === row.note &&
      next.scope === row.scope;
    if (!unchanged) {
      throw new CompetitionRequiredDocumentsError(
        "competition_document_locked",
        "Dokumen yang sudah diminta ke peserta tidak dapat diubah atau dihapus.",
        { fields: ["documents"] },
        409,
      );
    }
  }
};

const assertListStillOpen = (
  competition: CompetitionRow,
  stored: StoredRequiredDocument[],
  documents: RequiredDocumentInput[],
  now: Date,
): void => {
  if (!eventHasStarted(competition, now)) return;
  if (listIsUnchanged(stored, documents)) return;
  throw new CompetitionRequiredDocumentsError(
    "competition_document_list_closed",
    "Daftar dokumen tidak dapat diubah setelah acara dimulai.",
    undefined,
    409,
  );
};

// Reads the dates inside the save's transaction, so a registration close that passes while the
// request is in flight is seen by the write it would otherwise slip into.
const assertNoDocumentAddedWhileAskingPaused = async (
  tx: TransactionClient,
  competitionId: string,
  documents: RequiredDocumentInput[],
  now: Date,
): Promise<void> => {
  if (!documents.some((document) => document.id === null)) return;

  const [current] = await tx
    .select({
      status: competitions.status,
      registrationEndAt: competitions.registrationEndAt,
      eventStartAt: competitions.eventStartAt,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!current) throw new CompetitionError("competition_not_found", 404, "Competition not found");
  if (!(await isDocumentAddingPaused(tx, competitionId, current, now))) return;
  throw new CompetitionRequiredDocumentsError(
    "competition_document_add_closed_until_start",
    "Dokumen baru tidak dapat ditambahkan sejak pendaftaran ditutup sampai acara dimulai.",
    undefined,
    409,
  );
};

// Rows move to positions 100 and up first, so the final positions 0 to 9 are free whatever order
// the rows end up in.
const writeDocumentRows = async (
  tx: TransactionClient,
  competitionId: string,
  stored: StoredRequiredDocument[],
  documents: RequiredDocumentInput[],
): Promise<string[]> => {
  await tx
    .update(competitionRequiredDocuments)
    .set({ position: sql`${competitionRequiredDocuments.position} + 100` })
    .where(eq(competitionRequiredDocuments.competitionId, competitionId));

  const keptIds = new Set(documents.flatMap((document) => (document.id ? [document.id] : [])));
  const removedIds = stored.map((row) => row.id).filter((id) => !keptIds.has(id));
  if (removedIds.length > 0) {
    await tx
      .delete(competitionRequiredDocuments)
      .where(
        and(
          eq(competitionRequiredDocuments.competitionId, competitionId),
          inArray(competitionRequiredDocuments.id, removedIds),
        ),
      );
  }

  const addedIds: string[] = [];
  for (const [position, document] of documents.entries()) {
    if (document.id !== null) {
      await tx
        .update(competitionRequiredDocuments)
        .set({ position, title: document.title, note: document.note, scope: document.scope })
        .where(
          and(
            eq(competitionRequiredDocuments.competitionId, competitionId),
            eq(competitionRequiredDocuments.id, document.id),
          ),
        );
      continue;
    }
    const [added] = await tx
      .insert(competitionRequiredDocuments)
      .values({
        competitionId,
        position,
        title: document.title,
        note: document.note,
        scope: document.scope,
      })
      .returning({ id: competitionRequiredDocuments.id });
    if (!added) throw new Error("required document insert returned no row");
    addedIds.push(added.id);
  }
  return addedIds;
};

export type SetRequiredDocumentsResult = RequiredDocumentsEditorView & {
  // Registrations that already held an open request with the title of an added document.
  skippedRegistrations: number;
};

// Full replacement of a competition's document list, in array order. Runs under the competition
// participation lock, so it is ordered with registrations: a registration either sees the new list
// or is asked for the added documents by this save.
export const setCompetitionRequiredDocumentsForEditor = async (
  actorUserId: string,
  competitionId: string,
  payload: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<SetRequiredDocumentsResult> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  assertCompetitionIsHosted(competition, competitionNotHostedError);
  assertCompetitionNotFrozenForOrganizer(competition);
  const partSave: CompetitionPartSave = {
    competitionId: competition.id,
    part: "required_documents",
    scopeId: competition.id,
    actorUserId,
    seenEditedAt: readSeenEditedAt(payload),
  };
  const documents = parseCompetitionRequiredDocumentsInput(payload);

  const writeDocuments = async (tx: TransactionClient) => {
    await assertNoPendingHostCheck(tx, competition.id);
    await assertPublishedHostedHasContact(tx, competition);

    const stored = await selectStoredDocuments(competition.id, tx);
    assertEveryIdBelongsToCompetition(stored, documents);
    assertListStillOpen(competition, stored, documents, now);
    await assertNoDocumentAddedWhileAskingPaused(tx, competition.id, documents, now);
    const lockedIds = await selectLockedDocumentIds(
      stored.map((row) => row.id),
      tx,
    );
    assertLockedDocumentsUnchanged(stored, lockedIds, documents);

    const changedThePart = !listIsUnchanged(stored, documents);
    const addedIds = await writeDocumentRows(tx, competition.id, stored, documents);
    if (addedIds.length === 0) return { result: null, changedThePart };

    const registrations = await tx
      .select({
        id: competitionRegistrations.id,
        studentId: competitionRegistrations.studentId,
        teamId: competitionRegistrations.teamId,
      })
      .from(competitionRegistrations)
      .where(
        and(
          eq(competitionRegistrations.competitionId, competition.id),
          sql`${competitionRegistrations.status} <> 'cancelled'`,
        ),
      );
    const askedForAdded = await askRequiredDocumentsForRegistrations(
      tx,
      competition.id,
      registrations,
      now,
      { onlyDocumentIds: addedIds, requestedByUserId: actorUserId },
    );
    return { result: askedForAdded, changedThePart };
  };

  const asked = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competition.id);
    return saveUnlessColleagueChangedPart(tx, partSave, () => writeDocuments(tx), {
      refusesFrozenCompetition: true,
    });
  });

  if (asked) await notifyParticipantsOfAddedDocuments(competition.id, asked, now, db);

  const view = await toEditorView(competition, now, db);
  return { ...view, skippedRegistrations: asked?.skippedRegistrations ?? 0 };
};
