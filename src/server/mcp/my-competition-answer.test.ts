// @vitest-environment node

import { describe, expect, it } from "vitest";
import type {
  CompetitionPublishReadiness,
  CompetitionPublishReadinessWithFailures,
} from "@/server/competitions/competition-publish-readiness";
import type { HostCheckReadout } from "@/server/host-trust/host-check-service";
import {
  type ManagedCompetitionReading,
  toManagedCompetitionAnswer,
  toPublishingAnswer,
} from "@/server/mcp/my-competition-answer";

const readinessOf = (
  hostCheck: HostCheckReadout,
  blockers: CompetitionPublishReadiness["blockers"] = [],
): CompetitionPublishReadinessWithFailures => ({
  readiness: { canPublish: blockers.length === 0, blockers, hostCheck },
  checklistFailures: [],
});

const PENDING = "Lombakita staff are checking this competition.";
const BLOCKED = "Publishing is refused until blockers is empty.";

describe("what pressing publish leads to", () => {
  it.each([
    ["pending", [], PENDING],
    ["pending", ["institution_suspended"], PENDING],
    ["not_needed", ["institution_suspended"], BLOCKED],
    ["turned_down", ["competition_organizer_contact_missing"], BLOCKED],
    ["not_needed", [], "Pressing publish makes the competition public at once."],
    [
      "needed",
      [],
      "Pressing publish sends the competition to Lombakita staff. It goes public after they approve it.",
    ],
    [
      "pending_other_draft",
      [],
      "Lombakita staff are checking another draft of the person. This one can be sent after their answer.",
    ],
    [
      "turned_down",
      [],
      "Lombakita staff turned this draft down. The person corrects it and sends it again on the page.",
    ],
  ] as const)("in the state %s with the blockers %j", (state, blockers, note) => {
    const answer = toPublishingAnswer(readinessOf({ state }, [...blockers]));

    expect(answer.publishNote).toBe(note);
    expect(answer.staffCheckState).toBe(state);
  });

  it("gives the state of the staff check and nothing else of it", () => {
    const hostCheck = {
      state: "turned_down",
      guidelineItem: "butir-rahasia",
      note: "catatan staf rahasia",
      competitionTitle: "judul draf lain",
    } as const;

    const answer = toPublishingAnswer(readinessOf(hostCheck));

    const everything = JSON.stringify(answer);
    for (const value of ["butir-rahasia", "catatan staf rahasia", "judul draf lain"]) {
      expect(everything).not.toContain(value);
    }
  });

  it("gives no failure when the checklist passed", () => {
    expect(toPublishingAnswer(readinessOf({ state: "needed" })).missing).toEqual([]);
  });
});

const cabangOf = (id: string) => ({
  id,
  title: `Cabang ${id}`,
  description: null,
  audience: [],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  registrationEnd: null,
  submissionDeadline: null,
  feeState: "free",
  feeWaves: [],
  topics: [],
  minimumParticipantEntries: null,
  resultAnnouncement: null,
  groupLinks: [],
});

const cardOf = (id: string) => ({
  id,
  participationState: "not_configured",
  entrantCount: 0,
  missingDocumentCount: 0,
});

describe("the cabang of the answer", () => {
  it("leaves out a cabang that has no card", () => {
    const reading = {
      competition: { slug: "lomba", status: "draft", title: "Lomba" },
      institutionSlug: "ruang",
      isSuspended: false,
      topics: [],
      categories: [cabangOf("with-card"), cabangOf("without-card")],
      cards: [cardOf("with-card")],
      publishRead: null,
      editedAt: { mainFields: null, cabang: null },
    } as unknown as ManagedCompetitionReading;

    const answer = toManagedCompetitionAnswer(reading);

    expect(answer.cabang.map((cabang) => cabang.cabangId)).toEqual(["with-card"]);
    expect(answer.links.participants.map((link) => link.cabangId)).toEqual(["with-card"]);
  });
});
