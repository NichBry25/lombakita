// @vitest-environment node

import { describe, expect, it } from "vitest";
import { setDraftCabangTool } from "@/server/mcp/set-draft-cabang-tool";

const ID = "00000000-0000-4000-8000-000000000001";
const CABANG_ID = "00000000-0000-4000-8000-000000000002";

const inputOf = (...changes: unknown[]) => ({ competitionId: ID, editedAt: null, changes });

const sentencesOf = (input: unknown): string[] => {
  const parsed = setDraftCabangTool.inputSchema.safeParse(input);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

const isTaken = (change: unknown): boolean =>
  setDraftCabangTool.inputSchema.safeParse(inputOf(change)).success;

describe("set_draft_cabang", () => {
  it("asks for the draft scope, is never copied and replaces stored values", () => {
    expect(setDraftCabangTool).toMatchObject({
      name: "set_draft_cabang",
      title: "Isi cabang draf lomba",
      requiredScope: "competitions_draft",
      isAnswerCopied: false,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    });
  });

  it("says what each field means", () => {
    const { properties } = setDraftCabangTool.inputJsonSchema as unknown as {
      properties: {
        editedAt: { description: string };
        changes: {
          description: string;
          items: { properties: Record<string, { description: string }> };
        };
      };
    };
    const described = Object.entries(properties.changes.items.properties).map(([name, field]) => [
      name,
      field.description,
    ]);

    expect(properties.editedAt.description).toBe(
      "editedAt.cabang of the last answer about this draft. null when that is null.",
    );
    expect(properties.changes.description).toBe("1 to 20 cabang to change or add.");
    expect(described).toEqual([
      ["cabangId", "cabangId of the cabang to change. Left out for a new cabang."],
      ["title", "Name of the cabang, up to 200 characters. A new cabang needs one."],
      ["registrationEnd", "When registration for this cabang closes, in Jakarta time."],
      [
        "submissionDeadline",
        "Last moment to hand in work, in Jakarta time. null when there is none.",
      ],
      ["audience", "Who can take part. The list replaces the stored one."],
      ["mode", "individual, team or both."],
      [
        "minTeamSize",
        "Fewest members of a team, 2 or more for mode team. For mode both it is always 1. " +
          "Not stored for mode individual.",
      ],
      ["maxTeamSize", "Most members of a team. Stored only for a mode with teams."],
      ["topics", "1 to 5 topics of the cabang. The list replaces the stored one."],
      ["description", "Text about the cabang, up to 500 characters. null clears it."],
      [
        "minimumParticipantEntries",
        "Fewest entries needed for the cabang to go on. null means no minimum.",
      ],
      ["resultAnnouncement", "When results are announced, in Jakarta time."],
    ]);
    expect(setDraftCabangTool.inputJsonSchema).toMatchObject({
      properties: {
        changes: {
          items: {
            properties: {
              registrationEnd: {
                properties: {
                  date: { description: "Date as YYYY-MM-DD." },
                  time: {
                    description: "Time as HH:mm. Left out, the end of the day counts.",
                  },
                },
                required: ["date"],
              },
            },
            additionalProperties: false,
          },
        },
      },
    });
  });

  it("takes a date without a time, and null where a value can be cleared", () => {
    const change = {
      cabangId: CABANG_ID,
      registrationEnd: { date: "2027-02-01" },
      submissionDeadline: null,
      description: null,
      minimumParticipantEntries: null,
    };

    expect(isTaken(change)).toBe(true);
  });

  it.each([
    ["feeState", "free"],
    ["feeWaves", [{ amount: 1000, endsOn: null }]],
    ["groupLinks", []],
    ["prizes", []],
  ])("refuses %s in a change", (field, value) => {
    expect(isTaken({ cabangId: CABANG_ID, title: "Esai", [field]: value })).toBe(false);
  });

  it("refuses a change with no field besides cabangId", () => {
    expect(sentencesOf(inputOf({ cabangId: CABANG_ID }))).toEqual([
      "Each change needs at least one field besides cabangId.",
    ]);
  });

  it("refuses one cabangId in two changes", () => {
    const input = inputOf(
      { cabangId: CABANG_ID, title: "Esai" },
      { cabangId: CABANG_ID, title: "Debat" },
    );

    expect(sentencesOf(input)).toEqual(["Name each cabangId in one change only."]);
  });

  it("refuses 31 February", () => {
    const change = { cabangId: CABANG_ID, registrationEnd: { date: "2027-02-31" } };

    expect(sentencesOf(inputOf(change))).toEqual(["Every date must be a real calendar date."]);
  });

  it("says that one call takes 1 to 20 cabang", () => {
    expect(setDraftCabangTool.description).toContain(
      "Add or change cabang (branches) of a competition that is still a draft, 1 to 20 in one " +
        "call. ",
    );
  });

  it("takes 20 changes and no more", () => {
    const changes = Array.from({ length: 21 }, (_, place) => ({ title: `Cabang ${place}` }));

    expect(sentencesOf(inputOf(...changes.slice(0, 20)))).toEqual([]);
    expect(sentencesOf(inputOf(...changes))).toHaveLength(1);
  });

  it.each([
    ["no title", { mode: "individual" }],
    ["a title of spaces alone", { title: "   ", mode: "individual" }],
  ])("refuses a new cabang with %s", (_case, change) => {
    expect(sentencesOf(inputOf(change))).toEqual([
      "A change without a cabangId adds a cabang and needs a title.",
    ]);
  });

  it("takes a stored cabang without a title in the change", () => {
    expect(sentencesOf(inputOf({ cabangId: CABANG_ID, mode: "individual" }))).toEqual([]);
  });

  it("leaves a title of spaces alone out of a stored cabang", () => {
    const sent = inputOf({ cabangId: CABANG_ID, title: "   ", mode: "individual" });

    const parsed = setDraftCabangTool.inputSchema.parse(sent);

    expect(parsed.changes).toEqual([{ cabangId: CABANG_ID, mode: "individual" }]);
  });
});
