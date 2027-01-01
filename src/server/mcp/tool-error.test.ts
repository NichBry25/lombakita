// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

const { searchOpenCompetitions } = vi.hoisted(() => ({ searchOpenCompetitions: vi.fn() }));

// A copy of z, because a spy cannot be put on the module's own exports.
vi.mock("zod", async (importOriginal) => {
  const actual = await importOriginal<typeof import("zod")>();
  return { ...actual, z: { ...actual.z } };
});

vi.mock("@/server/open-api/open-competitions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/open-api/open-competitions")>()),
  searchOpenCompetitions,
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv, redisUrl: undefined } };
});

import { absoluteSiteUrl } from "@/config/site-url";
import { logger } from "@/lib/logger";
import { MCP_TOOL_LISTING } from "@/server/mcp/mcp-tools";
import { runToolCall } from "@/server/mcp/run-tool-call";
import {
  cabangRequiredError,
  candidateRoleRequiredError,
  changedSinceReadError,
  competitionFrozenError,
  connectionEndedError,
  draftLimitError,
  hostHoldsEntryError,
  institutionRequiredError,
  institutionSuspendedError,
  institutionSuspendedForDraftError,
  invalidInputError,
  managedCompetitionNotFoundError,
  noInstitutionError,
  notADraftError,
  organizerStepMissingError,
  registrationNotFoundError,
  saveLimitError,
  staffCheckPendingError,
  unknownCabangError,
  valueRefusedError,
  waveEndRefusedError,
} from "@/server/mcp/tool-error";

const search = (input: Record<string, unknown>) =>
  runToolCall("search_competitions", input, "203.0.113.21");

const nextStepOf = async (input: Record<string, unknown>): Promise<string> => {
  const result = await search(input);
  const { text } = result.content[0] as { text: string };
  return (JSON.parse(text) as { error: { nextStep: string } }).error.nextStep;
};

describe("the answer to a bad input", () => {
  it("a long list of wrong values is described once", async () => {
    vi.spyOn(logger, "info").mockImplementation(() => {});
    vi.spyOn(logger, "warn").mockImplementation(() => {});
    await nextStepOf({ mode: "team" });
    const toJsonSchema = vi.spyOn(z, "toJSONSchema");

    const nextStep = await nextStepOf({ audience: Array(8000).fill(0) });

    expect(toJsonSchema).not.toHaveBeenCalled();
    const audience = MCP_TOOL_LISTING[0]!.inputSchema.properties!.audience;
    expect(nextStep).toBe(`audience must match ${JSON.stringify(audience)}.`);
    expect(searchOpenCompetitions).not.toHaveBeenCalled();
  });
});

describe("the errors of the tools of an organizer", () => {
  it.each([
    [
      "no_institution",
      noInstitutionError(),
      "This account is not an active owner or staff member of any institution.",
      "Only an owner or staff member of an institution can use this tool. The organizer pages " +
        `are at ${absoluteSiteUrl("/recruiter-dashboard")}.`,
    ],
    [
      "cabang_required",
      cabangRequiredError(["id-1", "id-2"]),
      "This competition has more than one cabang.",
      "Send cabangId as one of these: id-1, id-2. read_my_competition says what each cabang is.",
    ],
    [
      "invalid_input",
      unknownCabangError(["id-1", "id-2"]),
      "The input is not valid.",
      "Send cabangId as one of these: id-1, id-2. read_my_competition says what each cabang is.",
    ],
    [
      "host_holds_entry",
      hostHoldsEntryError("https://lomba.example/peserta"),
      "The person holds an entry in this competition, so its participants are not given.",
      "The page the person can open is https://lomba.example/peserta.",
    ],
    [
      "institution_suspended",
      institutionSuspendedError("https://lomba.example/peserta"),
      "Lombakita has suspended this institution.",
      "Claude cannot read its participants while it is suspended. The page the person can open is https://lomba.example/peserta.",
    ],
    [
      "competition_not_found",
      managedCompetitionNotFoundError(),
      "This account manages no competition with this id.",
      "Call list_my_competitions and use a competitionId of its result.",
    ],
  ])("%s says what happened and what to do", (code, error, message, nextStep) => {
    expect(error).toEqual({ code, message, nextStep, retryable: false });
  });
});

describe("the refusal of a tool for candidates", () => {
  it("says what happened and where the person verifies the role", () => {
    expect(candidateRoleRequiredError()).toEqual({
      code: "role_not_allowed",
      message: "This account has no verified candidate role.",
      nextStep:
        "The person can verify the candidate role at " +
        `${absoluteSiteUrl("/auth/verify-role?as=candidate")}.`,
      retryable: false,
    });
  });
});

const PAGE = "https://lomba.example/halaman";
const VALUE_MESSAGE = "The draft cannot take these values, so nothing was saved.";

