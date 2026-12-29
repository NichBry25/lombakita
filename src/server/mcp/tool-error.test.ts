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
  hostHoldsEntryError,
  institutionSuspendedError,
  managedCompetitionNotFoundError,
  noInstitutionError,
  unknownCabangError,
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
