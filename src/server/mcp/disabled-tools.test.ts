// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { envState } = vi.hoisted(() => ({
  envState: { mcpDisabledTools: undefined as string | undefined },
}));

vi.mock("@/config/env.server", () => ({ serverEnv: envState }));

import { logger } from "@/lib/logger";
import { isToolDisabled } from "@/server/mcp/disabled-tools";

const TOOLS = ["search_competitions", "read_competition"];

beforeEach(() => {
  vi.restoreAllMocks();
  envState.mcpDisabledTools = undefined;
});

describe("the tools that are switched off", () => {
  it("the setting is split on commas and trimmed", () => {
    expect(isToolDisabled("read_competition", TOOLS)).toBe(false);

    envState.mcpDisabledTools = " search_competitions , read_competition ";

    expect(isToolDisabled("search_competitions", TOOLS)).toBe(true);
    expect(isToolDisabled("read_competition", TOOLS)).toBe(true);
  });

  it("a name that is no tool is logged once", () => {
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});
    envState.mcpDisabledTools = "search_competition";

    const first = isToolDisabled("search_competitions", TOOLS);
    const second = isToolDisabled("search_competitions", TOOLS);

    expect([first, second]).toEqual([false, false]);
    expect(error.mock.calls).toEqual([
      ["mcp.disabled_tool_unknown", { tool: "search_competition" }],
    ]);
  });
});
