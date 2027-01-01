import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/draft-write");

import { eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { logger } from "@/lib/logger";
import { queryLiveAccountState } from "@/server/auth/live-account-state";
import type { CompetitionRow } from "@/server/competitions/competition-access";
import { clearEditorOfPart, readPartEditedAt } from "@/server/competitions/competition-part-edits";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import type { ConnectedAppScope } from "@/server/connected-apps/connected-app-authorize-request";
import { writeConnectedAppCall } from "@/server/connected-apps/connected-app-call-record";
import {
  findConnectedAppGrant,
  holdAccountAndGrant,
} from "@/server/connected-apps/connected-app-grant-service";
import { judgeConnectedAppGrant } from "@/server/connected-apps/connected-app-live-check";
import { type Database, getDb } from "@/server/db/client";
import { competitions } from "@/server/db/schema";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
import { toCheckedAnswer } from "@/server/mcp/checked-answer";
import { readDraftWriteAnswer } from "@/server/mcp/draft-write-answer";
import {
  type DraftPages,
  DraftWriteRefusal,
  toDraftWriteRefusal,
} from "@/server/mcp/draft-write-error";
import {
  findManagedCompetition,
  isSuspendedInstitution,
  readInstitutionSlug,
} from "@/server/mcp/managed-competition-access";
import type { ToolRunResult } from "@/server/mcp/mcp-tools";
import { toLinks } from "@/server/mcp/my-competition-answer";
import type { ToolPerson } from "@/server/mcp/personal-tool-gate";
import {
  changedSinceReadError,
  competitionFrozenError,
  connectionEndedError,
  institutionSuspendedForDraftError,
  managedCompetitionNotFoundError,
  notADraftError,
} from "@/server/mcp/tool-error";

export type DraftTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type DraftWriteTarget = {
  competitionId: string;
  // The time of the part's last edit as the app read it, null for a part never saved.
  editedAt: string | null;
  part: "main_fields" | "cabang";
};

/** Calls the site's service with tx as its db and gives the names of the fields it changed. */
export type DraftWrite = (tx: DraftTransaction, competition: CompetitionRow) => Promise<string[]>;

// A write that waits keeps one of the 5 connections of the instance, and the route ends after 30
// seconds.
export const limitLockWait = async (tx: DraftTransaction): Promise<void> => {
  await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
};

/** Refuses a connection that ended, or lost the permission `scope`, before this moment. */
export const assertAppMayWrite = async (
  tx: Database,
  { userId, grantId }: ToolPerson,
  scope: ConnectedAppScope,
): Promise<void> => {
  const grant = await findConnectedAppGrant(grantId, tx);
  const state = await queryLiveAccountState(userId, tx);
  const account = state.status === "found" ? state : null;
  const mayWrite =
    grant !== null &&
    grant.scopes.includes(scope) &&
    judgeConnectedAppGrant(grant, account) === "live";
  if (!mayWrite) throw new DraftWriteRefusal(connectionEndedError());
};

// Held in every status, so that no publish comes between the checks and the write.
const holdCompetitionForWrite = async (
  tx: DraftTransaction,
  competitionId: string,
): Promise<void> => {
  await tx
    .select({ id: competitions.id })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .for("no key update");
};

const readDraftPages = async (tx: Database, competition: CompetitionRow): Promise<DraftPages> => {
  const institutionSlug = await readInstitutionSlug(competition.institutionId, tx);
  return toLinks(institutionSlug, competition, []);
};

const partKeyOf = (competitionId: string, part: DraftWriteTarget["part"]) => ({
  competitionId,
  part,
  scopeId: competitionId,
});

const assertDraftTakesWrite = async (
  tx: Database,
  competition: CompetitionRow,
  pages: DraftPages,
  { editedAt, part }: DraftWriteTarget,
): Promise<void> => {
  const isSuspended = await isSuspendedInstitution(competition.institutionId, tx);
  if (isSuspended) throw new DraftWriteRefusal(institutionSuspendedForDraftError());
  if (competition.status !== "draft") throw new DraftWriteRefusal(notADraftError(pages.edit));
  if (competition.frozenAt !== null) {
    throw new DraftWriteRefusal(competitionFrozenError(pages.manage));
  }
  await assertNoPendingHostCheck(tx, competition.id);
  const storedEditedAt = await readPartEditedAt(tx, partKeyOf(competition.id, part));
  if (storedEditedAt !== editedAt) throw new DraftWriteRefusal(changedSinceReadError());
};

// The person's own open page has not seen this write, so it is asked before it saves over it.
const clearEditorIfPartMoved = async (
  tx: Database,
  competitionId: string,
  { editedAt, part }: DraftWriteTarget,
): Promise<void> => {
  const partKey = partKeyOf(competitionId, part);
  const editedAtAfter = await readPartEditedAt(tx, partKey);
  if (editedAtAfter !== editedAt) await clearEditorOfPart(tx, partKey);
};

/**
 * Runs one write of an app on a draft in one transaction, under the participation lock and the rows
 * of the account, the grant and the competition. The answer is checked against outputSchema and the
 * call is recorded before the commit, so a refusal or a failure leaves nothing written.
 */
export const writeDraftOfApp = async (
  person: ToolPerson,
  target: DraftWriteTarget,
  write: DraftWrite,
  outputSchema: z.ZodType,
  toolName: string,
): Promise<ToolRunResult> => {
  const { userId, grantId } = person;
  // Asked before any lock, so that nobody holds the lock of a competition they do not manage.
  const managed = await findManagedCompetition(userId, target.competitionId, getDb());
  if (!managed) return { error: managedCompetitionNotFoundError() };
  const competitionId = managed.id;

  const writeInTransaction = async (tx: DraftTransaction) => {
    await limitLockWait(tx);
    await acquireCompetitionParticipationLock(tx, competitionId);
    await holdAccountAndGrant(tx, person);
    await holdCompetitionForWrite(tx, competitionId);
    await assertAppMayWrite(tx, person, "competitions_draft");
    const competition = await findManagedCompetition(userId, competitionId, tx);
    if (!competition) throw new DraftWriteRefusal(managedCompetitionNotFoundError());
    const pages = await readDraftPages(tx, competition);

    try {
      await assertDraftTakesWrite(tx, competition, pages, target);
      const changedFields = await write(tx, competition);
      await clearEditorIfPartMoved(tx, competitionId, target);
      const answer = await readDraftWriteAnswer(tx, userId, competition, changedFields);
      const checked = toCheckedAnswer(outputSchema, answer);
      const row = { grantId, tool: toolName, outcome: "answered" as const, competitionId };
      await writeConnectedAppCall(tx, row);
      return checked.answer;
    } catch (error) {
      throw toDraftWriteRefusal(error, pages);
    }
  };

  try {
    const answer = await getDb().transaction(writeInTransaction);
    logger.info("mcp.draft_written", { grantId, competitionId, tool: toolName });
    return { answer, isRecorded: true };
  } catch (error) {
    if (error instanceof DraftWriteRefusal) return { error: error.toolError };
    throw error;
  }
};
