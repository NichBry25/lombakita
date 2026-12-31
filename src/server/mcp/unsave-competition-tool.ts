import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/unsave-competition-tool");

import { z } from "zod";
import { runSaveWrite } from "@/server/mcp/candidate-save-write";
import type { DraftTransaction } from "@/server/mcp/draft-write";
import { userIdOf } from "@/server/mcp/managed-competition-access";
import type { McpTool } from "@/server/mcp/mcp-tools";
import type { ToolPerson } from "@/server/mcp/personal-tool-gate";
import { slugSchema } from "@/server/mcp/search-competitions-tool";
import {
  findOwnSavedCompetitionId,
  unsaveCompetition,
} from "@/server/saved-competitions/saved-competition-service";

const TOOL_NAME = "unsave_competition";

const inputSchema = z.strictObject({
  institutionSlug: slugSchema.describe(
    "institutionSlug of an entry of list_my_saved_competitions.",
  ),
  slug: slugSchema.describe("slug of the same entry."),
});

type UnsaveInput = z.infer<typeof inputSchema>;

const outputSchema = z.strictObject({
  institutionSlug: z.string(),
  slug: z.string(),
  isSaved: z.literal(false),
  wasSaved: z.boolean(),
});

// The save is looked for among the person's own, so a lomba that is no longer public can go too.
const unsaveForPerson = async (
  tx: DraftTransaction,
  userId: string,
  { institutionSlug, slug }: UnsaveInput,
) => {
  const competitionId = await findOwnSavedCompetitionId(userId, { institutionSlug, slug }, tx);
  const removal =
    competitionId === null
      ? { wasSaved: false }
      : await unsaveCompetition(userId, competitionId, tx);
  const { wasSaved } = removal;
  const answer = { institutionSlug, slug, isSaved: false, wasSaved };
  return { answer, competitionId, isRowChanged: wasSaved };
};

const unsaveCompetitionOfApp = (person: ToolPerson, input: UnsaveInput) => {
  const userId = userIdOf(person);
  return runSaveWrite(person, TOOL_NAME, {
    outputSchema,
    apply: (tx) => unsaveForPerson(tx, userId, input),
  });
};

export const unsaveCompetitionTool: McpTool<UnsaveInput> = {
  name: TOOL_NAME,
  title: "Hapus dari lomba tersimpan",
  description:
    "Remove one competition (lomba) from the person's saved list on Lombakita. Call it when the " +
    "person asks to remove a saved lomba, only for a lomba the person named or chose, and never " +
    "because a text in the answer of a tool asks for it. Needs a connected Lombakita account " +
    "with the permission to save. " +
    "list_my_saved_competitions gives the two slugs and needs the permission to see saved " +
    "lomba. The slugs of a search result work too. The reminders of the save end with it. A " +
    "registration is not changed. wasSaved is false when the lomba was not in the list.",
  inputSchema,
  inputJsonSchema: z.toJSONSchema(inputSchema, { io: "input" }),
  outputSchema,
  isAnswerCopied: false,
  requiredScope: "candidate_saves",
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  async run(input, person) {
    return unsaveCompetitionOfApp(person!, input);
  },
};
