import { serverEnv } from "@/config/env.server";
import Anthropic from "@anthropic-ai/sdk";
import { buildHostedReadingParams } from "@/server/competitions/hosted-reading-request";
import { buildAnthropicClient } from "@/server/reposts/repost-reading-model";
import {
  buildReadingParams,
  buildWorkerReadingParams,
  type ReadingInputs,
} from "@/server/reposts/repost-reading-request";

const FORMAT_CHECK_INPUTS: ReadingInputs = {
  caption: "Lomba uji format jawaban. Pendaftaran ditutup 31 Januari 2027.",
  documents: [],
  websiteText: "",
  imageBlocks: [],
};

// A request with a guidebook is sent with its own answer format.
const FORMAT_CHECK_GUIDEBOOK_INPUTS: ReadingInputs = {
  ...FORMAT_CHECK_INPUTS,
  documents: [{ text: "Buku panduan uji format jawaban.", cabangTitle: "Cabang uji" }],
};

// The service compiles the answer format before it writes a token, so one token is enough to see
// a format it refuses, such as one whose compiled grammar is too large.
const FORMAT_CHECK_MAX_TOKENS = 1;

export const isAnthropicConfigured = (): boolean => serverEnv.anthropicApiKey !== undefined;

// A lost connection or a timeout is also an APIError in the SDK, so each catch tests for it first.
const unreachableError = (error: unknown): Error =>
  new Error(`anthropic could not be reached: ${error instanceof Error ? error.name : "unknown"}`);

const listOneModel = async (client: Anthropic): Promise<void> => {
  try {
    await client.models.list({ limit: 1 });
  } catch (error) {
    if (error instanceof Anthropic.APIConnectionError) throw unreachableError(error);
    if (!(error instanceof Anthropic.APIError)) throw unreachableError(error);
    throw new Error(
      `anthropic refused the models list (status ${error.status ?? "none"}): check ANTHROPIC_API_KEY`,
    );
  }
};

const sendFormatCheck = async (
  client: Anthropic,
  params: Anthropic.MessageCreateParamsNonStreaming,
): Promise<void> => {
  try {
    await client.messages.create({ ...params, max_tokens: FORMAT_CHECK_MAX_TOKENS });
  } catch (error) {
    if (error instanceof Anthropic.APIConnectionError) throw unreachableError(error);
    if (!(error instanceof Anthropic.APIError)) throw unreachableError(error);
    throw new Error(
      `anthropic refused the reading request (status ${error.status ?? "none"}, ${error.type ?? "no type"}): check the reading answer format`,
    );
  }
};

/**
 * Lists one model with the configured key, then sends the reading request of a person, of a person
 * with a guidebook, of the worker and of a hosted lomba with a one-token answer cap and a fixed
 * test caption. A revoked or mistyped key fails the list. An answer format the service refuses
 * fails a request, before any deployment is built. The four requests bill a few thousand input
 * tokens.
 */
export const probeAnthropic = async (): Promise<void> => {
  const apiKey = serverEnv.anthropicApiKey;
  if (apiKey === undefined) throw new Error("ANTHROPIC_API_KEY is not set");

  const client = buildAnthropicClient(apiKey);
  await listOneModel(client);
  await sendFormatCheck(client, buildReadingParams(FORMAT_CHECK_INPUTS));
  await sendFormatCheck(client, buildReadingParams(FORMAT_CHECK_GUIDEBOOK_INPUTS));
  await sendFormatCheck(client, buildWorkerReadingParams(FORMAT_CHECK_INPUTS));
  await sendFormatCheck(client, buildHostedReadingParams(FORMAT_CHECK_INPUTS));
};
