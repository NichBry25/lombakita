import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/draft-write-answer");

import { z } from "zod";
import type { CompetitionRow } from "@/server/competitions/competition-access";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import type { Database } from "@/server/db/client";
import { toListingText } from "@/server/mcp/competition-answers";
import { DraftWriteRefusal } from "@/server/mcp/draft-write-error";
import { readInstitutionSlug } from "@/server/mcp/managed-competition-access";
import { toLinks, toPublishingAnswer } from "@/server/mcp/my-competition-answer";
import {
  cabangTitleSchema,
  editedAtSchema,
  linksSchema,
  publishingSchema,
  readDraftReadiness,
  readEditedAt,
} from "@/server/mcp/read-my-competition-tool";

export const draftWriteAnswerSchema = z.strictObject({
  competitionId: z.string(),
  changedFields: z.array(z.string()),
  cabang: z.array(cabangTitleSchema),
  editedAt: editedAtSchema,
  publishing: publishingSchema,
  links: linksSchema,
});

export type WrittenDraft = Pick<CompetitionRow, "id" | "institutionId" | "slug" | "status">;

/** The answer of a write, read through the transaction of the write. */
export const readDraftWriteAnswer = async (
  tx: Database,
  userId: string,
  competition: WrittenDraft,
  changedFields: string[],
) => {
  const draft = await readDraftReadiness(userId, competition.id, tx);
  if ("error" in draft) throw new DraftWriteRefusal(draft.error);
  const institutionSlug = await readInstitutionSlug(competition.institutionId, tx);
  const categories = await loadHostedCategories(tx, competition.id);
  const editedAt = await readEditedAt(tx, competition.id);
  const cabangIds = categories.map((cabang) => cabang.id);

  return {
    competitionId: competition.id,
    changedFields,
    cabang: categories.map((cabang) => ({
      cabangId: cabang.id,
      title: toListingText(cabang.title),
    })),
    editedAt,
    publishing: toPublishingAnswer(draft.read),
    links: toLinks(institutionSlug, competition, cabangIds),
  };
};
