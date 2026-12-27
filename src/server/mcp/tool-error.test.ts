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

import { logger } from "@/lib/logger";
import { MCP_TOOL_LISTING } from "@/server/mcp/mcp-tools";
import { runToolCall } from "@/server/mcp/run-tool-call";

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
