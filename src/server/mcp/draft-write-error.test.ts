// @vitest-environment node

import { describe, expect, it } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { RecruiterTierError } from "@/server/auth/recruiter-tier";
import { CompetitionError } from "@/server/competitions/competition-core";
import { CompetitionTopicsInputError } from "@/server/competitions/competition-topics-core";
import { DraftWriteRefusal, toDraftWriteRefusal } from "@/server/mcp/draft-write-error";
import {
  changedSinceReadError,
  competitionFrozenError,
  connectionEndedError,
  institutionRequiredError,
  institutionSuspendedForDraftError,
  managedCompetitionNotFoundError,
  noInstitutionError,
  notADraftError,
  organizerStepMissingError,
  staffCheckPendingError,
  unknownCabangError,
  valueRefusedError,
  waveEndRefusedError,
} from "@/server/mcp/tool-error";

const PAGES = {
  manage: "https://lombakita.com/manage",
  edit: "https://lombakita.com/edit",
  price: "https://lombakita.com/price",
};

const competitionError = (
  code: ConstructorParameters<typeof CompetitionError>[0],
  details?: ConstructorParameters<typeof CompetitionError>[3],
) => new CompetitionError(code, 409, "Kalimat layanan.", details);

const tierError = (code: ConstructorParameters<typeof RecruiterTierError>[0]) =>
  new RecruiterTierError(code, 403, "Kalimat layanan.");

const passedThrough = [
  institutionRequiredError([{ slug: "ruang", displayName: "Himpunan" }]),
  noInstitutionError(),
  changedSinceReadError(),
  unknownCabangError(["cabang-satu"]),
  connectionEndedError(),
];

describe("toDraftWriteRefusal", () => {
  it.each(passedThrough)("hands on the refusal $code of the tool itself", (toolError) => {
    expect(toDraftWriteRefusal(new DraftWriteRefusal(toolError), PAGES).toolError).toEqual(
      toolError,
    );
  });

  it.each([
    ["an unverified role", tierError("recruiter_role_not_verified"), organizerStepMissingError()],
    ["a tier too low", tierError("recruiter_tier_insufficient"), organizerStepMissingError()],
    [
      "a lost role",
      new AccessError("forbidden", 403, "Kalimat layanan."),
      managedCompetitionNotFoundError(),
    ],
    [
      "a competition that is gone",
      competitionError("competition_not_found"),
      managedCompetitionNotFoundError(),
    ],
    [
      "a suspended institution",
      competitionError("institution_suspended"),
      institutionSuspendedForDraftError(),
    ],
    ["a published one", competitionError("competition_not_draft"), notADraftError(PAGES.edit)],
    ["a frozen one", competitionError("competition_frozen"), competitionFrozenError(PAGES.manage)],
    [
      "a staff check",
      competitionError("competition_host_check_pending"),
      staffCheckPendingError(PAGES.manage),
    ],
    [
      "a refused value",
      competitionError("competition_invalid_value", {
        fields: ["registrationEndAt", "eventStartAt"],
        reason: "event_start_not_after_registration_end",
      }),
      valueRefusedError(
        ["registrationEndAt", "eventStartAt"],
        "event_start_not_after_registration_end",
      ),
    ],
    [
      "a refused value with no reason code",
      competitionError("competition_invalid_value", { fields: ["title"] }),
      valueRefusedError(["title"], "not_valid"),
    ],
    [
      "a refused city, under the name the tool takes",
      competitionError("competition_invalid_value", { fields: ["locationCity"] }),
      valueRefusedError(["city"]),
    ],
    [
      "a refused topic list",
      new CompetitionTopicsInputError("competition_topics_duplicate", "Kalimat.", 400, {
        fields: ["topics"],
      }),
      valueRefusedError(["topics"]),
    ],
    [
      "a wave that ends on the new close",
      competitionError("competition_invalid_value", {
        fields: ["changes.0.feeWaves.0.endsOn"],
        reason: "wave_end_not_before_close",
      }),
      waveEndRefusedError(
        ["changes.0.feeWaves.0.endsOn"],
        "wave_end_not_before_close",
        PAGES.price,
      ),
    ],
    [
      "a wave that ends after the new close",
      competitionError("competition_invalid_value", {
        fields: ["changes.0.feeWaves.0.endsOn"],
        reason: "wave_end_after_close",
      }),
      waveEndRefusedError(["changes.0.feeWaves.0.endsOn"], "wave_end_after_close", PAGES.price),
    ],
  ])("turns %s into its refusal", (_case, thrown, toolError) => {
    expect(toDraftWriteRefusal(thrown, PAGES).toolError).toEqual(toolError);
  });

  it.each([
    ["an error of no kind", new Error("Database"), PAGES],
    ["a refusal the table does not name", competitionError("competition_slug_taken"), PAGES],
    ["a lost role before there is a competition", new AccessError("forbidden", 403, "x"), null],
  ])("throws %s on", (_case, thrown, pages) => {
    expect(() => toDraftWriteRefusal(thrown, pages)).toThrow(thrown);
  });
});
