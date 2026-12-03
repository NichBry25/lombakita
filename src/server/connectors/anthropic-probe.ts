import { serverEnv } from "@/config/env.server";
import Anthropic from "@anthropic-ai/sdk";
import { buildAnthropicClient } from "@/server/reposts/repost-reading-model";

export const isAnthropicConfigured = (): boolean => serverEnv.anthropicApiKey !== undefined;

/**
 * Lists one model with the configured key. The call needs a key the service accepts, so a revoked
 * or mistyped key fails here, and it sends no post and bills nothing. A shape check alone passes
 * any string that begins with the right letters.
 */
export const probeAnthropic = async (): Promise<void> => {
  const apiKey = serverEnv.anthropicApiKey;
  if (apiKey === undefined) throw new Error("ANTHROPIC_API_KEY is not set");

  try {
    await buildAnthropicClient(apiKey).models.list({ limit: 1 });
  } catch (error) {
    if (error instanceof Anthropic.APIError) {
      throw new Error(
        `anthropic refused the models list (status ${error.status ?? "none"}): check ANTHROPIC_API_KEY`,
      );
    }
    throw new Error(
      `anthropic could not be reached: ${error instanceof Error ? error.name : "unknown"}`,
    );
  }
};