describe("the refusals of the tools that write a draft", () => {
  it.each([
    [
      "institution_required",
      institutionRequiredError([{ slug: "ruang", displayName: "Ruang Lomba" }]),
      {
        message: "The institution for this draft is not clear.",
        nextStep: "Send institutionSlug as the slug of one entry of institutions.",
        institutions: [{ slug: "ruang", name: { listingText: "Ruang Lomba" } }],
      },
    ],
    [
      "organizer_step_missing",
      organizerStepMissingError(),
      {
        message: "This account cannot make competitions yet.",
        nextStep:
          "The person completes the organizer step at " +
          `${absoluteSiteUrl("/auth/verify-role?as=recruiter")}.`,
      },
    ],
    [
      "institution_suspended",
      institutionSuspendedForDraftError(),
      {
        message: "Lombakita has suspended this institution.",
        nextStep:
          "Its drafts cannot be made or changed while it is suspended. The organizer pages are " +
          `at ${absoluteSiteUrl("/recruiter-dashboard")}.`,
      },
    ],
    [
      "draft_limit_reached",
      draftLimitError(),
      {
        message:
          "Connected apps have asked for 50 drafts for this account in the last 24 hours, which " +
          "is the limit.",
        nextStep:
          "The person can make more drafts on the site at " +
          `${absoluteSiteUrl("/recruiter-dashboard")}.`,
      },
    ],
    [
      "save_limit_reached",
      saveLimitError(),
      {
        message:
          "Connected apps have saved 100 times for this account in the last 24 hours, which is " +
          "the limit.",
        nextStep:
          "Removing saved lomba does not make room. " +
          `The person can save more lomba on the site at ${absoluteSiteUrl("/competitions")}.`,
      },
    ],
    [
      "not_a_draft",
      notADraftError(PAGE),
      {
        message: "This competition is not a draft, so this tool cannot change it.",
        nextStep: `The person can change it at ${PAGE}.`,
      },
    ],
    [
      "competition_frozen",
      competitionFrozenError(PAGE),
      {
        message: "Lombakita staff have frozen this competition, so it cannot be changed.",
        nextStep: `The page the person can open is ${PAGE}.`,
      },
    ],
    [
      "staff_check_pending",
      staffCheckPendingError(PAGE),
      {
        message: "Lombakita staff are checking this draft, so it cannot be changed now.",
        nextStep: `The person can withdraw the check at ${PAGE}. After that the draft can be changed.`,
      },
    ],
    [
      "changed_since_read",
      changedSinceReadError(),
      {
        message: "This part of the draft was changed after it was read.",
        nextStep: "Call read_my_competition and use the editedAt of its answer.",
      },
    ],
    [
      "value_refused",
      valueRefusedError(["title"], "title_too_long"),
      {
        message: VALUE_MESSAGE,
        nextStep: "Correct the values named in fields. read_my_competition gives the stored ones.",
        fields: ["title"],
        reason: "title_too_long",
      },
    ],
    [
      "value_refused",
      valueRefusedError(["city"]),
      {
        message: VALUE_MESSAGE,
        nextStep: "Correct the values named in fields. read_my_competition gives the stored ones.",
        fields: ["city"],
        reason: "not_valid",
      },
    ],
    [
      "value_refused",
      waveEndRefusedError(["registrationEndAt"], "wave_end_after_close", PAGE),
      {
        message: VALUE_MESSAGE,
        nextStep:
          "A price of this cabang ends on or after the new close date. " +
          `The person changes the price at ${PAGE}.`,
        fields: ["registrationEndAt"],
        reason: "wave_end_after_close",
      },
    ],
    [
      "connection_ended",
      connectionEndedError(),
      {
        message: "This connection to Lombakita has ended, so nothing was changed.",
        nextStep: "The person can connect Lombakita again in Claude.",
      },
    ],
  ])("%s says what happened and what to do", (code, error, said) => {
    expect(error).toEqual({ code, ...said, retryable: false });
  });
});

describe("the answer to a field that a tool does not take", () => {
  const nextStepFor = (shape: z.ZodRawShape): string => {
    const inputSchema = z.strictObject(shape);
    const inputJsonSchema = z.toJSONSchema(inputSchema, { io: "input" });
    const parsed = inputSchema.safeParse({ extra: 1 });
    return invalidInputError(inputJsonSchema, parsed.error!).nextStep;
  };

  it("says that a tool without fields takes no input", () => {
    expect(nextStepFor({})).toBe("This tool takes no input.");
  });

  it("names the fields of a tool that has fields", () => {
    expect(nextStepFor({ page: z.number().optional(), slug: z.string().optional() })).toBe(
      "Only these fields are allowed: page, slug.",
    );
  });
});

describe("the refusal of a registration", () => {
  it("says that the account has no registration with the id and what to call", () => {
    expect(registrationNotFoundError()).toEqual({
      code: "registration_not_found",
      message: "This account has no registration with this id.",
      nextStep: "Call list_my_registrations and use a registrationId of its result that has a url.",
      retryable: false,
    });
  });
});
