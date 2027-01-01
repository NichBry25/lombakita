import { describe, expect, it } from "vitest";
import type { CompetitionPublishFormValues } from "@/lib/competitions/competition-publish-required-fields";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";
import { getCompetitionPageHref, getCompetitionResumeStep } from "./competition-steps";

const completeForm = (): CompetitionPublishFormValues => ({
  title: "Lomba Inovasi",
  location: "online",
  registrationStartAt: "2026-08-01T09:00",
  eventStartAt: "2026-08-15T09:00",
  eventEndAt: "2026-08-16T17:00",
});

describe("the Indonesian step titles", () => {
  it("names step 2 Detail dan peserta for every competition", () => {
    expect(COMPETITION_EDITOR_WORDS.id.stepTitles[2]).toBe("Detail dan peserta");
  });
});

describe("getCompetitionResumeStep", () => {
  it("opens step 5 when nothing is missing", () => {
    expect(getCompetitionResumeStep(completeForm())).toBe(5);
  });

  it.each([
    ["title", 1],
    ["location", 2],
    ["registrationStartAt", 3],
    ["eventStartAt", 3],
    ["eventEndAt", 3],
  ] as const)("sends a missing %s to step %i", (field, step) => {
    expect(getCompetitionResumeStep({ ...completeForm(), [field]: "" })).toBe(step);
  });

  it("resumes at step 1 with every field empty and knows every missing-field label", () => {
    const keys = Object.keys(completeForm());
    const emptyForm = Object.fromEntries(
      keys.map((key) => [key, ""]),
    ) as CompetitionPublishFormValues;

    expect(() => getCompetitionResumeStep(emptyForm)).not.toThrow();
    expect(getCompetitionResumeStep(emptyForm)).toBe(1);
  });

  it("opens the first step that holds a missing field", () => {
    const values = { ...completeForm(), title: "", eventEndAt: "" };
    expect(getCompetitionResumeStep(values)).toBe(1);
  });

  it("opens step 3 when only the end of the event is empty", () => {
    const values = { ...completeForm(), eventEndAt: "" };
    expect(getCompetitionResumeStep(values)).toBe(3);
  });
});

describe("getCompetitionPageHref", () => {
  it.each([
    ["manage", undefined, "/institution/ruang%20a/competitions/lomba%3Fb"],
    ["participants", undefined, "/institution/ruang%20a/competitions/lomba%3Fb/participants"],
    [
      "participants",
      "c&d",
      "/institution/ruang%20a/competitions/lomba%3Fb/participants?cabang=c%26d",
    ],
    ["payments", undefined, "/institution/ruang%20a/competitions/lomba%3Fb/payments"],
    ["payments", "c&d", "/institution/ruang%20a/competitions/lomba%3Fb/payments?cabang=c%26d"],
  ] as const)("gives the %s page with the cabang %s", (page, cabangId, address) => {
    expect(getCompetitionPageHref("ruang a", "lomba?b", page, cabangId)).toBe(address);
  });
});
