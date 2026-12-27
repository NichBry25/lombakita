import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/disabled-tools");

import { serverEnv } from "@/config/env.server";
import { logger } from "@/lib/logger";

// A name in the setting that is no tool switches nothing off, so it is reported, once per process.
const reportedUnknownNames = new Set<string>();

const readDisabledNames = (): string[] => {
  const setting = serverEnv.mcpDisabledTools ?? "";
  const names = setting.split(",").map((name) => name.trim());
  return names.filter(Boolean);
};

const reportUnknownName = (name: string): void => {
  if (reportedUnknownNames.has(name)) return;
  reportedUnknownNames.add(name);
  logger.error("mcp.disabled_tool_unknown", { tool: name });
};

export const isToolDisabled = (toolName: string, knownToolNames: readonly string[]): boolean => {
  const disabledNames = readDisabledNames();
  const unknownNames = disabledNames.filter((name) => !knownToolNames.includes(name));
  unknownNames.forEach(reportUnknownName);
  return disabledNames.includes(toolName);
};
