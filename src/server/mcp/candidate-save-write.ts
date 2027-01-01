import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/candidate-save-write");

import type { z } from "zod";
import { logger } from "@/lib/logger";
import { writeConnectedAppCall } from "@/server/connected-apps/connected-app-call-record";
import { holdAccountAndGrant } from "@/server/connected-apps/connected-app-grant-service";
import { getDb } from "@/server/db/client";
import { toCheckedAnswer } from "@/server/mcp/checked-answer";
import { assertAppMayWrite, type DraftTransaction, limitLockWait } from "@/server/mcp/draft-write";
import { DraftWriteRefusal } from "@/server/mcp/draft-write-error";
import type { ToolRunResult } from "@/server/mcp/mcp-tools";
import type { ToolPerson } from "@/server/mcp/personal-tool-gate";
import { lockSavedListOf } from "@/server/saved-competitions/saved-competition-service";

type SaveOutcome = {
  answer: unknown;
  // The competition the call is about, null when the person holds no save at its address.
  competitionId: string | null;
  // Whether a row was made or removed.
  isRowChanged: boolean;
};

export type SaveWrite = {
  outputSchema: z.ZodType;
  apply: (tx: DraftTransaction) => Promise<SaveOutcome>;
};

/**
 * Runs one change of an app to the saved list of its person in one transaction. The changes apps
 * make to one person's list take turns, and each runs under the rows of the account and the grant.
 * The answer is checked and the call is recorded before the commit, so a refusal or a failure leaves
 * nothing written.
 */
export const runSaveWrite = async (
  person: ToolPerson,
  toolName: string,
  { outputSchema, apply }: SaveWrite,
): Promise<ToolRunResult> => {
  const { userId, grantId } = person;

  const writeInTransaction = async (tx: DraftTransaction) => {
    await limitLockWait(tx);
    await lockSavedListOf(tx, userId);
    await holdAccountAndGrant(tx, person);
    await assertAppMayWrite(tx, person, "candidate_saves");
    const outcome = await apply(tx);
    const checked = toCheckedAnswer(outputSchema, outcome.answer);
    await writeConnectedAppCall(tx, {
      grantId,
      tool: toolName,
      outcome: "answered",
      competitionId: outcome.competitionId ?? undefined,
    });
    return { ...outcome, answer: checked.answer };
  };

  try {
    const { answer, competitionId, isRowChanged } = await getDb().transaction(writeInTransaction);
    if (isRowChanged) {
      logger.info("mcp.save_written", { grantId, competitionId, tool: toolName });
    }
    return { answer, isRecorded: true };
  } catch (error) {
    if (error instanceof DraftWriteRefusal) return { error: error.toolError };
    throw error;
  }
};
